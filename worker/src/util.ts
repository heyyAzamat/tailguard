// Small dependency-free helpers shared by all modules.

/** Parses CoinGecko-style numeric fields (often strings). Returns null for missing / non-finite. */
export function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : null
}

export function str(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

// ───────── base58 ─────────

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const B58_MAP = new Map([...B58].map((c, i) => [c, i]))

export function base58Decode(s: string): Uint8Array {
  const bytes: number[] = [] // little-endian accumulator
  for (const ch of s) {
    let carry = B58_MAP.get(ch)
    if (carry === undefined) throw new Error('invalid base58')
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i]! * 58
      bytes[i] = carry & 0xff
      carry >>= 8
    }
    while (carry > 0) {
      bytes.push(carry & 0xff)
      carry >>= 8
    }
  }
  for (const ch of s) {
    if (ch !== '1') break
    bytes.push(0)
  }
  return Uint8Array.from(bytes.reverse())
}

export function base58Encode(bytes: Uint8Array): string {
  const digits: number[] = []
  for (const byte of bytes) {
    let carry = byte
    for (let i = 0; i < digits.length; i++) {
      carry += digits[i]! << 8
      digits[i] = carry % 58
      carry = (carry / 58) | 0
    }
    while (carry > 0) {
      digits.push(carry % 58)
      carry = (carry / 58) | 0
    }
  }
  let out = ''
  for (const b of bytes) {
    if (b !== 0) break
    out += '1'
  }
  for (let i = digits.length - 1; i >= 0; i--) out += B58[digits[i]!]
  return out
}

const ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

/** True for a base58 string that decodes to a 32-byte public key. */
export function isAddress(s: unknown): s is string {
  if (typeof s !== 'string' || !ADDRESS_RE.test(s)) return false
  try {
    return base58Decode(s).length === 32
  } catch {
    return false
  }
}

// ───────── base64 ─────────

export function base64Decode(s: string): Uint8Array {
  const norm = s.replace(/-/g, '+').replace(/_/g, '/').replace(/\s/g, '')
  const padded = norm + '='.repeat((4 - (norm.length % 4)) % 4)
  const bin = atob(padded)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export function base64Encode(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin)
}

export function base64UrlEncode(bytes: Uint8Array): string {
  return base64Encode(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

// ───────── crypto ─────────

export function randomBytes(n: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(n))
}

export function randomId(prefix = ''): string {
  return prefix + base58Encode(randomBytes(12))
}

export async function sha256Hex(s: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

// ───────── async ─────────

export function chunk<T>(arr: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size))
  return out
}

/** Maps with bounded concurrency, preserving order. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i]!, i)
    }
  })
  await Promise.all(workers)
  return out
}

/** Resolves to null instead of throwing (for best-effort enrichment). */
export async function settle<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p
  } catch {
    return null
  }
}

export function withTimeout<T>(p: Promise<T>, ms: number, label = 'operation'): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, rej) => {
    t = setTimeout(() => rej(new Error(`${label} timed out`)), ms)
  })
  return Promise.race([p, timeout]).finally(() => clearTimeout(t))
}

// ───────── formatting (push copy) ─────────

export function fmtUsd(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return 'n/a'
  const a = Math.abs(n)
  const sign = n < 0 ? '-' : ''
  if (a >= 1e9) return `${sign}$${trim(a / 1e9)}B`
  if (a >= 1e6) return `${sign}$${trim(a / 1e6)}M`
  if (a >= 1e3) return `${sign}$${trim(a / 1e3)}k`
  if (a >= 1) return `${sign}$${a.toFixed(2)}`
  if (a === 0) return '$0'
  return `${sign}$${a.toPrecision(3)}`
}

function trim(n: number): string {
  return n >= 100 ? Math.round(n).toString() : n.toFixed(n >= 10 ? 1 : 2).replace(/\.?0+$/, '')
}

export function fmtPct(n: number, digits = 0): string {
  return `${Math.abs(n).toFixed(digits)}%`
}

export function fmtDuration(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000))
  if (min < 60) return `${min} min`
  const h = Math.round(min / 60)
  if (h < 48) return `${h}h`
  return `${Math.round(h / 24)}d`
}

/** CoinGecko symbols sometimes carry a leading "$" (e.g. "$WIF"). */
export function cleanSymbol(s: string | null | undefined): string {
  const v = (s ?? '').trim().replace(/^\$/, '')
  return v.length ? v.slice(0, 16) : '???'
}

export function toUi(raw: string | bigint, decimals: number): number {
  const big = typeof raw === 'bigint' ? raw : BigInt(raw)
  const base = 10n ** BigInt(decimals)
  return Number(big / base) + Number(big % base) / Number(base)
}

export function toRaw(ui: number, decimals: number, roundUp = true): bigint {
  // tolerance absorbs float noise such as 3 / 0.1 * 1e6 = 29999999.999999996
  const scaled = ui * 10 ** decimals
  return BigInt(roundUp ? Math.ceil(scaled - 1e-9) : Math.floor(scaled + 1e-9))
}
