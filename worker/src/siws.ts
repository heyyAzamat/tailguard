// Sign-In With Solana: message parsing + ed25519 verification (pure, no I/O).

import { ed25519 } from '@noble/curves/ed25519.js'
import { base58Decode, base64Decode } from './util'

export type SiwsFields = {
  domain: string | null
  address: string | null
  statement: string | null
  uri: string | null
  version: string | null
  chainId: string | null
  nonce: string | null
  issuedAt: string | null
  expirationTime: string | null
  notBefore: string | null
  requestId: string | null
}

const HEADER_RE = /^\s*(?:https?:\/\/)?(\S+?) wants you to sign in with your Solana account:\s*$/
const FIELD_RE = /^\s*(URI|Version|Chain ID|Nonce|Issued At|Expiration Time|Not Before|Request ID):\s*(.+?)\s*$/

/**
 * Parses an EIP-4361-style SIWS message. Lenient: tolerates wallet-added prefixes, CRLF,
 * missing optional fields and reordered fields.
 */
export function parseSiwsMessage(text: string): SiwsFields {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const out: SiwsFields = {
    domain: null,
    address: null,
    statement: null,
    uri: null,
    version: null,
    chainId: null,
    nonce: null,
    issuedAt: null,
    expirationTime: null,
    notBefore: null,
    requestId: null,
  }
  const headerIdx = lines.findIndex((l) => HEADER_RE.test(l))
  let fieldsStart = 0
  if (headerIdx >= 0) {
    out.domain = HEADER_RE.exec(lines[headerIdx]!)![1]!
    const addrLine = lines.slice(headerIdx + 1).find((l) => l.trim().length > 0)
    out.address = addrLine?.trim() ?? null
    // statement = non-field lines between address and first field
    const afterAddr = lines.findIndex((l, i) => i > headerIdx && l.trim() === out.address)
    const stmt: string[] = []
    for (let i = afterAddr + 1; i < lines.length; i++) {
      const l = lines[i]!
      if (FIELD_RE.test(l)) break
      if (l.trim()) stmt.push(l.trim())
    }
    out.statement = stmt.length ? stmt.join('\n') : null
    fieldsStart = afterAddr + 1
  }
  for (const l of lines.slice(fieldsStart)) {
    const m = FIELD_RE.exec(l)
    if (!m) continue
    const v = m[2]!
    switch (m[1]) {
      case 'URI': out.uri ??= v; break
      case 'Version': out.version ??= v; break
      case 'Chain ID': out.chainId ??= v; break
      case 'Nonce': out.nonce ??= v; break
      case 'Issued At': out.issuedAt ??= v; break
      case 'Expiration Time': out.expirationTime ??= v; break
      case 'Not Before': out.notBefore ??= v; break
      case 'Request ID': out.requestId ??= v; break
    }
  }
  return out
}

/** Decodes a signature given as base64 / base64url / base58 / hex. Returns null unless 64 bytes. */
export function decodeSignature(sig: string): Uint8Array | null {
  const attempts: (() => Uint8Array)[] = [
    () => base64Decode(sig),
    () => base58Decode(sig),
    () => Uint8Array.from(sig.match(/../g)?.map((h) => parseInt(h, 16)) ?? []),
  ]
  for (const a of attempts) {
    try {
      const b = a()
      if (b.length === 64) return b
    } catch {
      // try next encoding
    }
  }
  return null
}

export async function verifyEd25519(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): Promise<boolean> {
  if (publicKey.length !== 32 || signature.length !== 64) return false
  try {
    const key = await crypto.subtle.importKey('raw', publicKey, { name: 'Ed25519' }, false, ['verify'])
    return await crypto.subtle.verify({ name: 'Ed25519' }, key, signature, message)
  } catch {
    // runtime without WebCrypto Ed25519 → constant-time JS implementation
    try {
      return ed25519.verify(signature, message, publicKey)
    } catch {
      return false
    }
  }
}

function hostOf(v: string): string {
  try {
    return new URL(v.includes('://') ? v : `https://${v}`).host.toLowerCase()
  } catch {
    return v.toLowerCase()
  }
}

export type SiwsCheck =
  | { ok: true; fields: SiwsFields }
  | { ok: false; reason: string }

/** Validates message semantics (everything except nonce storage and the signature). */
export function checkSiwsFields(f: SiwsFields, expect: { domain: string; address: string; now: number }): SiwsCheck {
  if (!f.nonce) return { ok: false, reason: 'Message has no nonce' }
  if (!f.address || f.address !== expect.address) return { ok: false, reason: 'Message address does not match' }
  const want = hostOf(expect.domain)
  const domainOk = (f.domain && hostOf(f.domain) === want) || (!f.domain && f.uri && hostOf(f.uri) === want)
  if (!domainOk) return { ok: false, reason: 'Message domain does not match' }
  if (f.chainId && !/mainnet/i.test(f.chainId)) return { ok: false, reason: 'Wrong chain' }
  const skew = 5 * 60_000
  if (f.expirationTime) {
    const t = Date.parse(f.expirationTime)
    if (Number.isFinite(t) && t < expect.now) return { ok: false, reason: 'Sign-in message expired' }
  }
  if (f.issuedAt) {
    const t = Date.parse(f.issuedAt)
    if (Number.isFinite(t) && t > expect.now + skew) return { ok: false, reason: 'Sign-in message issued in the future' }
  }
  if (f.notBefore) {
    const t = Date.parse(f.notBefore)
    if (Number.isFinite(t) && t > expect.now + skew) return { ok: false, reason: 'Sign-in message not yet valid' }
  }
  return { ok: true, fields: f }
}

export const SIWS_STATEMENT =
  'Sign in to TailGuard to manage your guards and alerts. This request will not trigger a blockchain transaction or cost any fees.'
