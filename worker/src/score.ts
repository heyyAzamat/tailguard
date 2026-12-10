// TailGuard Score: our own transparent metric computed from CoinGecko / GeckoTerminal onchain data.
// 0 = safe, 100 = dangerous. 0–29 green, 30–59 yellow, 60+ red.

import type { Pool, RiskBand, ScoreFactor, TailScore } from '../../shared/api'
import type { TokenInfo } from './cgapi'
import { impersonates, REGULATED_ISSUER } from './known'
import { fmtUsd } from './util'

export type ScoreInput = {
  info: TokenInfo | null
  /** pool with the highest reserve */
  topPool: Pool | null
  now: number
}

const DAY = 86_400_000
/** Below this many h1 trades the sells/buys ratio is noise. */
const MIN_TRADES_FOR_PRESSURE = 10

export function band(score: number): RiskBand {
  return score >= 60 ? 'red' : score >= 30 ? 'yellow' : 'green'
}

const pct = (n: number) => `${n % 1 === 0 ? n : n.toFixed(1)}%`

export function computeScore({ info, topPool, now }: ScoreInput): TailScore {
  const factors: ScoreFactor[] = []
  let partial = false
  const add = (f: Omit<ScoreFactor, 'source'>) => factors.push({ ...f, source: 'geckoterminal' })

  const mint = info?.address ?? ''
  const issuer = REGULATED_ISSUER[mint] ?? null
  // impersonation: famous ticker (or a look-alike spelling of it) on a mint that isn't the real one
  {
    const fake = impersonates(info?.symbol, mint)
    add({ id: 'impersonation', label: fake ? `Not the real ${fake}: copies its ticker` : 'Ticker check', points: fake ? 40 : 0, triggered: !!fake, value: fake ? `fake ${fake}` : 'ok' })
  }
  // mint authority
  {
    const v = info?.mintAuthority ?? null
    if (v === null) partial = true
    const live = v !== null && v !== 'no'
    const risky = live && !issuer
    add({ id: 'mint_authority', label: issuer && live ? `Mint authority held by ${issuer} (regulated issuer)` : risky ? 'Mint authority is still live' : 'Mint authority', points: risky ? 25 : 0, triggered: risky, value: v === null ? 'unknown' : issuer && live ? issuer : live ? 'live' : 'revoked' })
  }
  // freeze authority
  {
    const v = info?.freezeAuthority ?? null
    if (v === null) partial = true
    const live = v !== null && v !== 'no'
    const risky = live && !issuer
    add({ id: 'freeze_authority', label: issuer && live ? `Freeze authority held by ${issuer} (regulated issuer)` : risky ? 'Freeze authority is still live' : 'Freeze authority', points: risky ? 20 : 0, triggered: risky, value: v === null ? 'unknown' : issuer && live ? issuer : live ? 'live' : 'revoked' })
  }
  // honeypot
  {
    const v = info?.isHoneypot ?? null
    if (v === null) partial = true
    const points = v === 'yes' ? 40 : v === 'unknown' ? 5 : 0
    add({ id: 'honeypot', label: v === 'yes' ? 'Flagged as honeypot (can’t sell)' : v === 'unknown' ? 'Honeypot check inconclusive' : 'Honeypot check', points, triggered: points > 0, value: v ?? 'unknown' })
  }
  // top-10 concentration
  {
    const v = info?.top10Pct ?? null
    if (v === null) partial = true
    // stablecoin top holders are exchanges and bridges, not insiders
    const points = v === null || issuer ? 0 : v > 50 ? 20 : v > 30 ? 10 : 0
    add({ id: 'top10_concentration', label: points ? `Top 10 holders own ${pct(round1(v!))}` : 'Top 10 holders share', points, triggered: points > 0, value: v === null ? 'unknown' : pct(round1(v)) })
  }
  // developer holding
  {
    const v = info?.devHoldingPct ?? null
    const points = v !== null && v > 10 ? 10 : 0
    add({ id: 'dev_holding', label: points ? `Developer holds ${pct(round1(v!))}` : 'Developer holding', points, triggered: points > 0, value: v === null ? 'unknown' : pct(round1(v)) })
  }
  // liquidity of top pool
  {
    const v = topPool?.reserveUsd ?? null
    if (v === null) partial = true
    const points = v === null ? 0 : v < 10_000 ? 20 : v < 50_000 ? 10 : 0
    add({ id: 'low_liquidity', label: points ? `Thin liquidity: ${fmtUsd(v)} in top pool` : 'Top pool liquidity', points, triggered: points > 0, value: fmtUsd(v) })
  }
  // locked liquidity
  {
    const v = topPool?.lockedLiquidityPct ?? null
    const points = v !== null && v < 50 ? 5 : 0
    add({ id: 'unlocked_liquidity', label: points ? `Only ${pct(round1(v!))} of liquidity locked` : 'Locked liquidity', points, triggered: points > 0, value: v === null ? 'n/a' : pct(round1(v)) })
  }
  // GT score
  {
    const v = info?.gtScore ?? null
    const points = v !== null && v < 50 ? 10 : 0
    add({ id: 'low_gt_score', label: points ? `Low GT Score (${Math.round(v!)}/100)` : 'GT Score', points, triggered: points > 0, value: v === null ? 'unknown' : `${Math.round(v)}/100` })
  }
  // young pool
  {
    const created = topPool?.createdAt ? Date.parse(topPool.createdAt) : NaN
    const ageMs = Number.isFinite(created) ? now - created : null
    const points = ageMs !== null && ageMs < DAY ? 10 : 0
    add({ id: 'young_pool', label: points ? `Top pool is only ${formatAge(ageMs!)} old` : 'Pool age', points, triggered: points > 0, value: ageMs === null ? 'unknown' : formatAge(ageMs) })
  }
  // sell pressure
  {
    const tx = topPool?.txH1 ?? null
    let points = 0
    let value = 'n/a'
    if (tx) {
      const ratio = tx.buys > 0 ? tx.sells / tx.buys : tx.sells > 0 ? Infinity : 0
      value = `${tx.sells} sells / ${tx.buys} buys (1h)`
      if (tx.buys + tx.sells >= MIN_TRADES_FOR_PRESSURE && ratio > 2) points = 10
    }
    add({ id: 'sell_pressure', label: points ? 'Heavy sell pressure in the last hour' : 'Sell pressure (1h)', points, triggered: points > 0, value })
  }

  const score = Math.min(100, factors.reduce((s, f) => s + f.points, 0))
  return { score, band: band(score), factors, computedAt: now, partial: partial || info === null }
}

function round1(n: number) {
  return Math.round(n * 10) / 10
}

function formatAge(ms: number): string {
  const h = ms / 3_600_000
  if (h < 1) return `${Math.max(1, Math.round(ms / 60_000))}m`
  if (h < 48) return `${Math.round(h)}h`
  const d = h / 24
  return d < 365 ? `${Math.round(d)}d` : `${(d / 365).toFixed(1)}y`
}
