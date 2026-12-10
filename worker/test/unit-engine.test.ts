import { describe, expect, it } from 'vitest'
import type { GuardParams, TailScore, WhaleTrade } from '../../shared/api'
import { type EngineGuard, evaluateGuard, type Market, runEngine } from '../src/engine'

const NOW = Date.parse('2026-12-08T18:00:00Z')
const MIN = 60_000
const MINT = 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm'
const POOL = 'EP2ib6dYdEeqD8MfE2ezHCxX3kP3K2eLKkirfPm5eyMx'

function guard(params: GuardParams, over: Partial<EngineGuard> = {}): EngineGuard {
  return {
    id: 'g1',
    wallet: 'W',
    mint: MINT,
    pool: POOL,
    symbol: 'WIF',
    params,
    baseline: { priceUsd: 1, reserveUsd: 1_200_000, score: 20, at: NOW - 10 * MIN },
    alarm: true,
    cooldownMs: 30 * MIN,
    lastFiredAt: null,
    lastTradeAt: NOW - 5 * MIN,
    lastScore: null,
    createdAt: NOW - 60 * MIN,
    ...over,
  }
}

const score = (n: number, mint = false): TailScore => ({
  score: n,
  band: n >= 60 ? 'red' : n >= 30 ? 'yellow' : 'green',
  computedAt: NOW,
  partial: false,
  factors: [
    { id: 'mint_authority', label: 'Mint authority is still live', points: mint ? 25 : 0, triggered: mint, value: mint ? 'live' : 'revoked', source: 'geckoterminal' },
    { id: 'top10_concentration', label: 'Top 10 holders own 62%', points: 20, triggered: true, value: '62%', source: 'geckoterminal' },
  ],
})

const trade = (kind: 'buy' | 'sell', usd: number, minsAgo: number): WhaleTrade => ({
  tx: `tx${usd}${minsAgo}`,
  kind,
  volumeUsd: usd,
  from: '7VqapKveFwLGkup5hycheaLLkmkrfS83yLp5r8L4A7ET',
  at: new Date(NOW - minsAgo * MIN).toISOString(),
})

describe('liquidity_drain', () => {
  it('fires critical at >= 50% drop using the top pool reserve, with concise copy', () => {
    const r = evaluateGuard(guard({ type: 'liquidity_drain', pct: 30 }), { poolReserveUsd: 504_000 }, NOW)
    expect(r.alert?.severity).toBe('critical')
    expect(r.alert?.title).toBe('🚨 WIF liquidity −58%')
    expect(r.alert?.body).toBe('Top pool reserve fell from $1.2M to $504k in 10 min. Tap to exit to USDC.')
    expect(r.alert?.data).toMatchObject({ dropPct: 58, reserveBefore: 1_200_000, reserveAfter: 504_000 })
    expect(r.patch.lastFiredAt).toBe(NOW)
    expect(r.patch.baseline?.reserveUsd).toBe(504_000)
  })

  it('fires warning between threshold and 50%', () => {
    const r = evaluateGuard(guard({ type: 'liquidity_drain', pct: 30 }), { poolReserveUsd: 696_000 }, NOW)
    expect(r.alert?.severity).toBe('warning')
    expect(r.alert?.title).toBe('🚨 WIF liquidity −42%')
  })

  it('falls back to total reserve when the pool is unknown', () => {
    const r = evaluateGuard(guard({ type: 'liquidity_drain', pct: 30 }, { pool: null }), { price: { priceUsd: 1, reserveUsd: 600_000, change24hPct: 0 } }, NOW)
    expect(r.alert?.body).toMatch(/^Total liquidity fell/)
  })

  it('does not fire below threshold and ratchets the baseline up on new highs', () => {
    expect(evaluateGuard(guard({ type: 'liquidity_drain', pct: 30 }), { poolReserveUsd: 1_000_000 }, NOW).alert).toBeNull()
    const up = evaluateGuard(guard({ type: 'liquidity_drain', pct: 30 }), { poolReserveUsd: 1_500_000 }, NOW)
    expect(up.alert).toBeNull()
    expect(up.patch.baseline?.reserveUsd).toBe(1_500_000)
  })

  it('skips silently when data is missing', () => {
    const r = evaluateGuard(guard({ type: 'liquidity_drain', pct: 30 }), {}, NOW)
    expect(r.alert).toBeNull()
    expect(r.patch).toEqual({ id: 'g1', lastCheckedAt: NOW })
  })
})

