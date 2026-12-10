import { ed25519 } from '@noble/curves/ed25519.js'
import { vi } from 'vitest'
import schema from '../schema.sql?raw'
import { base58Encode, base64Encode } from '../src/util'

export function makeWallet() {
  const { secretKey, publicKey } = ed25519.keygen()
  const address = base58Encode(publicKey)
  return {
    address,
    sign: (msg: Uint8Array) => ed25519.sign(msg, secretKey),
  }
}

export function siwsMessage(p: { domain: string; address: string; nonce: string; issuedAt: string; expirationTime?: string; statement?: string; uri?: string }) {
  return [
    `${p.domain} wants you to sign in with your Solana account:`,
    p.address,
    '',
    p.statement ?? 'Sign in to TailGuard',
    '',
    `URI: ${p.uri ?? `https://${p.domain}`}`,
    'Version: 1',
    'Chain ID: mainnet',
    `Nonce: ${p.nonce}`,
    `Issued At: ${p.issuedAt}`,
    ...(p.expirationTime ? [`Expiration Time: ${p.expirationTime}`] : []),
  ].join('\n')
}

export function signedPayload(wallet: ReturnType<typeof makeWallet>, text: string) {
  const bytes = new TextEncoder().encode(text)
  return { address: wallet.address, signedMessage: base64Encode(bytes), signature: base64Encode(wallet.sign(bytes)) }
}

export async function applySchema(db: D1Database) {
  const statements = schema
    .split('\n')
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)
  await db.batch(statements.map((s) => db.prepare(s)))
}

export async function resetDb(db: D1Database) {
  await applySchema(db)
  const tables = ['users', 'sessions', 'nonces', 'push_tokens', 'guards', 'events', 'mint_scores', 'payments', 'pro_quotes', 'exits', 'push_tests', 'name_cache']
  await db.batch(tables.map((t) => db.prepare(`DELETE FROM ${t}`)))
}

type Route = { match: (url: URL, init?: RequestInit) => boolean; respond: (url: URL, init?: RequestInit) => unknown; status?: number }

/** Routes outbound fetch() calls to canned JSON. Unmatched calls fail loudly. */
export function mockFetch(routes: Route[]) {
  const calls: { url: string; body?: string }[] = []
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    calls.push({ url: url.href, body: typeof init?.body === 'string' ? init.body : undefined })
    for (const r of routes) {
      if (r.match(url, init)) {
        const body = r.respond(url, init)
        if (body instanceof Response) return body
        return new Response(JSON.stringify(body), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } })
      }
    }
    return new Response(JSON.stringify({ error: `unmocked ${url.href}` }), { status: 599 })
  })
  return { calls, restore: () => spy.mockRestore() }
}

export const path = (p: string | RegExp) => (url: URL) => (typeof p === 'string' ? url.pathname === p : p.test(url.pathname))
