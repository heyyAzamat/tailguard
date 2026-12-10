// End-to-end tests: real Hono app + real D1/KV (Miniflare) with outbound HTTP mocked.

import { createExecutionContext, createScheduledController, waitOnExecutionContext } from 'cloudflare:test'
import { env as cfEnv } from 'cloudflare:workers'
import { getTransactionDecoder, getCompiledTransactionMessageDecoder } from '@solana/kit'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MINTS, SGT_GROUP, type ApiError } from '../../shared/api'
import { clearCgMemory } from '../src/cg'
import worker from '../src/index'
import { resetLocalRateLimits } from '../src/ratelimit'
import { feed } from '../src/scan'
import { base58Decode, base58Encode, base64Decode, base64Encode } from '../src/util'
import ohlcv from './fixtures/ohlcv-wif.json'
import poolsMulti from './fixtures/pools-multi-wif.json'
import search from './fixtures/search-pools-wif.json'
import prices from './fixtures/simple-price.json'
import info from './fixtures/token-info-wif.json'
import tokenPools from './fixtures/token-pools-wif.json'
import token from './fixtures/token-wif.json'
import holders from './fixtures/top-holders-wif.json'
import trades from './fixtures/trades-wif.json'
import balances from './fixtures/wallet-balances.json'
import pnl from './fixtures/wallet-pnl.json'
import type { Env } from '../src/env'
import { makeWallet, mockFetch, resetDb, signedPayload, siwsMessage } from './helpers'

const env = cfEnv as unknown as Env
const WIF = 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm'
const TOP_POOL = 'EP2ib6dYdEeqD8MfE2ezHCxX3kP3K2eLKkirfPm5eyMx'
const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
const PUSH_TOKEN = 'ExponentPushToken[abcdefghijklmnopqrstuv]'

type Res<T = any> = { status: number; json: T }

let ipCounter = 0
async function call<T = any>(method: string, path: string, opts: { body?: unknown; token?: string; raw?: string } = {}): Promise<Res<T>> {
  const headers: Record<string, string> = { 'cf-connecting-ip': `10.0.0.${++ipCounter % 250}` }
  if (opts.token) headers.authorization = `Bearer ${opts.token}`
  if (opts.body !== undefined || opts.raw !== undefined) headers['content-type'] = 'application/json'
  const req = new Request(`https://api.tailguard.test${path}`, {
    method,
    headers,
    body: opts.raw ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
  })
  const ctx = createExecutionContext()
  const res = await worker.fetch(req as never, env, ctx)
  await waitOnExecutionContext(ctx)
  return { status: res.status, json: (await res.json()) as T }
}

async function signIn(wallet = makeWallet()) {
  const n = await call('POST', '/auth/nonce', { body: { address: wallet.address } })
  expect(n.status).toBe(200)
  const text = siwsMessage({ domain: n.json.domain, address: wallet.address, nonce: n.json.nonce, issuedAt: n.json.issuedAt, expirationTime: n.json.expirationTime, statement: n.json.statement })
  const v = await call('POST', '/auth/verify', { body: signedPayload(wallet, text) })
  expect(v.status).toBe(200)
  return { wallet, token: v.json.token as string, me: v.json.user }
}

// ───────── outbound mocks ─────────

type State = {
  poolReserve: number
  expo: { to: string; channelId: string; title: string; body: string; data: Record<string, string> }[]
  rpc: Record<string, (params: unknown[]) => unknown>
  jupiterOut: string
  expoDead?: boolean
}
let state: State