describe('price_move', () => {
  it('fires on a drop and resets the baseline', () => {
    const r = evaluateGuard(guard({ type: 'price_move', pct: 25, direction: 'down' }), { price: { priceUsd: 0.7, reserveUsd: null, change24hPct: null } }, NOW)
    expect(r.alert?.title).toBe('📉 WIF −30%')
    expect(r.alert?.severity).toBe('warning')
    expect(r.patch.baseline).toMatchObject({ priceUsd: 0.7, at: NOW })
  })

  it('respects direction', () => {
    const p = { price: { priceUsd: 1.5, reserveUsd: null, change24hPct: null } }
    expect(evaluateGuard(guard({ type: 'price_move', pct: 25, direction: 'down' }), p, NOW).alert).toBeNull()
    expect(evaluateGuard(guard({ type: 'price_move', pct: 25, direction: 'up' }), p, NOW).alert?.title).toBe('📈 WIF +50%')
    expect(evaluateGuard(guard({ type: 'price_move', pct: 25, direction: 'both' }), p, NOW).alert).not.toBeNull()
  })

  it('refreshes a stale (24h+) baseline without firing', () => {
    const g = guard({ type: 'price_move', pct: 25, direction: 'down' }, { baseline: { priceUsd: 1, reserveUsd: null, score: null, at: NOW - 25 * 60 * MIN } })
    const r = evaluateGuard(g, { price: { priceUsd: 0.9, reserveUsd: null, change24hPct: null } }, NOW)
    expect(r.alert).toBeNull()
    expect(r.patch.baseline).toMatchObject({ priceUsd: 0.9, at: NOW })
  })
})

describe('whale_sell', () => {
  it('fires on new sells >= threshold only, newest-first cursor', () => {
    const g = guard({ type: 'whale_sell', usd: 10_000 })
    const r = evaluateGuard(g, { trades: [trade('sell', 48_200, 1), trade('buy', 90_000, 2), trade('sell', 9_000, 3), trade('sell', 70_000, 30)] }, NOW)
    expect(r.alert?.title).toBe('🐋 WIF whale sold $48.2k')
    expect(r.alert?.body).toBe('A single $48.2k sell by 7Vqa…A7ET hit the top pool. Tap to exit to USDC.')
    expect(r.patch.lastTradeAt).toBe(NOW - 1 * MIN)
  })

  it('summarises multiple sells and escalates at 10x', () => {
    const r = evaluateGuard(guard({ type: 'whale_sell', usd: 5_000 }), { trades: [trade('sell', 60_000, 1), trade('sell', 6_000, 2)] }, NOW)
    expect(r.alert?.severity).toBe('critical')
    expect(r.alert?.body).toMatch(/^2 big sells \(\$66k total\)/)
  })

  it('advances the cursor even during cooldown (no stale bursts later)', () => {
    const g = guard({ type: 'whale_sell', usd: 10_000 }, { lastFiredAt: NOW - 5 * MIN })
    const r = evaluateGuard(g, { trades: [trade('sell', 48_200, 1)] }, NOW)
    expect(r.alert).toBeNull()
    expect(r.patch.lastTradeAt).toBe(NOW - MIN)
    expect(r.patch.lastFiredAt).toBeUndefined()
  })
})

