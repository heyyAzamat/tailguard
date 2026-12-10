// User alert history and the demo "send me a test alert" push.

import { MINTS, type AlertEvent, type EventsResponse } from '../../shared/api'
import type { CoinGecko } from './cg'
import { getTokenMarket } from './cgapi'
import { deliver, insertEventStmt } from './engine'
import type { Env } from './env'
import { badRequest, rateLimited, upstream } from './errors'
import { getPortfolio } from './portfolio'
import { allowPushTest } from './ratelimit'
import { fmtUsd, randomId, settle } from './util'

const SAMPLE_MINT = 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm' // WIF
const SKIP = new Set<string>([MINTS.SOL, MINTS.USDC, 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'])

export async function listEvents(db: D1Database, wallet: string, limit = 50): Promise<EventsResponse> {
  const rows = await db
    .prepare('SELECT * FROM events WHERE wallet = ? ORDER BY fired_at DESC LIMIT ?')
    .bind(wallet, Math.min(Math.max(limit, 1), 100))
    .all<{ id: string; guard_id: string; mint: string; symbol: string; type: AlertEvent['type']; severity: AlertEvent['severity']; title: string; body: string; data: string; fired_at: number }>()
  return {
    events: rows.results.map((r) => ({
      id: r.id,
      guardId: r.guard_id,
      mint: r.mint,
      symbol: r.symbol,
      type: r.type,
      severity: r.severity,
      title: r.title,
      body: r.body,
      data: JSON.parse(r.data) as AlertEvent['data'],
      firedAt: r.fired_at,
    })),
  }
}

/** Sends a realistic critical liquidity alert for the user's top holding (falls back to WIF). */
export async function sendTestPush(env: Env, cg: CoinGecko, wallet: string, now = Date.now(), f?: typeof fetch): Promise<{ ok: true }> {
  const tokens = await env.DB.prepare('SELECT COUNT(*) AS n FROM push_tokens WHERE wallet = ?').bind(wallet).first<{ n: number }>()
  if (!tokens?.n) throw badRequest('No device registered for push yet. Allow notifications in the app first.')
  if (!(await allowPushTest(env.DB, wallet, now))) throw rateLimited('Test alerts are limited to 3 per hour')

  const portfolio = await settle(getPortfolio(env, cg, wallet, now))
  const top = portfolio?.holdings.find((h) => !SKIP.has(h.mint) && !h.isNative)
  let mint = top?.mint ?? SAMPLE_MINT
  let symbol = top?.symbol ?? 'WIF'
  let reserve = top?.liquidityUsd ?? null
  if (!top || reserve === null) {
    const market = await settle(getTokenMarket(cg, mint))
    if (market) {
      mint = market.address
      symbol = top?.symbol ?? market.symbol
      reserve = market.topPools[0]?.reserveUsd ?? market.totalReserveUsd
    }
  }
  const after = reserve ?? 696_000
  const before = after / 0.58
  const event: AlertEvent = {
    id: randomId('e_'),
    guardId: 'test',
    mint,
    symbol,
    type: 'liquidity_drain',
    severity: 'critical',
    title: `🚨 ${symbol} liquidity −42%`,
    body: `Top pool reserve fell from ${fmtUsd(before)} to ${fmtUsd(after)} in 10 min. Tap to exit to USDC. (Test alert)`,
    data: { dropPct: 42, reserveBefore: Math.round(before), reserveAfter: Math.round(after), test: 1 },
    firedAt: now,
  }
  await insertEventStmt(env.DB, wallet, event, true).run()
  const sent = await deliver(env, [{ wallet, event, alarm: true }], f)
  if (sent === 0) throw upstream('Push could not be delivered. Re-open the app to refresh your device token and retry.')
  return { ok: true }
}