function cg(path: string): unknown | undefined {
  const p = path.replace(/^\/api\/v3/, '')
  const N = '/onchain/networks/solana'
  if (p === `${N}/tokens/${WIF}/info`) return info
  if (p === `${N}/tokens/${WIF}`) return token
  if (p === `${N}/tokens/${WIF}/pools`) return tokenPools
  if (p === `${N}/tokens/${WIF}/top_holders`) return holders
  if (p === `${N}/pools/${TOP_POOL}/ohlcv/hour`) return ohlcv
  if (p === `${N}/pools/${TOP_POOL}/trades`) return trades
  if (p.startsWith(`${N}/pools/multi/`)) {
    const body = structuredClone(poolsMulti) as { data: { attributes: { address: string; reserve_in_usd: string } }[] }
    for (const d of body.data) if (d.attributes.address === TOP_POOL) d.attributes.reserve_in_usd = String(state.poolReserve)
    return body
  }
  if (p.startsWith('/onchain/simple/networks/solana/token_price/')) return prices
  if (/^\/onchain\/wallets\/[^/]+\/balances$/.test(p)) return p.includes(EMPTY_WALLET) ? { data: { attributes: { balances: [] } } } : balances
  if (/^\/onchain\/wallets\/[^/]+\/pnl$/.test(p)) return pnl
  if (p === '/onchain/search/pools') return search
  if (p === '/search') return { coins: [{ id: 'seeker', symbol: 'SKR', name: 'Seeker' }] }
  if (p === '/simple/price') return { seeker: { usd: 0.072 } }
  return undefined
}

const EMPTY_WALLET = 'US517G5965aydkZ46HS38QLi7UQiSojurfbQfKCELFx'

function installMocks() {
  return mockFetch([
    {
      match: (u) => u.host === 'pro-api.coingecko.com',
      respond: (u, init) => {
        if ((init?.headers as Record<string, string>)['x-cg-pro-api-key'] !== 'test-cg-key') return new Response('{}', { status: 401 })
        return cg(u.pathname) ?? new Response('{"errors":[{"status":"404"}]}', { status: 404 })
      },
    },
    {
      match: (u) => u.host === 'exp.host',
      respond: (_u, init) => {
        const batch = JSON.parse(String(init?.body)) as State['expo']
        if (state.expoDead) return { data: batch.map(() => ({ status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } })) }
        state.expo.push(...batch)
        return { data: batch.map(() => ({ status: 'ok', id: crypto.randomUUID() })) }
      },
    },
    {
      match: (u) => u.host === 'rpc.test.invalid',
      respond: (_u, init) => {
        const req = JSON.parse(String(init?.body))
        const one = (r: { id: number; method: string; params: unknown[] }) => {
          const h = state.rpc[r.method]
          return h ? { jsonrpc: '2.0', id: r.id, result: h(r.params) } : { jsonrpc: '2.0', id: r.id, error: { code: -32601, message: 'nope' } }
        }
        return Array.isArray(req) ? req.map(one) : one(req)
      },
    },
    {
      match: (u) => u.host === 'api.jup.ag' && u.pathname === '/swap/v1/quote',
      respond: (u) => ({ inputMint: u.searchParams.get('inputMint'), inAmount: u.searchParams.get('amount'), outputMint: MINTS.USDC, outAmount: state.jupiterOut, priceImpactPct: '0.001', routePlan: [{ swapInfo: { label: 'Raydium' } }, { swapInfo: { label: 'Orca' } }] }),
    },
    { match: (u) => u.host === 'api.jup.ag' && u.pathname === '/swap/v1/swap', respond: () => ({ swapTransaction: 'SWAPTXBASE64', lastValidBlockHeight: 300 }) },
  ])
}

let mocks: ReturnType<typeof mockFetch>

beforeEach(async () => {
  await resetDb(env.DB)
  clearCgMemory()
  resetLocalRateLimits()
  state = { poolReserve: 3_385_194, expo: [], rpc: {}, jupiterOut: '121000' }
  mocks = installMocks()
})
afterEach(() => mocks.restore())

// ───────── tests ─────────

