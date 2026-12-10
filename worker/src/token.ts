// Token aggregation: detail screen, summaries and cached TailGuard Scores.

import type { Source, TailScore, TokenDetail, TokenSummary } from '../../shared/api'
import type { CoinGecko } from './cg'
import {
  getOhlcv,
  getTokenInfo,
  getTokenMarket,
  getTokenPools,
  getTokenPrices,
  getTopHolders,
  getTrades,
  type PoolFull,
  type TokenInfo,
  type TokenMarket,
} from './cgapi'
import { notFound } from './errors'
import { computeScore } from './score'
import { mapLimit, settle } from './util'

export const SCORE_TTL_MS = 15 * 60_000
const WHALE_MIN_USD = 5_000
const DAY = 86_400_000

const stripPool = ({ baseMint: _b, quoteMint: _q, basePriceUsd: _p, ...pool }: PoolFull) => pool

export type ScoredToken = { score: TailScore; topPool: string | null; info: TokenInfo | null; market: TokenMarket | null }

/** Computes a fresh score from token info + top pool and stores it in D1. */
export async function scoreMint(cg: CoinGecko, db: D1Database | null, mint: string, now = Date.now()): Promise<ScoredToken> {
  const [info, market] = await Promise.all([getTokenInfo(cg, mint), getTokenMarket(cg, mint)])
  const top = market?.topPools[0] ?? null
  const score = computeScore({ info, topPool: top, now })
  if (db) await settle(saveScore(db, mint, score, top?.address ?? null))
  return { score, topPool: top?.address ?? null, info, market }
}

export async function saveScore(db: D1Database, mint: string, score: TailScore, topPool: string | null) {
  await db
    .prepare(
      `INSERT INTO mint_scores (mint, score, score_json, top_pool, computed_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(mint) DO UPDATE SET score = excluded.score, score_json = excluded.score_json,
         top_pool = excluded.top_pool, computed_at = excluded.computed_at`,
    )
    .bind(mint, score.score, JSON.stringify(score), topPool, score.computedAt)
    .run()
}

export type CachedScore = { score: TailScore; topPool: string | null; computedAt: number }

export async function loadScores(db: D1Database, mints: string[]): Promise<Map<string, CachedScore>> {
  const out = new Map<string, CachedScore>()
  const unique = [...new Set(mints)]
  for (let i = 0; i < unique.length; i += 90) {
    const part = unique.slice(i, i + 90)
    const rows = await db
      .prepare(`SELECT mint, score_json, top_pool, computed_at FROM mint_scores WHERE mint IN (${part.map(() => '?').join(',')})`)
      .bind(...part)
      .all<{ mint: string; score_json: string; top_pool: string | null; computed_at: number }>()
    for (const r of rows.results) {
      try {
        out.set(r.mint, { score: JSON.parse(r.score_json) as TailScore, topPool: r.top_pool, computedAt: r.computed_at })
      } catch {
        // ignore corrupt row
      }
    }
  }
  return out
}

/** Scores for many mints: cached when fresher than 15 min, otherwise recomputed (bounded). */
export async function scoresFor(
  cg: CoinGecko,
  db: D1Database,
  mints: string[],
  opts: { now?: number; maxCompute?: number } = {},
): Promise<Map<string, CachedScore>> {
  const now = opts.now ?? Date.now()
  const cached = await settle(loadScores(db, mints))
  const out = new Map(cached ?? [])
  const stale = mints.filter((m) => {
    const c = out.get(m)
    return !c || now - c.computedAt > SCORE_TTL_MS
  })
  const toCompute = stale.slice(0, opts.maxCompute ?? 25)
  await mapLimit(toCompute, 5, async (mint) => {
    const r = await settle(scoreMint(cg, db, mint, now))
    if (r) out.set(mint, { score: r.score, topPool: r.topPool, computedAt: now })
  })
  return out
}

export async function getTokenDetail(cg: CoinGecko, db: D1Database | null, mint: string, now = Date.now()): Promise<TokenDetail> {
  const [info, market, pools, holders, prices] = await Promise.all([
    getTokenInfo(cg, mint),
    getTokenMarket(cg, mint),
    settle(getTokenPools(cg, mint)),
    settle(getTopHolders(cg, mint)),
    settle(getTokenPrices(cg, [mint])),
  ])
  const simple = prices?.get(mint) ?? null
  if (!info && !market) throw notFound('Token not found on Solana')

  const topPools = (pools && pools.length ? pools : (market?.topPools ?? [])).slice(0, 5)
  const top = topPools[0] ?? market?.topPools[0] ?? null
  const [candles, trades] = await Promise.all([
    top ? settle(getOhlcv(cg, top.address)) : null,
    top ? settle(getTrades(cg, top.address, WHALE_MIN_USD)) : null,
  ])

  const score = computeScore({ info, topPool: top, now })
  if (db) await settle(saveScore(db, mint, score, top?.address ?? null))

  const sources: Source[] = ['coingecko', 'geckoterminal']
  const priceUsd = simple?.priceUsd ?? market?.priceUsd ?? top?.basePriceUsd ?? null
  return {
    mint,
    symbol: info?.symbol ?? market?.symbol ?? '???',
    name: info?.name ?? market?.name ?? 'Unknown token',
    imageUrl: info?.imageUrl ?? market?.imageUrl ?? null,
    decimals: info?.decimals ?? market?.decimals ?? 0,
    priceUsd,
    change24hPct: simple?.change24hPct ?? (top?.baseMint === mint ? top.priceChange.h24 : null),
    liquidityUsd: market?.totalReserveUsd ?? simple?.reserveUsd ?? null,
    topPool: top?.address ?? null,
    score,
    description: info?.description ?? null,
    websites: info?.websites ?? [],
    twitter: info?.twitter ?? null,
    gtScore: info?.gtScore ?? null,
    gtVerified: info?.gtVerified ?? false,
    holdersCount: info?.holdersCount ?? null,
    top10Pct: info?.top10Pct ?? null,
    mintAuthority: info?.mintAuthority ?? null,
    freezeAuthority: info?.freezeAuthority ?? null,
    pools: topPools.map(stripPool),
    candles: candles ?? [],
    topHolders: holders ?? [],
    whaleTrades: (trades ?? []).filter((t) => now - Date.parse(t.at) <= DAY && t.volumeUsd >= WHALE_MIN_USD).slice(0, 20),
    coingeckoId: info?.coingeckoId ?? market?.coingeckoId ?? null,
    sources,
  }
}

export function toSummary(d: TokenDetail): TokenSummary {
  return {
    mint: d.mint,
    symbol: d.symbol,
    name: d.name,
    imageUrl: d.imageUrl,
    decimals: d.decimals,
    priceUsd: d.priceUsd,
    change24hPct: d.change24hPct,
    liquidityUsd: d.liquidityUsd,
    topPool: d.topPool,
    score: d.score,
  }
}
