// Guards engine: evaluates every enabled guard against fresh CoinGecko data (cron, every minute).
// `evaluateGuard` is pure; `runEngine` orchestrates batched data loading through a Market port;
// `runGuardsCron` wires it to D1 + Expo push.

import type { AlertEvent, GuardParams, Severity, TailScore, WhaleTrade } from '../../shared/api'
import type { CoinGecko } from './cg'
import { getPoolsMulti, getTokenPrices, getTrades, type TokenPrice } from './cgapi'
import { tierOf } from './db'
import type { Env } from './env'
import type { Baseline, GuardRow } from './guards'
import { buildMessage, deleteTokens, exitUrl, pushTokensFor, sendPush } from './push'
import { loadScores, SCORE_TTL_MS, scoreMint } from './token'
import { fmtDuration, fmtPct, fmtUsd, mapLimit, randomId, settle } from './util'

const DAY = 86_400_000

export type EngineGuard = {
  id: string
  wallet: string
  mint: string
  pool: string | null
  symbol: string
  params: GuardParams
  baseline: Baseline
  alarm: boolean
  cooldownMs: number
  lastFiredAt: number | null
  lastTradeAt: number | null
  lastScore: number | null
  createdAt: number
}

export type Snapshot = {
  price?: TokenPrice
  poolReserveUsd?: number | null
  trades?: WhaleTrade[]
  score?: TailScore | null
}

export type GuardPatch = {
  id: string
  baseline?: Baseline
  lastFiredAt?: number
  lastTradeAt?: number
  lastScore?: number
  lastCheckedAt: number
}

export type Alert = { severity: Severity; title: string; body: string; data: Record<string, number | string | null> }

export type Evaluation = { alert: Alert | null; patch: GuardPatch }

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d
const shortAddr = (a: string) => (a.length > 10 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a)

export function inCooldown(g: Pick<EngineGuard, 'lastFiredAt' | 'cooldownMs'>, now: number): boolean {
  return g.lastFiredAt !== null && now - g.lastFiredAt < g.cooldownMs
}

/** Pure evaluation of one guard. */
export function evaluateGuard(g: EngineGuard, snap: Snapshot, now: number): Evaluation {
  const patch: GuardPatch = { id: g.id, lastCheckedAt: now }
  const cooling = inCooldown(g, now)
  const fire = (alert: Alert, baseline?: Baseline): Evaluation => {
    if (cooling) return { alert: null, patch }
    patch.lastFiredAt = now
    if (baseline) patch.baseline = baseline
    return { alert, patch }
  }

  switch (g.params.type) {
    case 'price_move': {
      const price = snap.price?.priceUsd ?? null
      const base = g.baseline.priceUsd
      if (price === null || price <= 0) return { alert: null, patch }
      if (base === null || base <= 0) {
        patch.baseline = { ...g.baseline, priceUsd: price, at: now }
        return { alert: null, patch }
      }
      const change = ((price - base) / base) * 100
      const { pct, direction } = g.params
      const hit = (direction !== 'up' && change <= -pct) || (direction !== 'down' && change >= pct)
      if (hit) {
        const down = change < 0
        const ev = fire(
          {
            severity: 'warning',
            title: `${down ? '📉' : '📈'} ${g.symbol} ${down ? '−' : '+'}${fmtPct(change)}`,
            body: `Price ${down ? 'fell' : 'rose'} from ${fmtUsd(base)} to ${fmtUsd(price)} in ${fmtDuration(now - g.baseline.at)}. ${down ? 'Tap to exit to USDC.' : 'Tap to take profit in USDC.'}`,
            data: { changePct: round(change), priceBefore: base, priceAfter: price },
          },
          { ...g.baseline, priceUsd: price, at: now },
        )
        if (ev.alert) return ev
      }
      if (now - g.baseline.at > DAY) patch.baseline = { ...g.baseline, priceUsd: price, at: now }
      return { alert: null, patch }
    }

    case 'liquidity_drain': {
      const usingPool = g.pool !== null && snap.poolReserveUsd !== undefined && snap.poolReserveUsd !== null
      const reserve = usingPool ? snap.poolReserveUsd! : (snap.price?.reserveUsd ?? null)
      const base = g.baseline.reserveUsd
      if (reserve === null) return { alert: null, patch }
      if (base === null || base <= 0) {
        patch.baseline = { ...g.baseline, reserveUsd: reserve, at: now }
        return { alert: null, patch }
      }
      const drop = ((base - reserve) / base) * 100
      if (drop >= g.params.pct) {
        const ev = fire(
          {
            severity: drop >= 50 ? 'critical' : 'warning',
            title: `🚨 ${g.symbol} liquidity −${fmtPct(drop)}`,
            body: `${usingPool ? 'Top pool reserve' : 'Total liquidity'} fell from ${fmtUsd(base)} to ${fmtUsd(reserve)} in ${fmtDuration(now - g.baseline.at)}. Tap to exit to USDC.`,
            data: { dropPct: round(drop, 1), reserveBefore: round(base), reserveAfter: round(reserve), pool: usingPool ? g.pool : null },
          },
          { ...g.baseline, reserveUsd: reserve, at: now },
        )
        if (ev.alert) return ev
        return { alert: null, patch }
      }
      // high-water mark: a drain is measured from the peak since the last alert
      if (reserve > base) patch.baseline = { ...g.baseline, reserveUsd: reserve, at: now }
      return { alert: null, patch }
    }

    case 'whale_sell': {
      const since = g.lastTradeAt ?? g.createdAt
      const fresh = (snap.trades ?? []).filter((t) => Date.parse(t.at) > since)
      if (fresh.length) patch.lastTradeAt = Math.max(...fresh.map((t) => Date.parse(t.at)))
      const minUsd = g.params.usd
      const sells = fresh.filter((t) => t.kind === 'sell' && t.volumeUsd >= minUsd)
      if (!sells.length) return { alert: null, patch }
      const biggest = sells.reduce((a, b) => (b.volumeUsd > a.volumeUsd ? b : a))
      const total = sells.reduce((s, t) => s + t.volumeUsd, 0)
      const many = sells.length > 1
      return fire({
        severity: biggest.volumeUsd >= minUsd * 10 ? 'critical' : 'warning',
        title: `🐋 ${g.symbol} whale sold ${fmtUsd(biggest.volumeUsd)}`,
        body: many
          ? `${sells.length} big sells (${fmtUsd(total)} total) hit the top pool, largest by ${shortAddr(biggest.from)}. Tap to exit to USDC.`
          : `A single ${fmtUsd(biggest.volumeUsd)} sell by ${shortAddr(biggest.from)} hit the top pool. Tap to exit to USDC.`,
        data: { volumeUsd: round(biggest.volumeUsd), tx: biggest.tx, from: biggest.from, sells: sells.length, totalUsd: round(total) },
      })
    }

    case 'risk_jump': {
      const score = snap.score
      if (!score) return { alert: null, patch }
      const prev = g.lastScore ?? g.baseline.score
      const crossed = prev !== null && prev < g.params.minScore && score.score >= g.params.minScore
      if (!crossed) {
        patch.lastScore = score.score
        return { alert: null, patch }
      }
      if (cooling) return { alert: null, patch } // keep lastScore so the crossing fires after cooldown
      patch.lastScore = score.score
      const top = score.factors.filter((f) => f.triggered).sort((a, b) => b.points - a.points)
      const mintLive = score.factors.some((f) => f.id === 'mint_authority' && f.triggered)
      return fire({
        severity: mintLive ? 'critical' : 'warning',
        title: `${mintLive ? '🚨' : '⚠️'} ${g.symbol} risk score ${prev} → ${score.score}`,
        body: `${top.slice(0, 2).map((f) => f.label).join('; ') || 'Risk factors changed'}. Tap to review or exit to USDC.`,
        data: { scoreBefore: prev, scoreAfter: score.score, band: score.band },
      })
    }
  }
}