describe('auth (SIWS)', () => {
  it('nonce → sign → verify → session → /me', async () => {
    const { token, me } = await signIn()
    expect(me).toMatchObject({ tier: 'free', guardLimit: 3, guardCount: 0, checkIntervalSec: 300, proUntil: null })
    const r = await call('GET', '/me', { token })
    expect(r.status).toBe(200)
    expect(r.json.wallet).toBe(me.wallet)
  })

  it('rejects nonce reuse, wrong domain, bad signature, missing session', async () => {
    const w = makeWallet()
    const n = await call('POST', '/auth/nonce', { body: { address: w.address } })
    const text = siwsMessage({ domain: 'tailguard.app', address: w.address, nonce: n.json.nonce, issuedAt: n.json.issuedAt })
    expect((await call('POST', '/auth/verify', { body: signedPayload(w, text) })).status).toBe(200)
    const reuse = await call<ApiError>('POST', '/auth/verify', { body: signedPayload(w, text) })
    expect(reuse.status).toBe(401)
    expect(reuse.json.code).toBe('unauthorized')

    const n2 = await call('POST', '/auth/nonce', { body: { address: w.address } })
    const evil = siwsMessage({ domain: 'evil.app', address: w.address, nonce: n2.json.nonce, issuedAt: n2.json.issuedAt })
    expect((await call('POST', '/auth/verify', { body: signedPayload(w, evil) })).json.error).toBe('Message domain does not match')

    const other = makeWallet()
    const forged = { ...signedPayload(other, siwsMessage({ domain: 'tailguard.app', address: w.address, nonce: n2.json.nonce, issuedAt: n2.json.issuedAt })), address: w.address }
    expect((await call('POST', '/auth/verify', { body: forged })).json.error).toBe('Signature verification failed')

    expect((await call('GET', '/me')).status).toBe(401)
    expect((await call('GET', '/me', { token: 'nope' })).status).toBe(401)
    expect((await call('POST', '/auth/nonce', { body: { address: 'xyz' } })).json).toEqual({ error: 'Invalid wallet address', code: 'bad_request' })
  })
})

describe('market data', () => {
  it('GET /token/:mint aggregates info, pools, candles, holders, whales, score', async () => {
    const r = await call('GET', `/token/${WIF}`)
    expect(r.status).toBe(200)
    const t = r.json
    expect(t).toMatchObject({ mint: WIF, symbol: 'WIF', decimals: 6, gtVerified: true, mintAuthority: 'no', topPool: TOP_POOL, coingeckoId: 'dogwifcoin' })
    expect(t.score.score).toBe(15)
    expect(t.candles.length).toBeGreaterThan(100)
    expect(t.pools.length).toBeLessThanOrEqual(5)
    expect(t.pools[0]).not.toHaveProperty('baseMint')
    expect(t.topHolders[0].label).toBe('Raydium Authority V4')
    expect(t.sources).toContain('coingecko')
    expect(mocks.calls.some((c) => c.url.includes('pro-api.coingecko.com'))).toBe(true)
  })

  it('GET /portfolio/:wallet: dust filtered, SOL native, sorted, PnL joined', async () => {
    const r = await call('GET', `/portfolio/${makeWallet().address}`)
    expect(r.status).toBe(200)
    const p = r.json
    expect(p.holdings.map((h: { symbol: string }) => h.symbol)).toEqual(['WIF', 'SOL', 'USDC'])
    const sol = p.holdings[1]
    expect(sol).toMatchObject({ isNative: true, mint: MINTS.SOL, score: null })
    expect(sol.balance).toBeCloseTo(2.5)
    expect(p.holdings[0]).toMatchObject({ realizedPnlUsd: 100.5, avgBuyPriceUsd: 0.1314, topPool: TOP_POOL })
    expect(p.holdings[0].score.band).toBe('green')
    expect(p.totalValueUsd).toBeCloseTo(766.4, 1)
    expect(p.change24hPct).toBeLessThan(0)
    expect(p.realizedPnlUsd).toBe(120.5)
  })

  it('GET /search by symbol and by address', async () => {
    const r = await call('GET', '/search?q=wif')
    expect(r.status).toBe(200)
    expect(r.json.results.length).toBeGreaterThan(0)
    expect(r.json.results.find((t: { mint: string }) => t.mint === WIF)).toMatchObject({ symbol: 'WIF', decimals: 6 })
    const byAddr = await call('GET', `/search?q=${WIF}`)
    expect(byAddr.json.results[0]).toMatchObject({ mint: WIF, score: { score: 15 } })
    expect((await call('GET', '/search?q=a')).status).toBe(400)
  })

  it('GET /widget/:wallet is compact', async () => {
    const r = await call('GET', `/widget/${makeWallet().address}`)
    expect(Object.keys(r.json).sort()).toEqual(['change24hPct', 'redCount', 'top', 'totalValueUsd', 'updatedAt'])
    expect(r.json.top).toHaveLength(3)
  })

  it('GET /scan detects token, wallet, unknown; validates input', async () => {
    expect((await call('GET', `/scan/${WIF}`)).json.kind).toBe('token')
    expect((await call('GET', `/scan/${makeWallet().address}`)).json.kind).toBe('wallet')
    expect((await call('GET', `/scan/${EMPTY_WALLET}`)).json).toEqual({ kind: 'unknown', address: EMPTY_WALLET })
    expect((await call('GET', '/scan/not-an-address')).status).toBe(400)
  })
})

