// CoinGecko HTTP client: auth header, layered cache, in-request dedupe, stale-if-error.
//
// Cache layers (fastest first):
//   1. isolate memory (survives between requests on the same isolate)
//   2. Cache API (caches.default; free and unmetered, per colo)
//   3. KV, only for TTL >= 5 min - KV free tier allows 1k writes/day, so hot data never goes there.
//
// Without CG_API_KEY the client falls back to the public GeckoTerminal / CoinGecko APIs
// (same JSON:API shapes for /onchain). Good enough for local dev; wallet endpoints need the key.

import type { Source } from '../../shared/api'
import type { Env } from './env'
import { UpstreamError } from './errors'

export const TTL = {
  price: 30,
  pool: 60,
  wallet: 60,
  ohlcv: 300,
  search: 300,
  info: 3600,
  holders: 3600,
  day: 86400,
} as const

const PRO_BASE = 'https://pro-api.coingecko.com/api/v3'
const PUBLIC_CG = 'https://api.coingecko.com/api/v3'
const PUBLIC_GT = 'https://api.geckoterminal.com/api/v2'
const KV_MIN_TTL = 300
const STALE_FACTOR = 10 // serve stale data up to 10x TTL when upstream fails
const MEMORY_MAX = 600

type Query = Record<string, string | number | boolean | undefined | null>
type MemEntry = { value: unknown; freshUntil: number; staleUntil: number }

const memory = new Map<string, MemEntry>()

function memGet(key: string): MemEntry | undefined {
  const e = memory.get(key)
  if (!e) return undefined
  if (e.staleUntil < Date.now()) {
    memory.delete(key)
    return undefined
  }
  return e
}

function memSet(key: string, value: unknown, ttlSec: number) {
  if (memory.size >= MEMORY_MAX) {
    const oldest = memory.keys().next().value
    if (oldest !== undefined) memory.delete(oldest)
  }
  const now = Date.now()
  memory.delete(key)
  memory.set(key, { value, freshUntil: now + ttlSec * 1000, staleUntil: now + ttlSec * 1000 * STALE_FACTOR })
}

/** For tests. */
export function clearCgMemory() {
  memory.clear()
}

export class CgNotFound extends Error {}

export interface CgOptions {
  fetch?: typeof fetch
  /** disable Cache API / KV (tests) */
  noSharedCache?: boolean
  waitUntil?: (p: Promise<unknown>) => void
}

export class CoinGecko {
  private readonly inflight = new Map<string, Promise<unknown>>()
  private readonly fetchFn: typeof fetch
  readonly keyed: boolean
  /** Credits actually spent by this instance (cache misses). */
  calls = 0

  constructor(
    private readonly env: Pick<Env, 'CG_API_KEY' | 'CACHE'>,
    private readonly opts: CgOptions = {},
  ) {
    this.fetchFn = opts.fetch ?? ((input, init) => fetch(input, init))
    this.keyed = !!env.CG_API_KEY
  }

  /** Attribution for onchain data. */
  get onchainSource(): Source {
    return 'geckoterminal'
  }

  /**
   * GET a CoinGecko path (e.g. "/onchain/networks/solana/tokens/x/info").
   * 404 → throws CgNotFound (cached negatively for a short time). Other failures → UpstreamError,
   * unless a stale copy is available.
   */
  async get<T>(path: string, query: Query = {}, ttlSec: number = TTL.pool, opts: { fresh?: boolean } = {}): Promise<T> {
    const qs = buildQuery(query)
    const key = `${path}${qs ? `?${qs}` : ''}`

    if (!opts.fresh) {
      const m = memGet(key)
      if (m && m.freshUntil > Date.now()) return unwrapCached<T>(m.value)
    }

    const pending = this.inflight.get(key)
    if (pending) return pending as Promise<T>

    const p = this.load<T>(key, path, qs, ttlSec, !!opts.fresh).finally(() => this.inflight.delete(key))
    this.inflight.set(key, p)
    return p
  }

