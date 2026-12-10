import { describe, expect, it } from 'vitest'
import {
  normalizeBalances,
  normalizeHolders,
  normalizeOhlcv,
  normalizePnl,
  normalizePool,
  normalizeSearchPools,
  normalizeTokenInfo,
  normalizeTokenMarket,
  normalizeTokenPrices,
  normalizeTrades,
  uiBalance,
  WSOL,
} from '../src/cgapi'
import ohlcv from './fixtures/ohlcv-wif.json'
import pool from './fixtures/pool-wif.json'
import search from './fixtures/search-pools-wif.json'
import prices from './fixtures/simple-price.json'
import info from './fixtures/token-info-wif.json'
import tokenPools from './fixtures/token-pools-wif.json'
import token from './fixtures/token-wif.json'
import holders from './fixtures/top-holders-wif.json'
import trades from './fixtures/trades-wif.json'
import balances from './fixtures/wallet-balances.json'
import pnl from './fixtures/wallet-pnl.json'

const WIF = 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm'

describe('CoinGecko normalizers (real GeckoTerminal responses)', () => {
  it('token info: security + holders', () => {
    const t = normalizeTokenInfo(info)!
    expect(t.symbol).toBe('WIF')
    expect(t.decimals).toBe(6)
    expect(t.mintAuthority).toBe('no')
    expect(t.freezeAuthority).toBe('no')
    expect(t.isHoneypot).toBe('unknown')
    expect(t.top10Pct).toBeCloseTo(44.8656)
    expect(t.holdersCount).toBe(264982)
    expect(t.gtVerified).toBe(true)
    expect(t.twitter).toBe('dogwifcoin')
    expect(normalizeTokenInfo({ data: null })).toBeNull()
  })

  it('pool: strings → numbers, dex name from included', () => {
    const p = normalizePool((pool as { data: unknown }).data)!
    expect(p.address).toBe('EP2ib6dYdEeqD8MfE2ezHCxX3kP3K2eLKkirfPm5eyMx')
    expect(p.name).toBe('WIF / SOL')
    expect(p.dex).toBe('Raydium')
    expect(p.reserveUsd).toBeCloseTo(3385194.9479)
    expect(p.txH1).toEqual({ buys: 38, sells: 13 })
    expect(p.priceChange.h24).toBeCloseTo(-3.912)
    expect(p.baseMint).toBe(WIF)
    expect(p.lockedLiquidityPct).toBeCloseTo(99.73)
  })

  it('token with top_pools: pools sorted by reserve', () => {
    const m = normalizeTokenMarket(token)!
    expect(m.priceUsd).toBeCloseTo(0.12139)
    expect(m.totalReserveUsd).toBeGreaterThan(2_000_000)
    expect(m.topPools.length).toBe(3)
    expect(m.topPools[0]!.reserveUsd).toBeGreaterThanOrEqual(m.topPools[1]!.reserveUsd ?? 0)
  })

  it('simple token prices map', () => {
    const p = normalizeTokenPrices(prices)
    expect(p.get(WIF)!.priceUsd).toBeCloseTo(0.12139)
    expect(p.get(WIF)!.reserveUsd).toBeCloseTo(2386695.128)
    expect(p.get(WIF)!.change24hPct).toBeCloseTo(-3.726)
  })

  it('ohlcv sorted ascending, 6-tuples', () => {
    const c = normalizeOhlcv(ohlcv)
    expect(c.length).toBeGreaterThan(100)
    expect(c[0]!).toHaveLength(6)
    expect(c[0]![0]).toBeLessThan(c[c.length - 1]![0])
  })

  it('trades', () => {
    const t = normalizeTrades(trades)
    expect(t.length).toBeGreaterThan(0)
    expect(['buy', 'sell']).toContain(t[0]!.kind)
    expect(t[0]!.volumeUsd).toBeGreaterThan(1000)
  })

  it('search pools → unique tokens with best pool', () => {
    const hits = normalizeSearchPools(search)
    expect(hits.length).toBeGreaterThan(0)
    expect(new Set(hits.map((h) => h.mint)).size).toBe(hits.length)
    expect(hits.find((h) => h.mint === WIF)).toMatchObject({ symbol: 'WIF', decimals: 6 })
    expect(hits[0]!.name.length).toBeGreaterThan(0)
  })

  it('pools list with dex include', () => {
    const p = normalizePool((tokenPools as { data: unknown[] }).data[0], new Map([['raydium', 'Raydium']]))
    expect(p?.dex).toBe('Raydium')
  })

  it('wallet balances: native SOL, raw vs ui balances', () => {
    const b = normalizeBalances(balances)
    const sol = b.find((x) => x.isNative)!
    expect(sol.mint).toBe(WSOL)
    expect(sol.balance).toBeCloseTo(2.5)
    expect(b.find((x) => x.mint === WIF)!.balance).toBeCloseTo(5000)
    expect(b.find((x) => x.symbol === 'USDC')!.balance).toBeCloseTo(12.5)
    // alternative shape: list of resources
    const alt = normalizeBalances({ data: [{ attributes: { token_type: 'spl', address: WIF, balance: '5000', decimals: 6, price_usd: '0.1', value_usd: '500' } }] })
    expect(alt[0]!.balance).toBe(5000)
  })

  it('uiBalance picks the reading consistent with value_usd', () => {
    expect(uiBalance('1000000', 6, 2, 2)).toBe(1)
    expect(uiBalance('1000000', 6, 2, 2_000_000)).toBe(1_000_000)
    expect(uiBalance('1.5', 6, null, null)).toBe(1.5)
    expect(uiBalance('1500000', 6, null, null)).toBe(1.5)
  })

  it('pnl', () => {
    const p = normalizePnl(pnl)
    expect(p.realizedUsd).toBe(120.5)
    expect(p.byMint.get(WIF)!.avgBuyUsd).toBeCloseTo(0.1314)
    expect(normalizePnl({ total_realized_pnl_usd: '1', token_stats: [] }).realizedUsd).toBe(1)
  })

  it('top holders', () => {
    const h = normalizeHolders(holders)
    expect(h[0]).toMatchObject({ rank: 1, label: 'Raydium Authority V4', percentage: 4.5 })
  })
})