describe('guards', () => {
  it('CRUD with tier limit and duplicate protection', async () => {
    const { token } = await signIn()
    const c1 = await call('POST', '/guards', { token, body: { mint: WIF, params: { type: 'liquidity_drain', pct: 30 } } })
    expect(c1.status).toBe(201)
    expect(c1.json).toMatchObject({ symbol: 'WIF', pool: TOP_POOL, enabled: true, alarm: true, params: { type: 'liquidity_drain', pct: 30 } })
    expect(c1.json.baseline.reserveUsd).toBeGreaterThan(3_000_000)

    expect((await call('POST', '/guards', { token, body: { mint: WIF, params: { type: 'liquidity_drain', pct: 30 } } })).status).toBe(409)
    expect((await call('POST', '/guards', { token, body: { mint: WIF, params: { type: 'liquidity_drain', pct: 300 } } })).status).toBe(400)
    await call('POST', '/guards', { token, body: { mint: WIF, params: { type: 'price_move', pct: 20, direction: 'down' } } })
    await call('POST', '/guards', { token, body: { mint: WIF, params: { type: 'whale_sell', usd: 5000 } } })
    const over = await call<ApiError>('POST', '/guards', { token, body: { mint: WIF, params: { type: 'risk_jump', minScore: 60 } } })
    expect(over.status).toBe(403)
    expect(over.json.code).toBe('limit_reached')

    const list = await call('GET', '/guards', { token })
    expect(list.json.guards).toHaveLength(3)
    expect(list.json.limit).toBe(3)

    const patched = await call('PATCH', `/guards/${c1.json.id}`, { token, body: { enabled: false, alarm: false } })
    expect(patched.json).toMatchObject({ enabled: false, alarm: false })
    expect((await call('DELETE', `/guards/${c1.json.id}`, { token })).json).toEqual({ ok: true })
    expect((await call('DELETE', `/guards/${c1.json.id}`, { token })).status).toBe(404)
    expect((await call('GET', '/me', { token })).json.guardCount).toBe(2)
  })

  it('POST /guards/quick guards every holding >= $5 (skips SOL/stables, respects limit)', async () => {
    const { token } = await signIn()
    const r = await call('POST', '/guards/quick', { token })
    expect(r.status).toBe(200)
    expect(r.json.created).toBe(2)
    expect(r.json.guards.map((g: { params: { type: string } }) => g.params.type).sort()).toEqual(['liquidity_drain', 'price_move'])
    expect((await call('POST', '/guards/quick', { token })).json.created).toBe(0)
  })
})

