import { describe, expect, it } from 'vitest'
import { impersonates } from '../src/known'

const USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'
describe('impersonates', () => {
  it('flags look-alike spelling of a famous ticker', () => {
    expect(impersonates('ՍSDΤ', 'FakeMint111')).toBe('USDT') // Armenian U + Greek T
    expect(impersonates('UЅDС', 'FakeMint111')).toBe('USDC') // Cyrillic S and C
  })
  it('flags the exact ticker on a non-canonical mint', () => {
    expect(impersonates('ETH', 'HVsTZQBmomA6PvRbHfqFs897ApeLTdjKDE41CDNx6Pxk')).toBe('ETH')
  })
  it('passes the real mint and unrelated tickers', () => {
    expect(impersonates('USDT', USDT)).toBeNull()
    expect(impersonates('POPCAT', 'x')).toBeNull()
    expect(impersonates('GOAT', 'x')).toBeNull()
    expect(impersonates(null, 'x')).toBeNull()
  })
})

import { isIlliquid } from '../src/portfolio'
describe('isIlliquid', () => {
  it('flags a bag bigger than half the liquidity, or with no pool data', () => {
    expect(isIlliquid({ isNative: false, valueUsd: 185_000_000, reserveUsd: 101_000_000 })).toBe(true)
    expect(isIlliquid({ isNative: false, valueUsd: 500, reserveUsd: null })).toBe(true)
    expect(isIlliquid({ isNative: false, valueUsd: 190_000, reserveUsd: 2_100_000 })).toBe(false)
    expect(isIlliquid({ isNative: true, valueUsd: 4_000, reserveUsd: null })).toBe(false)
  })
})