  private async load<T>(key: string, path: string, qs: string, ttlSec: number, fresh: boolean): Promise<T> {
    if (!fresh) {
      const shared = await this.sharedGet(key, ttlSec)
      if (shared !== undefined) {
        memSet(key, shared, ttlSec)
        return unwrapCached<T>(shared)
      }
    }
    try {
      const value = await this.fetchJson(path, qs)
      memSet(key, value, ttlSec)
      this.background(this.sharedPut(key, value, ttlSec))
      return value as T
    } catch (err) {
      if (err instanceof CgNotFound) {
        memSet(key, NOT_FOUND, Math.min(ttlSec, 300))
        throw err
      }
      const stale = memory.get(key)
      if (stale && stale.staleUntil > Date.now() && stale.value !== NOT_FOUND) return stale.value as T
      throw err
    }
  }

  private url(path: string, qs: string): string {
    let base = PRO_BASE
    let p = path
    if (!this.keyed) {
      if (path.startsWith('/onchain/')) {
        base = PUBLIC_GT
        p = path.slice('/onchain'.length)
      } else {
        base = PUBLIC_CG
      }
    }
    return `${base}${p}${qs ? `?${qs}` : ''}`
  }

  private async fetchJson(path: string, qs: string): Promise<unknown> {
    const headers: Record<string, string> = { accept: 'application/json' }
    if (this.env.CG_API_KEY) headers['x-cg-pro-api-key'] = this.env.CG_API_KEY
    const url = this.url(path, qs)

    for (let attempt = 0; ; attempt++) {
      this.calls++
      let res: Response
      try {
        res = await this.fetchFn(url, { headers, signal: AbortSignal.timeout(8000) })
      } catch (e) {
        if (attempt === 0) continue
        throw new UpstreamError('coingecko', 0, e instanceof Error ? e.message : 'network error')
      }
      if (res.ok) return res.json()
      if (res.status === 404) throw new CgNotFound(path)
      const retryable = res.status === 429 || res.status >= 500
      if (retryable && attempt === 0) {
        await sleep(res.status === 429 ? 600 : 250)
        continue
      }
      // never include the URL (could reveal a key in some setups) or the full body
      throw new UpstreamError('coingecko', res.status, `${path} failed`)
    }
  }

  private cacheRequest(key: string): Request {
    return new Request(`https://cg-cache.tailguard.internal${key.startsWith('/') ? '' : '/'}${key}`)
  }

  private async sharedGet(key: string, ttlSec: number): Promise<unknown | undefined> {
    if (this.opts.noSharedCache) return undefined
    try {
      const cache = typeof caches === 'undefined' ? undefined : caches.default
      if (cache) {
        const hit = await cache.match(this.cacheRequest(key))
        if (hit) return await hit.json()
      }
      if (ttlSec >= KV_MIN_TTL) {
        const v = await this.env.CACHE.get(`cg:${key}`, 'json')
        if (v !== null) return v
      }
    } catch {
      // cache problems must never break a request
    }
    return undefined
  }

  private async sharedPut(key: string, value: unknown, ttlSec: number): Promise<void> {
    if (this.opts.noSharedCache) return
    const body = JSON.stringify(value)
    try {
      const cache = typeof caches === 'undefined' ? undefined : caches.default
      if (cache) {
        await cache.put(
          this.cacheRequest(key),
          new Response(body, { headers: { 'content-type': 'application/json', 'cache-control': `max-age=${ttlSec}` } }),
        )
      }
      if (ttlSec >= KV_MIN_TTL && body.length < 1_000_000) {
        await this.env.CACHE.put(`cg:${key}`, body, { expirationTtl: ttlSec })
      }
    } catch {
      // ignore
    }
  }

  private background(p: Promise<unknown>) {
    if (this.opts.waitUntil) this.opts.waitUntil(p)
    else p.catch(() => {})
  }
}

const NOT_FOUND = { __cgNotFound: true } as const

function unwrapCached<T>(v: unknown): T {
  if (v === NOT_FOUND) throw new CgNotFound('cached 404')
  return v as T
}

function buildQuery(q: Query): string {
  const parts: string[] = []
  for (const k of Object.keys(q).sort()) {
    const v = q[k]
    if (v === undefined || v === null) continue
    parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
  }
  return parts.join('&')
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}