describe('cron engine + push', () => {
  const at = (minute: number) => Date.UTC(2026, 11, 8, 18, minute, 0)

  async function runCron(minute: number) {
    const ctx = createExecutionContext()
    await worker.scheduled(createScheduledController({ scheduledTime: at(minute), cron: '* * * * *' }), env, ctx)
    await waitOnExecutionContext(ctx)
  }

  it('fires a critical liquidity alert, pushes to rug-alarm, logs event + feed, honours cooldown', async () => {
    const { token } = await signIn()
    expect((await call('POST', '/push/register', { token, body: { expoPushToken: PUSH_TOKEN, deviceName: 'Seeker' } })).json).toEqual({ ok: true })
    const g = await call('POST', '/guards', { token, body: { mint: WIF, params: { type: 'liquidity_drain', pct: 30 } } })

    state.poolReserve = 1_400_000 // −59%
    await runCron(1) // free tier: not due on minute 1
    expect(state.expo).toHaveLength(0)

    await runCron(5)
    expect(state.expo).toHaveLength(1)
    const msg = state.expo[0]!
    expect(msg.to).toBe(PUSH_TOKEN)
    expect(msg.channelId).toBe('rug-alarm')
    expect(msg.title).toBe('🚨 WIF liquidity −59%')
    expect(msg.body).toMatch(/^Top pool reserve fell from \$3\.39M to \$1\.4M in [^.]+\. Tap to exit to USDC\.$/)
    expect(msg.data.url).toMatch(new RegExp(`^tailguard://exit/${WIF}\\?reason=liquidity_drain&event=e_`))

    const events = await call('GET', '/events', { token })
    expect(events.json.events).toHaveLength(1)
    expect(events.json.events[0]).toMatchObject({ guardId: g.json.id, severity: 'critical', type: 'liquidity_drain' })

    const f = await feed(env.DB, at(6)) // fixed clock; bypasses the 30s HTTP cache on GET /feed
    expect(f.caught24h).toBeGreaterThanOrEqual(1)
    expect(f.events[0]).not.toHaveProperty('guardId')
    expect(f.events[0]).not.toHaveProperty('id')

    state.poolReserve = 500_000 // further drop, but within cooldown
    await runCron(10)
    expect(state.expo).toHaveLength(1)
    expect((await call('GET', '/guards', { token })).json.guards[0].lastFiredAt).toBe(at(5))
  })

  it('removes push tokens Expo reports as DeviceNotRegistered', async () => {
    const { token } = await signIn()
    await call('POST', '/push/register', { token, body: { expoPushToken: PUSH_TOKEN } })
    await call('POST', '/guards', { token, body: { mint: WIF, params: { type: 'liquidity_drain', pct: 30 } } })
    state.expoDead = true
    state.poolReserve = 1_000_000
    await runCron(5)
    const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM push_tokens').first<{ n: number }>()
    expect(row?.n).toBe(0)
  })

  it('POST /push/test sends a realistic alert for the top holding and is limited to 3/hour', async () => {
    const { token } = await signIn()
    expect((await call('POST', '/push/test', { token })).status).toBe(400) // no device yet
    await call('POST', '/push/register', { token, body: { expoPushToken: PUSH_TOKEN } })
    for (let i = 0; i < 3; i++) expect((await call('POST', '/push/test', { token })).json).toEqual({ ok: true })
    expect(state.expo[0]).toMatchObject({ channelId: 'rug-alarm', title: '🚨 WIF liquidity −42%' })
    const limited = await call<ApiError>('POST', '/push/test', { token })
    expect(limited.status).toBe(429)
    expect((await feed(env.DB)).caught24h).toBe(0) // test alerts never reach the public feed (bypass 30s HTTP cache)
  })
})

describe('exit (Jupiter)', () => {
  it('GET /quote returns tx + CoinGecko deviation verdict', async () => {
    const w = makeWallet().address
    const r = await call('GET', `/quote?mint=${WIF}&amount=1000000&wallet=${w}&slippageBps=100`)
    expect(r.status).toBe(200)
    expect(r.json).toMatchObject({ inputMint: WIF, outputMint: MINTS.USDC, transaction: 'SWAPTXBASE64', routeLabel: 'Raydium → Orca', verdict: 'ok', lastValidBlockHeight: 300 })
    expect(r.json.jupiterPriceUsd).toBeCloseTo(0.121)
    state.jupiterOut = '90000' // 26% below CoinGecko
    expect((await call('GET', `/quote?mint=${WIF}&amount=1000000&wallet=${w}`)).json.verdict).toBe('block')
    expect((await call('GET', `/quote?mint=${WIF}&amount=-1&wallet=${w}`)).status).toBe(400)
  })

  it('POST /quote/batch reads exact balances and reports per-mint errors', async () => {
    const { token, wallet } = await signIn()
    state.rpc.getTokenAccountsByOwner = (params) => {
      const program = (params[1] as { programId: string }).programId
      if (program === TOKEN_2022) return { value: [] }
      return { value: [{ pubkey: 'ata', account: { data: { parsed: { info: { mint: WIF, tokenAmount: { amount: '5000000000', decimals: 6 } } } } } }] }
    }
    const single = await call('POST', '/quote/batch', { token, body: { wallet: wallet.address, mints: [WIF] } })
    expect(single.status).toBe(200)
    expect(single.json.quotes).toHaveLength(1)
    expect(single.json.quotes[0]).toMatchObject({ inputMint: WIF, inAmount: '5000000000', transaction: 'SWAPTXBASE64' })
    const zero = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'
    const multi = await call('POST', '/quote/batch', { token, body: { wallet: wallet.address, mints: [WIF, zero, MINTS.USDC] } })
    expect(multi.json.quotes[1]).toEqual({ inputMint: zero, error: 'Zero balance' })
    expect(multi.json.quotes[2]).toEqual({ inputMint: MINTS.USDC, error: 'Already in USDC' })
    expect((await call('POST', '/quote/batch', { token, body: { wallet: makeWallet().address, mints: [WIF] } })).status).toBe(400)
  })
})