// ───────── orchestration ─────────

export interface Market {
  prices(mints: string[]): Promise<Map<string, TokenPrice>>
  poolReserves(pools: string[]): Promise<Map<string, number | null>>
  trades(pool: string, minUsd: number): Promise<WhaleTrade[]>
  score(mint: string): Promise<TailScore | null>
}

export type FiredAlert = { guard: EngineGuard; event: AlertEvent }

export async function runEngine(guards: EngineGuard[], market: Market, now: number): Promise<{ fired: FiredAlert[]; patches: GuardPatch[] }> {
  if (!guards.length) return { fired: [], patches: [] }
  const mints = [...new Set(guards.filter((g) => g.params.type !== 'risk_jump' && g.params.type !== 'whale_sell').map((g) => g.mint))]
  const liqPools = [...new Set(guards.filter((g) => g.params.type === 'liquidity_drain' && g.pool).map((g) => g.pool!))]
  const whalePools = new Map<string, number>()
  for (const g of guards)
    if (g.params.type === 'whale_sell' && g.pool) whalePools.set(g.pool, Math.min(whalePools.get(g.pool) ?? Infinity, g.params.usd))
  const riskMints = [...new Set(guards.filter((g) => g.params.type === 'risk_jump').map((g) => g.mint))]

  const [prices, reserves, trades, scores] = await Promise.all([
    mints.length ? settle(market.prices(mints)) : Promise.resolve(new Map<string, TokenPrice>()),
    liqPools.length ? settle(market.poolReserves(liqPools)) : Promise.resolve(new Map<string, number | null>()),
    mapLimit([...whalePools], 4, async ([pool, min]) => [pool, await settle(market.trades(pool, min))] as const),
    mapLimit(riskMints, 4, async (m) => [m, await settle(market.score(m))] as const),
  ])
  const tradeMap = new Map(trades)
  const scoreMap = new Map(scores)

  const fired: FiredAlert[] = []
  const patches: GuardPatch[] = []
  for (const g of guards) {
    const snap: Snapshot = {
      price: prices?.get(g.mint),
      poolReserveUsd: g.pool ? reserves?.get(g.pool) : undefined,
      trades: g.pool ? (tradeMap.get(g.pool) ?? undefined) : undefined,
      score: scoreMap.get(g.mint) ?? null,
    }
    const { alert, patch } = evaluateGuard(g, snap, now)
    patches.push(patch)
    if (alert) {
      fired.push({
        guard: g,
        event: { id: randomId('e_'), guardId: g.id, mint: g.mint, symbol: g.symbol, type: g.params.type, ...alert, firedAt: now },
      })
    }
  }
  return { fired, patches }
}

