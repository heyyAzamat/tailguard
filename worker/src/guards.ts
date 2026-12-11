// Guards CRUD (D1) + validation. The cron evaluation lives in engine.ts.

import {
  MINTS,
  TIER_LIMITS,
  type CreateGuardRequest,
  type Guard,
  type GuardParams,
  type GuardsResponse,
  type QuickGuardResponse,
  type UpdateGuardRequest,
} from '../../shared/api'
import type { CoinGecko } from './cg'
import { getPoolsMulti, getTokenInfo, getTokenMarket, imageUrl } from './cgapi'
import { getUser, tierOf } from './db'
import type { Env } from './env'
import { badRequest, conflict, limitReached, notFound } from './errors'
import { getPortfolio } from './portfolio'
import { scoreMint } from './token'
import { isAddress, isRecord, randomId } from './util'

export type Baseline = Guard['baseline']

export type GuardRow = {
  id: string
  wallet: string
  mint: string
  pool: string | null
  symbol: string
  image_url: string | null
  type: GuardParams['type']
  params: string
  baseline: string
  enabled: number
  alarm: number
  cooldown_s: number
  last_fired_at: number | null
  last_checked_at: number | null
  last_trade_at: number | null
  last_score: number | null
  created_at: number
}

export const DEFAULT_COOLDOWN_S = 1800
const STABLES = new Set<string>([MINTS.USDC, 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'])

export function rowToGuard(r: GuardRow): Guard {
  return {
    id: r.id,
    mint: r.mint,
    symbol: r.symbol,
    imageUrl: imageUrl(r.image_url),
    pool: r.pool,
    params: JSON.parse(r.params) as GuardParams,
    baseline: JSON.parse(r.baseline) as Baseline,
    enabled: r.enabled === 1,
    alarm: r.alarm === 1,
    lastFiredAt: r.last_fired_at,
    createdAt: r.created_at,
  }
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Validates and normalises user-supplied params. Throws 400 with a helpful message. */
export function validateParams(p: unknown): GuardParams {
  if (!isRecord(p)) throw badRequest('params is required')
  switch (p.type) {
    case 'price_move': {
      if (!finite(p.pct) || p.pct < 1 || p.pct > 1000) throw badRequest('price_move.pct must be 1..1000')
      if (p.direction !== 'up' && p.direction !== 'down' && p.direction !== 'both') throw badRequest('price_move.direction must be up, down or both')
      if (p.direction === 'down' && p.pct >= 100) throw badRequest('A price cannot fall 100% or more')
      return { type: 'price_move', pct: p.pct, direction: p.direction }
    }
    case 'liquidity_drain':
      if (!finite(p.pct) || p.pct < 5 || p.pct > 95) throw badRequest('liquidity_drain.pct must be 5..95')
      return { type: 'liquidity_drain', pct: p.pct }
    case 'whale_sell':
      if (!finite(p.usd) || p.usd < 100 || p.usd > 1e9) throw badRequest('whale_sell.usd must be 100..1,000,000,000')
      return { type: 'whale_sell', usd: Math.round(p.usd) }
    case 'risk_jump':
      if (!finite(p.minScore) || p.minScore < 1 || p.minScore > 100) throw badRequest('risk_jump.minScore must be 1..100')
      return { type: 'risk_jump', minScore: Math.round(p.minScore) }
    default:
      throw badRequest('Unknown guard type')
  }
}

export async function guardLimit(db: D1Database, wallet: string, now = Date.now()): Promise<number> {
  return TIER_LIMITS[tierOf(await getUser(db, wallet), now)].guards
}

export async function listGuards(db: D1Database, wallet: string): Promise<GuardsResponse> {
  const [rows, limit] = await Promise.all([
    db.prepare('SELECT * FROM guards WHERE wallet = ? ORDER BY created_at DESC').bind(wallet).all<GuardRow>(),
    guardLimit(db, wallet),
  ])
  return { guards: rows.results.map(rowToGuard), limit }
}

type TokenContext = { symbol: string; imageUrl: string | null; pool: string | null; baseline: Baseline }

/** Resolves symbol, top pool and baseline values for a new (or re-armed) guard. */
export async function tokenContext(cg: CoinGecko, db: D1Database, mint: string, type: GuardParams['type'], now = Date.now()): Promise<TokenContext> {
  if (type === 'risk_jump') {
    const s = await scoreMint(cg, db, mint, now)
    if (!s.info && !s.market) throw notFound('Token not found on Solana')
    const top = s.market?.topPools[0] ?? null
    return {
      symbol: s.info?.symbol ?? s.market?.symbol ?? '???',
      imageUrl: s.info?.imageUrl ?? s.market?.imageUrl ?? null,
      pool: top?.address ?? null,
      baseline: { priceUsd: s.market?.priceUsd ?? null, reserveUsd: top?.reserveUsd ?? s.market?.totalReserveUsd ?? null, score: s.score.score, at: now },
    }
  }
  const [market, info] = await Promise.all([getTokenMarket(cg, mint), getTokenInfo(cg, mint).catch(() => null)])
  if (!market) throw notFound('Token not found on Solana')
  const top = market.topPools[0] ?? null
  return {
    symbol: info?.symbol ?? market.symbol,
    imageUrl: info?.imageUrl ?? market.imageUrl,
    pool: top?.address ?? null,
    baseline: { priceUsd: market.priceUsd, reserveUsd: top?.reserveUsd ?? market.totalReserveUsd, score: null, at: now },
  }
}

export async function createGuard(env: Env, cg: CoinGecko, wallet: string, body: Partial<CreateGuardRequest>, now = Date.now()): Promise<Guard> {
  if (!isAddress(body.mint)) throw badRequest('Invalid mint')
  const params = validateParams(body.params)
  const limit = await guardLimit(env.DB, wallet, now)
  const existing = await env.DB.prepare('SELECT * FROM guards WHERE wallet = ?').bind(wallet).all<GuardRow>()
  if (existing.results.length >= limit)
    throw limitReached(limit < 25 ? `Free plan allows ${limit} guards. Upgrade to Pro or verify your Seeker Genesis Token for 25.` : `Guard limit (${limit}) reached`)
  if (existing.results.some((g) => g.mint === body.mint && g.params === JSON.stringify(params))) throw conflict('You already have this guard')

  const ctx = await tokenContext(cg, env.DB, body.mint, params.type, now)
  if (params.type === 'whale_sell' && !ctx.pool) throw badRequest('No liquidity pool found for this token')
  return insertGuard(env.DB, wallet, body.mint, params, ctx, body.alarm ?? params.type === 'liquidity_drain', now)
}

async function insertGuard(db: D1Database, wallet: string, mint: string, params: GuardParams, ctx: TokenContext, alarm: boolean, now: number): Promise<Guard> {
  const row: GuardRow = {
    id: randomId('g_'),
    wallet,
    mint,
    pool: ctx.pool,
    symbol: ctx.symbol,
    image_url: ctx.imageUrl,
    type: params.type,
    params: JSON.stringify(params),
    baseline: JSON.stringify(ctx.baseline),
    enabled: 1,
    alarm: alarm ? 1 : 0,
    cooldown_s: DEFAULT_COOLDOWN_S,
    last_fired_at: null,
    last_checked_at: now,
    last_trade_at: params.type === 'whale_sell' ? now : null,
    last_score: ctx.baseline.score,
    created_at: now,
  }
  await db
    .prepare(
      `INSERT INTO guards (id, wallet, mint, pool, symbol, image_url, type, params, baseline, enabled, alarm, cooldown_s,
        last_fired_at, last_checked_at, last_trade_at, last_score, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .bind(row.id, row.wallet, row.mint, row.pool, row.symbol, row.image_url, row.type, row.params, row.baseline, row.enabled, row.alarm,
      row.cooldown_s, row.last_fired_at, row.last_checked_at, row.last_trade_at, row.last_score, row.created_at)
    .run()
  return rowToGuard(row)
}

async function ownGuard(db: D1Database, wallet: string, id: string): Promise<GuardRow> {
  const row = await db.prepare('SELECT * FROM guards WHERE id = ? AND wallet = ?').bind(id, wallet).first<GuardRow>()
  if (!row) throw notFound('Guard not found')
  return row
}

export async function updateGuard(env: Env, cg: CoinGecko, wallet: string, id: string, body: Partial<UpdateGuardRequest>, now = Date.now()): Promise<Guard> {
  const row = await ownGuard(env.DB, wallet, id)
  if (body.enabled !== undefined && typeof body.enabled !== 'boolean') throw badRequest('enabled must be boolean')
  if (body.alarm !== undefined && typeof body.alarm !== 'boolean') throw badRequest('alarm must be boolean')
  const params = body.params !== undefined ? validateParams(body.params) : (JSON.parse(row.params) as GuardParams)
  const typeChanged = params.type !== row.type
  const reArmed = body.enabled === true && row.enabled === 0
  const next = { ...row, params: JSON.stringify(params), type: params.type }
  if (body.enabled !== undefined) next.enabled = body.enabled ? 1 : 0
  if (body.alarm !== undefined) next.alarm = body.alarm ? 1 : 0
  if (typeChanged || reArmed) {
    // a stale baseline would fire instantly - take a fresh snapshot
    const ctx = await tokenContext(cg, env.DB, row.mint, params.type, now)
    next.baseline = JSON.stringify(ctx.baseline)
    next.pool = ctx.pool ?? row.pool
    next.last_score = ctx.baseline.score
    next.last_trade_at = now
    next.last_checked_at = now
  }
  await env.DB.prepare(
    'UPDATE guards SET params = ?, type = ?, enabled = ?, alarm = ?, baseline = ?, pool = ?, last_score = ?, last_trade_at = ?, last_checked_at = ? WHERE id = ?',
  )
    .bind(next.params, next.type, next.enabled, next.alarm, next.baseline, next.pool, next.last_score, next.last_trade_at, next.last_checked_at, id)
    .run()
  return rowToGuard(next)
}

export async function deleteGuard(db: D1Database, wallet: string, id: string) {
  await ownGuard(db, wallet, id)
  await db.prepare('DELETE FROM guards WHERE id = ? AND wallet = ?').bind(id, wallet).run()
}

/** "Guard my whole bag": liquidity_drain 30% + price_move down 25% for every holding >= $5. */
export async function quickGuards(env: Env, cg: CoinGecko, wallet: string, now = Date.now()): Promise<QuickGuardResponse> {
  const limit = await guardLimit(env.DB, wallet, now)
  const existing = (await env.DB.prepare('SELECT * FROM guards WHERE wallet = ?').bind(wallet).all<GuardRow>()).results
  let slots = limit - existing.length
  if (slots <= 0) throw limitReached(`Guard limit (${limit}) reached`)

  const portfolio = await getPortfolio(env, cg, wallet, now)
  const holdings = portfolio.holdings.filter((h) => (h.valueUsd ?? 0) >= 5 && !h.isNative && !STABLES.has(h.mint))
  const pools = await getPoolsMulti(cg, holdings.map((h) => h.topPool).filter((p): p is string => !!p)).catch(() => new Map())

  const defaults: GuardParams[] = [
    { type: 'liquidity_drain', pct: 30 },
    { type: 'price_move', pct: 25, direction: 'down' },
  ]
  const created: Guard[] = []
  for (const h of holdings) {
    for (const params of defaults) {
      if (slots <= 0) break
      if (existing.some((g) => g.mint === h.mint && g.type === params.type)) continue
      const poolReserve = h.topPool ? (pools.get(h.topPool)?.reserveUsd ?? null) : null
      const ctx: TokenContext = {
        symbol: h.symbol,
        imageUrl: h.imageUrl,
        pool: h.topPool,
        baseline: { priceUsd: h.priceUsd, reserveUsd: poolReserve ?? h.liquidityUsd, score: h.score?.score ?? null, at: now },
      }
      if (params.type === 'liquidity_drain' && ctx.baseline.reserveUsd === null) continue
      if (params.type === 'liquidity_drain' && poolReserve === null) ctx.pool = null // compare total reserve consistently
      if (params.type === 'price_move' && ctx.baseline.priceUsd === null) continue
      created.push(await insertGuard(env.DB, wallet, h.mint, params, ctx, params.type === 'liquidity_drain', now))
      slots--
    }
  }
  return { created: created.length, guards: created }
}