describe('tiers', () => {
  const skrMintAccount = () => ({ value: { owner: TOKEN_2022, data: { parsed: { info: { decimals: 6 } } } } })

  it('GET /tier/pro/quote prices $3 in SKR (CoinGecko) and USDC', async () => {
    state.rpc.getAccountInfo = () => skrMintAccount()
    const { token, wallet } = await signIn()
    const r = await call('GET', '/tier/pro/quote', { token })
    expect(r.status).toBe(200)
    expect(r.json.usd).toBe(3)
    expect(r.json.memo).toBe(`tailguard:pro:${wallet.address}`)
    const skr = r.json.options.find((o: { symbol: string }) => o.symbol === 'SKR')
    expect(skr).toMatchObject({ mint: MINTS.SKR, decimals: 6, priceUsd: 0.072, amountRaw: '41666667' })
    const usdc = r.json.options.find((o: { symbol: string }) => o.symbol === 'USDC')
    expect(Number(usdc.amountRaw)).toBeGreaterThanOrEqual(3_000_000)
  })

  it('POST /tier/pro/tx builds a decodable v0 transfer+memo tx paid by the wallet', async () => {
    state.rpc.getAccountInfo = () => skrMintAccount()
    state.rpc.getLatestBlockhash = () => ({ context: { slot: 1 }, value: { blockhash: 'EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k', lastValidBlockHeight: 1234 } })
    const { token, wallet } = await signIn()
    const r = await call('POST', '/tier/pro/tx', { token, body: { mint: MINTS.SKR } })
    expect(r.status).toBe(200)
    expect(r.json).toMatchObject({ symbol: 'SKR', amountRaw: '41666667', lastValidBlockHeight: 1234 })
    const tx = getTransactionDecoder().decode(base64Decode(r.json.transaction))
    const msg = getCompiledTransactionMessageDecoder().decode(tx.messageBytes)
    if (msg.version !== 0) throw new Error('expected a v0 transaction')
    expect(msg.staticAccounts[0]).toBe(wallet.address)
    expect(msg.instructions).toHaveLength(5)
    expect(msg.staticAccounts).toContain(TOKEN_2022)
    expect(new TextDecoder().decode(msg.instructions[4]!.data)).toBe(`tailguard:pro:${wallet.address}`)
    expect((await call('POST', '/tier/pro/tx', { token, body: { mint: WIF } })).status).toBe(400)
  })

  it('POST /tier/pro verifies the payment on-chain, extends 30 days, rejects reuse', async () => {
    const { token, wallet } = await signIn()
    const treasury = env.TREASURY_WALLET
    const memo = `tailguard:pro:${wallet.address}`
    state.rpc.getTransaction = () => ({
      meta: {
        err: null,
        preTokenBalances: [],
        postTokenBalances: [{ mint: MINTS.USDC, owner: treasury, uiTokenAmount: { amount: '3000000', decimals: 6 } }],
        logMessages: [],
        innerInstructions: [],
      },
      transaction: { message: { accountKeys: [{ pubkey: wallet.address, signer: true }], instructions: [{ program: 'spl-memo', parsed: memo }] } },
    })
    const sig = '5iHzbDTostU1iGGQHvnVoJ1wAF4Ywb52eXK6XgCXcNN7PktFN8CoyoVwrJ8GYbvyhLgsaPqcaPC7oJJC4SHqFY4A'
    const r = await call('POST', '/tier/pro', { token, body: { signature: sig } })
    expect(r.status).toBe(200)
    expect(r.json.me).toMatchObject({ tier: 'pro', guardLimit: 25, checkIntervalSec: 60 })
    expect(r.json.me.proUntil).toBeGreaterThan(Date.now() + 29 * 86_400_000)
    const again = await call<ApiError>('POST', '/tier/pro', { token, body: { signature: sig } })
    expect(again.status).toBe(409)
  })

  it('POST /tier/sgt binds a Seeker Genesis Token once (409 for another wallet)', async () => {
    const sgtMint = base58Encode(new Uint8Array(32).fill(3))
    const mintData = sgtMintData(sgtMint)
    state.rpc.getTokenAccountsByOwner = () => ({ context: { slot: 1 }, value: [{ pubkey: EMPTY_WALLET, account: { data: { parsed: { info: { mint: sgtMint, tokenAmount: { amount: '1', decimals: 0 } } } } } }] })
    state.rpc.getMultipleAccounts = () => ({ context: { slot: 1 }, value: [{ owner: TOKEN_2022, data: [base64Encode(mintData), 'base64'], lamports: 1, executable: false, rentEpoch: 0, space: mintData.length }] })
    state.rpc.getAccountInfo = () => ({ context: { slot: 1 }, value: null })
    const a = await signIn()
    const r = await call('POST', '/tier/sgt', { token: a.token })
    expect(r.status).toBe(200)
    expect(r.json).toMatchObject({ ok: true, sgtMint, me: { tier: 'genesis', guardLimit: 25 } })
    const b = await signIn()
    expect((await call('POST', '/tier/sgt', { token: b.token })).status).toBe(409)
  })
})

