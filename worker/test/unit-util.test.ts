import { describe, expect, it } from 'vitest'
import { base58Decode, base58Encode, fmtDuration, fmtUsd, isAddress, mapLimit, toRaw, toUi } from '../src/util'

describe('util', () => {
  it('base58 round-trips, incl. leading zeros', () => {
    for (const bytes of [new Uint8Array(32), new Uint8Array(32).fill(7), Uint8Array.from([0, 0, 1, 2, 255])]) {
      expect(base58Decode(base58Encode(bytes))).toEqual(bytes)
    }
    expect(base58Encode(new Uint8Array(32))).toBe('11111111111111111111111111111111')
  })

  it('validates Solana addresses', () => {
    expect(isAddress('EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm')).toBe(true)
    expect(isAddress('So11111111111111111111111111111111111111112')).toBe(true)
    expect(isAddress('0xdeadbeef')).toBe(false)
    expect(isAddress('EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjl0')).toBe(false)
    expect(isAddress('1111')).toBe(false)
    expect(isAddress(42)).toBe(false)
  })

  it('formats money and durations for push copy', () => {
    expect(fmtUsd(1_200_000)).toBe('$1.2M')
    expect(fmtUsd(696_000)).toBe('$696k')
    expect(fmtUsd(48_200)).toBe('$48.2k')
    expect(fmtUsd(0.000123)).toBe('$0.000123')
    expect(fmtUsd(null)).toBe('n/a')
    expect(fmtDuration(10 * 60_000)).toBe('10 min')
    expect(fmtDuration(3 * 3_600_000)).toBe('3h')
  })

  it('converts amounts without float drift', () => {
    expect(toRaw(3 / 0.1, 6)).toBe(30_000_000n)
    expect(toRaw(2.9985, 6)).toBe(2_998_500n)
    expect(toUi('123456789', 6)).toBeCloseTo(123.456789)
    expect(toUi(10n ** 18n, 9)).toBe(1e9)
  })

  it('mapLimit keeps order and bounds concurrency', async () => {
    let active = 0
    let peak = 0
    const out = await mapLimit([5, 1, 3, 2, 4], 2, async (n) => {
      peak = Math.max(peak, ++active)
      await new Promise((r) => setTimeout(r, n))
      active--
      return n * 2
    })
    expect(out).toEqual([10, 2, 6, 4, 8])
    expect(peak).toBe(2)
  })
})
