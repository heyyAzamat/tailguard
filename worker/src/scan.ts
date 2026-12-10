import type { FeedResponse, ScanResponse, SearchResponse, TokenSummary } from '../../shared/api'
import type { CoinGecko } from './cg'
import { getPool, getTokenInfo, searchPools } from './cgapi'
import type { Env } from './env'
import { badRequest } from './errors'
import { getPortfolio } from './portfolio'
import { getTokenDetail, loadScores, toSummary } from './token'
import { isAddress, settle } from './util'

/** Detection order: token → pool → wallet with balances → unknown. */
export async function scanAddress(env: Env, cg: CoinGecko, addr: string, now = Date.now()): Promise<ScanResponse> {
  if (!isAddress(addr)) throw badRequest('Not a valid Solana address')

  const info = await getTokenInfo(cg, addr)
  if (info) return { kind: 'token', token: await getTokenDetail(cg, env.DB, addr, now) }

  const pool = await getPool(cg, addr)
  if (pool?.baseMint) {
    const { baseMint: _b, quoteMint: _q, basePriceUsd: _p, ...p } = pool
    return { kind: 'pool', pool: p, token: await getTokenDetail(cg, env.DB, pool.baseMint, now) }
  }

  // wallet endpoint unavailable (no key / upstream) → can't classify, fall through to unknown
  const portfolio = await settle(getPortfolio(env, cg, addr, now))
  if (portfolio && portfolio.holdings.length > 0) return { kind: 'wallet', portfolio }
  return { kind: 'unknown', address: addr }
}

export async function search(env: Env, cg: CoinGecko, q: string): Promise<SearchResponse> {
  const query = q.trim()
  if (query.length < 2 || query.length > 64) throw badRequest('Query must be 2..64 characters')
  if (isAddress(query)) {
    const detail = await settle(getTokenDetail(cg, env.DB, query))
    return { results: detail ? [toSummary(detail)] : [] }
  }
  const hits = (await searchPools(cg, query)).slice(0, 10)
  const scores = (await settle(loadScores(env.DB, hits.map((h) => h.mint)))) ?? new Map()
  const results: TokenSummary[] = hits.map((h) => ({
    mint: h.mint,
    symbol: h.symbol,
    name: h.name,
    imageUrl: h.imageUrl,
    decimals: h.decimals ?? 0,
    priceUsd: h.priceUsd,
    change24hPct: h.change24hPct,
    liquidityUsd: h.liquidityUsd,
    topPool: h.pool,
    score: scores.get(h.mint)?.score ?? null,
  }))
  return { results }
}

export async function feed(db: D1Database, now = Date.now()): Promise<FeedResponse> {
  const since = now - 86_400_000
  const [rows, count] = await Promise.all([
    db
      .prepare('SELECT mint, symbol, type, severity, title, body, data, fired_at FROM events WHERE is_test = 0 AND fired_at > ? ORDER BY fired_at DESC LIMIT 30')
      .bind(since)
      .all<{ mint: string; symbol: string; type: FeedResponse['events'][number]['type']; severity: FeedResponse['events'][number]['severity']; title: string; body: string; data: string; fired_at: number }>(),
    db.prepare('SELECT COUNT(*) AS n FROM events WHERE is_test = 0 AND fired_at > ?').bind(since).first<{ n: number }>(),
  ])
  return {
    events: rows.results.map((r) => ({
      mint: r.mint,
      symbol: r.symbol,
      type: r.type,
      severity: r.severity,
      title: r.title,
      body: r.body,
      data: anonymise(JSON.parse(r.data) as Record<string, number | string | null>),
      firedAt: r.fired_at,
    })),
    caught24h: count?.n ?? 0,
  }
}

/** Drops wallet-like fields (e.g. whale seller) from public data. Market facts stay. */
function anonymise(d: Record<string, number | string | null>): Record<string, number | string | null> {
  const { from: _from, ...rest } = d
  return rest
}