export function rowToEngineGuard(r: GuardRow): EngineGuard {
  return {
    id: r.id,
    wallet: r.wallet,
    mint: r.mint,
    pool: r.pool,
    symbol: r.symbol,
    params: JSON.parse(r.params) as GuardParams,
    baseline: JSON.parse(r.baseline) as Baseline,
    alarm: r.alarm === 1,
    cooldownMs: (r.cooldown_s ?? 1800) * 1000,
    lastFiredAt: r.last_fired_at,
    lastTradeAt: r.last_trade_at,
    lastScore: r.last_score,
    createdAt: r.created_at,
  }
}

/** Market backed by CoinGecko (fresh reads; score cached in D1 for 15 min). */
export function cgMarket(cg: CoinGecko, db: D1Database, now: number): Market {
  return {
    prices: (mints) => getTokenPrices(cg, mints, true),
    poolReserves: async (pools) => {
      const m = await getPoolsMulti(cg, pools, true)
      return new Map(pools.map((p) => [p, m.get(p)?.reserveUsd ?? null]))
    },
    trades: (pool, min) => getTrades(cg, pool, min, true),
    score: async (mint) => {
      const cached = (await settle(loadScores(db, [mint])))?.get(mint)
      if (cached && now - cached.computedAt <= SCORE_TTL_MS) return cached.score
      return (await scoreMint(cg, db, mint, now)).score
    },
  }
}

export type CronStats = { guards: number; fired: number; pushed: number; cgCalls: number }

export async function runGuardsCron(env: Env, cg: CoinGecko, scheduledTime: number, opts: { fetch?: typeof fetch; market?: Market } = {}): Promise<CronStats> {
  const now = scheduledTime
  const minute = Math.floor(now / 60_000)
  const includeFree = minute % 5 === 0
  const rows = await env.DB.prepare(
    `SELECT g.*, u.sgt_mint AS u_sgt, u.pro_until AS u_pro FROM guards g LEFT JOIN users u ON u.wallet = g.wallet WHERE g.enabled = 1`,
  ).all<GuardRow & { u_sgt: string | null; u_pro: number | null }>()
  const due = rows.results.filter((r) => includeFree || tierOf({ sgt_mint: r.u_sgt, pro_until: r.u_pro }, now) !== 'free')
  const guards = due.map(rowToEngineGuard)

  const { fired, patches } = await runEngine(guards, opts.market ?? cgMarket(cg, env.DB, now), now)

  const stmts: D1PreparedStatement[] = patches.map((p) =>
    env.DB.prepare(
      `UPDATE guards SET last_checked_at = ?, baseline = COALESCE(?, baseline), last_fired_at = COALESCE(?, last_fired_at),
        last_trade_at = COALESCE(?, last_trade_at), last_score = COALESCE(?, last_score) WHERE id = ?`,
    ).bind(p.lastCheckedAt, p.baseline ? JSON.stringify(p.baseline) : null, p.lastFiredAt ?? null, p.lastTradeAt ?? null, p.lastScore ?? null, p.id),
  )
  for (const f of fired) stmts.push(insertEventStmt(env.DB, f.guard.wallet, f.event, false))
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50))

  const pushed = await deliver(env, fired.map((f) => ({ wallet: f.guard.wallet, event: f.event, alarm: f.guard.alarm })), opts.fetch)
  return { guards: guards.length, fired: fired.length, pushed, cgCalls: cg.calls }
}

export function insertEventStmt(db: D1Database, wallet: string, e: AlertEvent, isTest: boolean): D1PreparedStatement {
  return db
    .prepare('INSERT INTO events (id, guard_id, wallet, mint, symbol, type, severity, title, body, data, is_test, fired_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(e.id, e.guardId, wallet, e.mint, e.symbol, e.type, e.severity, e.title, e.body, JSON.stringify(e.data), isTest ? 1 : 0, e.firedAt)
}

/** Sends events to all devices of their owners; prunes dead tokens. Returns messages accepted. */
export async function deliver(env: Env, items: { wallet: string; event: AlertEvent; alarm: boolean }[], f?: typeof fetch): Promise<number> {
  if (!items.length) return 0
  const tokens = await pushTokensFor(env.DB, items.map((i) => i.wallet))
  const messages = items.flatMap(({ wallet, event, alarm }) =>
    (tokens.get(wallet) ?? []).map((to) =>
      buildMessage(to, {
        title: event.title,
        body: event.body,
        severity: event.severity,
        alarm,
        data: { url: exitUrl(event.mint, event.type, event.id), eventId: event.id, mint: event.mint, severity: event.severity },
      }),
    ),
  )
  if (!messages.length) return 0
  const res = await sendPush(env, messages, f)
  await settle(deleteTokens(env.DB, res.invalidTokens))
  return res.sent
}
