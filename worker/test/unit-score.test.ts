import { describe, expect, it } from 'vitest'
import { normalizeTokenInfo, normalizeTokenMarket, type PoolFull } from '../src/cgapi'
import { band, computeScore } from '../src/score'
import risky from './fixtures/token-info-risky.json'
import wifInfo from './fixtures/token-info-wif.json'
import wifToken from './fixtures/token-wif.json'

const NOW = Date.parse('2026-12-08T18:00:00Z')

const wifTop = () => normalizeTokenMarket(wifToken)!.topPools[0]!

describe('TailGuard Score', () => {
  it('scores WIF green: only the inconclusive honeypot check and top-10 > 30% add points', () => {
    const s = computeScore({ info: normalizeTokenInfo(wifInfo), topPool: wifTop(), now: NOW })
    expect(s.score).toBe(15)
    expect(s.band).toBe('green')
    expect(s.partial).toBe(false)
    expect(s.factors).toHaveLength(11)
    const triggered = s.factors.filter((f) => f.triggered).map((f) => f.id)
    expect(triggered).toEqual(['honeypot', 'top10_concentration'])
    expect(s.factors.find((f) => f.id === 'top10_concentration')!.value).toBe('44.9%')
    expect(s.factors.every((f) => f.source === 'geckoterminal')).toBe(true)
  })

  it('scores a fresh rug-like token red with every factor explained', () => {
    const pool: PoolFull = {
      ...wifTop(),
      reserveUsd: 8_200,
      lockedLiquidityPct: 0,
      createdAt: new Date(NOW - 3 * 3_600_000).toISOString(),
      txH1: { buys: 10, sells: 42 },
    }
    const s = computeScore({ info: normalizeTokenInfo(risky), topPool: pool, now: NOW })
    // mint 25 + top10 20 + dev 10 + liquidity 20 + locked 5 + gt 10 + young 10 + sells 10
    expect(s.score).toBe(100)
    expect(s.band).toBe('red')
    const byId = Object.fromEntries(s.factors.map((f) => [f.id, f]))
    expect(byId.mint_authority!.label).toBe('Mint authority is still live')
    expect(byId.low_liquidity!.value).toBe('$8.2k')
    expect(byId.young_pool!.value).toBe('3h')
    expect(byId.freeze_authority!.triggered).toBe(false)
  })

  it('is partial (never invents numbers) when inputs are missing', () => {
    const info = normalizeTokenInfo(wifInfo)!
    const s = computeScore({ info: { ...info, top10Pct: null, mintAuthority: null }, topPool: null, now: NOW })
    expect(s.partial).toBe(true)
    expect(s.factors.find((f) => f.id === 'top10_concentration')!.value).toBe('unknown')
    expect(s.factors.find((f) => f.id === 'mint_authority')!.points).toBe(0)
    expect(computeScore({ info: null, topPool: null, now: NOW }).partial).toBe(true)
  })

  it('ignores sell pressure on tiny samples and caps at 100', () => {
    const pool = { ...wifTop(), txH1: { buys: 1, sells: 5 } }
    const s = computeScore({ info: normalizeTokenInfo(wifInfo), topPool: pool, now: NOW })
    expect(s.factors.find((f) => f.id === 'sell_pressure')!.triggered).toBe(false)
  })

  it('bands', () => {
    expect([band(0), band(29), band(30), band(59), band(60), band(100)]).toEqual(['green', 'green', 'yellow', 'yellow', 'red', 'red'])
  })
})

describe('TailGuard Score: known tokens', () => {
  const base = { topPool: null, now: Date.UTC(2026, 11, 10) }
  const info = (address: string, symbol: string) => ({
    address, symbol, name: symbol, decimals: 6, imageUrl: null, coingeckoId: null, websites: [], twitter: null,
    description: null, gtScore: 79, gtVerified: true, holdersCount: null, top10Pct: 60,
    mintAuthority: 'Issuer1111', freezeAuthority: 'Issuer1111', isHoneypot: 'no' as const, devHoldingPct: 0,
  })
  it('does not score a regulated issuer’s authorities or exchange-held supply', () => {
    const s = computeScore({ ...base, info: info('Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', 'USDT') })
    expect(s.band).toBe('green')
    expect(s.factors.find((f) => f.id === 'freeze_authority')!.label).toContain('Tether')
  })
  it('turns a look-alike USDT red', () => {
    const s = computeScore({ ...base, info: info('FakeMint1111111111111111111111111111111111', 'ՍSDΤ') })
    expect(s.factors.find((f) => f.id === 'impersonation')!.triggered).toBe(true)
    expect(s.band).toBe('red')
  })
})
