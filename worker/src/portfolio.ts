import type { Holding, PortfolioResponse, Source, WidgetResponse } from '../../shared/api'
import type { CoinGecko } from './cg'
import { getTokenImages, getTokenInfo, getWalletBalances, getWalletPnl, type WalletBalance } from './cgapi'
import type { Env } from './env'
import { cachedSkrName } from './solana'
import { scoresFor } from './token'
import { mapLimit, settle } from './util'

export const DUST_USD = 0.5
const MAX_SCORED = 25
/** A position worth more than this share of the token's whole liquidity can't be sold at the quoted price. */
const ILLIQUID_SHARE = 0.5

export async function getPortfolio(env: Env, cg: CoinGecko, wallet: string, now = Date.now()): Promise<PortfolioResponse> {
  const [balances, pnl, skrName] = await Promise.all([
    getWalletBalances(cg, wallet),
    settle(getWalletPnl(cg, wallet)),
    cachedSkrName(env, wallet, now),
  ])

  const kept = balances
    .filter((b) => b.balance > 0 && (b.valueUsd ?? 0) >= DUST_USD)
    .map((b) => (isIlliquid(b) ? { ...b, valueUsd: null, illiquid: true } : b))
    .sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1))

  const scorable = kept.filter((b) => !b.isNative).slice(0, MAX_SCORED).map((b) => b.mint)
  const [scoresRes, imagesRes] = await Promise.all([settle(scoresFor(cg, env.DB, scorable, { now })), settle(getTokenImages(cg, scorable))])
  const scores = scoresRes ?? new Map()
  const images = imagesRes ?? new Map<string, string>()

  // metadata for tokens the balances endpoint returned without symbol/name (info is cached 1h)
  const needMeta = kept.filter((b) => !b.isNative && (!b.symbol || !b.name)).slice(0, MAX_SCORED)
  const meta = new Map(
    (await mapLimit(needMeta, 5, async (b) => [b.mint, await settle(getTokenInfo(cg, b.mint))] as const)).filter(([, i]) => i),
  )

  const holdings: Holding[] = kept.map((b) => toHolding(b.imageUrl || !images.get(b.mint) ? b : { ...b, imageUrl: images.get(b.mint)! }, scores.get(b.mint), meta.get(b.mint) ?? null, pnl?.byMint.get(b.mint)))

  let total = 0
  let change = 0
  for (const h of holdings) {
    const v = h.valueUsd ?? 0
    total += v
    if (h.change24hPct !== null && h.change24hPct > -100) change += v - v / (1 + h.change24hPct / 100)
  }
  const prev = total - change
  const sources: Source[] = ['coingecko', 'geckoterminal']
  return {
    wallet,
    skrName,
    totalValueUsd: round2(total),
    change24hUsd: round2(change),
    change24hPct: prev > 0 ? round2((change / prev) * 100) : 0,
    realizedPnlUsd: pnl?.realizedUsd ?? null,
    unrealizedPnlUsd: pnl?.unrealizedUsd ?? null,
    holdings,
    redCount: holdings.filter((h) => h.score?.band === 'red').length,
    updatedAt: now,
    sources,
  }
}

function toHolding(
  b: WalletBalance,
  cached: { score: Holding['score']; topPool: string | null } | undefined,
  info: { symbol: string; name: string; imageUrl: string | null; decimals: number | null } | null,
  pnl: { realizedUsd: number | null; unrealizedUsd: number | null; avgBuyUsd: number | null } | undefined,
): Holding {
  return {
    mint: b.mint,
    symbol: b.symbol ?? info?.symbol ?? '???',
    name: b.name ?? info?.name ?? 'Unknown token',
    imageUrl: b.imageUrl ?? info?.imageUrl ?? null,
    decimals: b.decimals ?? info?.decimals ?? 0,
    priceUsd: b.priceUsd,
    change24hPct: b.change24hPct,
    liquidityUsd: b.reserveUsd,
    topPool: cached?.topPool ?? null,
    score: b.isNative ? null : (cached?.score ?? null),
    balance: b.balance,
    valueUsd: b.valueUsd,
    realizedPnlUsd: pnl?.realizedUsd ?? null,
    unrealizedPnlUsd: pnl?.unrealizedUsd ?? null,
    avgBuyPriceUsd: pnl?.avgBuyUsd ?? null,
    isNative: b.isNative,
    ...('illiquid' in b ? { illiquid: true } : {}),
  }
}

/** Quoted value is fiction: no pool data at all, or the bag is bigger than the market can absorb (scam airdrops). */
export function isIlliquid(b: Pick<WalletBalance, 'isNative' | 'valueUsd' | 'reserveUsd'>): boolean {
  if (b.isNative || b.valueUsd === null) return false
  if (b.reserveUsd === null || b.reserveUsd <= 0) return true
  return b.valueUsd > b.reserveUsd * ILLIQUID_SHARE
}

function round2(n: number) {
  return Math.round(n * 100) / 100
}

export function toWidget(p: PortfolioResponse): WidgetResponse {
  return {
    totalValueUsd: p.totalValueUsd,
    change24hPct: p.change24hPct,
    redCount: p.redCount,
    top: p.holdings.slice(0, 3).map((h) => ({ symbol: h.symbol, change24hPct: h.change24hPct, band: h.score?.band ?? null })),
    updatedAt: p.updatedAt,
  }
}