describe('risk_jump', () => {
  it('fires when the score crosses minScore; critical with live mint authority', () => {
    const g = guard({ type: 'risk_jump', minScore: 60 }, { lastScore: 35 })
    const r = evaluateGuard(g, { score: score(72, true) }, NOW)
    expect(r.alert?.severity).toBe('critical')
    expect(r.alert?.title).toBe('🚨 WIF risk score 35 → 72')
    expect(r.alert?.body).toBe('Mint authority is still live; Top 10 holders own 62%. Tap to review or exit to USDC.')
    expect(r.patch.lastScore).toBe(72)
  })

  it('does not re-fire while staying above, uses baseline score initially', () => {
    expect(evaluateGuard(guard({ type: 'risk_jump', minScore: 60 }, { lastScore: 70 }), { score: score(75) }, NOW).alert).toBeNull()
    const first = evaluateGuard(guard({ type: 'risk_jump', minScore: 60 }), { score: score(65) }, NOW)
    expect(first.alert?.severity).toBe('warning')
  })

  it('keeps the previous score during cooldown so the crossing fires later', () => {
    const g = guard({ type: 'risk_jump', minScore: 60 }, { lastScore: 35, lastFiredAt: NOW - MIN })
    const r = evaluateGuard(g, { score: score(72) }, NOW)
    expect(r.alert).toBeNull()
    expect(r.patch.lastScore).toBeUndefined()
  })
})

describe('cooldown', () => {
  it('suppresses alerts within 30 min and allows after', () => {
    const p: GuardParams = { type: 'liquidity_drain', pct: 30 }
    const snap = { poolReserveUsd: 500_000 }
    const cooling = evaluateGuard(guard(p, { lastFiredAt: NOW - 29 * MIN }), snap, NOW)
    expect(cooling.alert).toBeNull()
    expect(cooling.patch.baseline).toBeUndefined() // baseline kept so it fires after cooldown
    expect(evaluateGuard(guard(p, { lastFiredAt: NOW - 31 * MIN }), snap, NOW).alert).not.toBeNull()
  })
})

describe('runEngine', () => {
  it('batches market calls: one price call, one pools call, one trades call per pool, one score per mint', async () => {
    const calls = { prices: 0, pools: 0, trades: [] as [string, number][], scores: 0 }
    const market: Market = {
      prices: async (mints) => {
        calls.prices++
        return new Map(mints.map((m) => [m, { priceUsd: 0.5, reserveUsd: 1_000_000, change24hPct: -50 }]))
      },
      poolReserves: async (pools) => {
        calls.pools++
        return new Map(pools.map((p) => [p, 400_000]))
      },
      trades: async (pool, min) => {
        calls.trades.push([pool, min])
        return [trade('sell', 25_000, 1)]
      },
      score: async () => {
        calls.scores++
        return score(80, true)
      },
    }
    const guards = [
      guard({ type: 'price_move', pct: 25, direction: 'down' }, { id: 'a' }),
      guard({ type: 'liquidity_drain', pct: 30 }, { id: 'b' }),
      guard({ type: 'whale_sell', usd: 20_000 }, { id: 'c' }),
      guard({ type: 'whale_sell', usd: 10_000 }, { id: 'd', wallet: 'W2' }),
      guard({ type: 'risk_jump', minScore: 60 }, { id: 'e' }),
      guard({ type: 'risk_jump', minScore: 60 }, { id: 'f', wallet: 'W3' }),
    ]
    const { fired, patches } = await runEngine(guards, market, NOW)
    expect(calls.prices).toBe(1)
    expect(calls.pools).toBe(1)
    expect(calls.trades).toEqual([[POOL, 10_000]])
    expect(calls.scores).toBe(1)
    expect(patches).toHaveLength(6)
    expect(fired.map((f) => f.guard.id).sort()).toEqual(['a', 'b', 'c', 'd', 'e', 'f'])
    expect(fired[0]!.event.id).toMatch(/^e_/)
  })

  it('survives a failing market call', async () => {
    const market: Market = {
      prices: async () => {
        throw new Error('429')
      },
      poolReserves: async () => new Map(),
      trades: async () => [],
      score: async () => null,
    }
    const { fired, patches } = await runEngine([guard({ type: 'price_move', pct: 10, direction: 'both' })], market, NOW)
    expect(fired).toEqual([])
    expect(patches[0]).toEqual({ id: 'g1', lastCheckedAt: NOW })
  })
})