describe('rpc proxy + misc', () => {
  it('allows listed methods (single + batch), blocks others, limits size', async () => {
    state.rpc.getLatestBlockhash = () => ({ value: { blockhash: 'x', lastValidBlockHeight: 1 } })
    state.rpc.getSlot = () => 42
    const one = await call('POST', '/rpc', { body: { jsonrpc: '2.0', id: 1, method: 'getSlot', params: [] } })
    expect(one.json).toEqual({ jsonrpc: '2.0', id: 1, result: 42 })
    const batch = await call('POST', '/rpc', { body: [{ jsonrpc: '2.0', id: 1, method: 'getSlot' }, { jsonrpc: '2.0', id: 2, method: 'getLatestBlockhash' }] })
    expect(batch.json).toHaveLength(2)
    const bad = await call<ApiError>('POST', '/rpc', { body: { jsonrpc: '2.0', id: 1, method: 'getProgramAccounts', params: [] } })
    expect(bad.status).toBe(403)
    expect((await call('POST', '/rpc', { raw: 'x'.repeat(70_000) })).status).toBe(400)
  })

  it('unknown routes → ApiError 404; health reports config', async () => {
    expect((await call('GET', '/nope')).json).toEqual({ error: 'Route not found', code: 'not_found' })
    expect((await call('GET', '/health')).json).toMatchObject({ ok: true, coingecko: 'pro', rpc: true })
  })

  it('upstream failures become 502 upstream with a safe message', async () => {
    mocks.restore()
    mocks = mockFetch([{ match: () => true, respond: () => ({ error: 'boom' }), status: 500 }])
    const r = await call<ApiError>('GET', `/portfolio/${makeWallet().address}`)
    expect(r.status).toBe(502)
    expect(r.json).toEqual({ error: 'Market data (CoinGecko) is unavailable, try again shortly', code: 'upstream' })
  })
})

/** Token-2022 mint account bytes with MetadataPointer + TokenGroupMember extensions → SGT group. */
function sgtMintData(mint: string): Uint8Array {
  const group = base58Decode(SGT_GROUP)
  const data = new Uint8Array(166 + 4 + 64 + 4 + 72)
  data[165] = 1 // account type: mint
  let o = 166
  const dv = new DataView(data.buffer)
  dv.setUint16(o, 18, true) // MetadataPointer
  dv.setUint16(o + 2, 64, true)
  data.set(group, o + 4 + 32)
  o += 4 + 64
  dv.setUint16(o, 23, true) // TokenGroupMember
  dv.setUint16(o + 2, 72, true)
  data.set(base58Decode(mint), o + 4)
  data.set(group, o + 4 + 32)
  dv.setBigUint64(o + 4 + 64, 1234n, true)
  return data
}
