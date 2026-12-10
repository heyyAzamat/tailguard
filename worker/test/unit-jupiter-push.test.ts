import { describe, expect, it, vi } from 'vitest'
import { MINTS } from '../../shared/api'
import { buildQuoteResponse, jupiterSwapToUsdc, NoRouteError, routeLabel, verdictFor } from '../src/jupiter'
import { buildMessage, isExpoPushToken, sendPush } from '../src/push'
import quote from './fixtures/jup-quote-v1.json'

const WIF = 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm'
const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const env = { JUPITER_API_KEY: undefined } as never

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

describe('Jupiter', () => {
  it('route label from routePlan', () => {
    expect(routeLabel(quote.routePlan)).toBe(quote.routePlan.map((s) => s.swapInfo.label).join(' → '))
    expect(routeLabel(undefined)).toBe('Jupiter')
  })

  it('verdict thresholds', () => {
    expect([verdictFor(0.5), verdictFor(3), verdictFor(10), verdictFor(10.1), verdictFor(null)]).toEqual(['ok', 'warn', 'warn', 'block', 'warn'])
  })

  it('implied price vs CoinGecko → deviation', () => {
    const q = { inAmount: '1000000', outAmount: '121299', priceImpactPct: 0.135, routeLabel: 'x', transaction: 'AQ==', lastValidBlockHeight: 1 }
    const r = buildQuoteResponse(q, WIF, 6, 0.12139)
    expect(r.jupiterPriceUsd).toBeCloseTo(0.121299)
    expect(r.deviationPct).toBeCloseTo(0.07, 1)
    expect(r.verdict).toBe('ok')
    expect(r.outputMint).toBe(MINTS.USDC)
    expect(buildQuoteResponse(q, WIF, 6, 0.2).verdict).toBe('block')
    expect(buildQuoteResponse(q, WIF, 6, null).deviationPct).toBeNull()
  })

  it('uses Metis v1 quote+swap (keyless) and builds the request correctly', async () => {
    const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url)
      if (u.includes('/swap/v1/quote')) return json(quote)
      if (u.endsWith('/swap/v1/swap')) {
        const body = JSON.parse(String(init?.body))
        expect(body.userPublicKey).toBe(WALLET)
        expect(body.dynamicComputeUnitLimit).toBe(true)
        expect(body.quoteResponse.outAmount).toBe(quote.outAmount)
        return json({ swapTransaction: 'BASE64TX', lastValidBlockHeight: 457059117 })
      }
      return json({}, 500)
    })
    const r = await jupiterSwapToUsdc(env, { inputMint: WIF, amount: '1000000', wallet: WALLET, slippageBps: 100 }, f as typeof fetch)
    expect(r.transaction).toBe('BASE64TX')
    expect(r.lastValidBlockHeight).toBe(457059117)
    expect(r.priceImpactPct).toBeCloseTo(Math.abs(Number(quote.priceImpactPct)) * 100, 6)
    expect(String(f.mock.calls[0]![0])).toMatch(/^https:\/\/api\.jup\.ag\/swap\/v1\/quote\?.*outputMint=EPjFWdd5/)
    expect((f.mock.calls[0]![1] as RequestInit).headers).not.toHaveProperty('x-api-key')
  })

  it('falls back to v2 /order (Metis-only) when v1 is down, sends x-api-key when configured', async () => {
    const f = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
      const u = String(url)
      if (u.includes('/swap/v1/')) return json({ error: 'gone' }, 503)
      if (u.includes('/swap/v2/order')) {
        expect(u).toContain('excludeRouters=jupiterz%2Cdflow%2Cokx')
        expect(u).toContain(`taker=${WALLET}`)
        return json({ inAmount: '1000000', outAmount: '121106', priceImpact: -0.2657, routePlan: quote.routePlan, transaction: 'V2TX', lastValidBlockHeight: '457059117' })
      }
      return json({}, 500)
    })
    const r = await jupiterSwapToUsdc({ JUPITER_API_KEY: 'k' } as never, { inputMint: WIF, amount: '1000000', wallet: WALLET, slippageBps: 100 }, f as typeof fetch)
    expect(r.transaction).toBe('V2TX')
    expect(r.priceImpactPct).toBeCloseTo(0.2657)
    expect((f.mock.calls[0]![1] as RequestInit).headers).toHaveProperty('x-api-key', 'k')
  })

  it('maps "no route" to NoRouteError', async () => {
    const f = vi.fn(async (_u?: unknown, _i?: unknown) => json({ error: 'Could not find any route', errorCode: 'COULD_NOT_FIND_ANY_ROUTE' }, 400))
    await expect(jupiterSwapToUsdc(env, { inputMint: WIF, amount: '1', wallet: WALLET, slippageBps: 50 }, f as typeof fetch)).rejects.toBeInstanceOf(NoRouteError)
  })
})

describe('Expo push', () => {
  const data = { url: 'tailguard://exit/x?reason=liquidity_drain&event=e1', eventId: 'e1', mint: 'x', severity: 'critical' as const }

  it('validates tokens', () => {
    expect(isExpoPushToken('ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]')).toBe(true)
    expect(isExpoPushToken('ExpoPushToken[abcdefghijkl]')).toBe(true)
    expect(isExpoPushToken('fcm:abc')).toBe(false)
  })

  it('routes critical+alarm to rug-alarm channel, others to guards', () => {
    expect(buildMessage('t', { title: 'a', body: 'b', data, severity: 'critical', alarm: true })).toMatchObject({ channelId: 'rug-alarm', priority: 'high', categoryId: 'guard-alert', sound: 'default' })
    expect(buildMessage('t', { title: 'a', body: 'b', data, severity: 'critical', alarm: false }).channelId).toBe('guards')
    expect(buildMessage('t', { title: 'a', body: 'b', data, severity: 'warning', alarm: true }).channelId).toBe('guards')
  })

  it('batches by 100 and reports DeviceNotRegistered tokens', async () => {
    const msgs = Array.from({ length: 150 }, (_, i) => buildMessage(`ExponentPushToken[tok${i}xxxxxxxx]`, { title: 't', body: 'b', data, severity: 'warning', alarm: false }))
    const f = vi.fn(async (_u: unknown, init?: RequestInit) => {
      const batch = JSON.parse(String(init?.body)) as { to: string }[]
      return json({
        data: batch.map((m) => (m.to === 'ExponentPushToken[tok7xxxxxxxx]' ? { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } } : { status: 'ok', id: 'x' })),
      })
    })
    const r = await sendPush({ EXPO_ACCESS_TOKEN: 'secret' }, msgs, f as typeof fetch)
    expect(f).toHaveBeenCalledTimes(2)
    expect(r).toEqual({ sent: 149, failed: 1, invalidTokens: ['ExponentPushToken[tok7xxxxxxxx]'] })
    expect((f.mock.calls[0]![1] as RequestInit).headers).toHaveProperty('authorization', 'Bearer secret')
  })
})
