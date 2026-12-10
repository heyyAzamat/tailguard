import type { NonceResponse, VerifyRequest, VerifyResponse } from '../../shared/api'
import { buildMe, createSession, ensureUser } from './db'
import type { Env } from './env'
import { badRequest, unauthorized } from './errors'
import { checkSiwsFields, decodeSignature, parseSiwsMessage, SIWS_STATEMENT, verifyEd25519 } from './siws'
import { base58Decode, base58Encode, base64Decode, isAddress, randomBytes } from './util'

export const NONCE_TTL_MS = 10 * 60_000

/**
 * Address is optional: wallets authorize + sign SIWS in ONE session (MWA sign_in_payload), so the app may not know
 * the address yet. An unbound nonce ('') is still single-use, and the ed25519 signature binds the sign-in to the wallet.
 */
export async function issueNonce(env: Env, address: unknown, now = Date.now()): Promise<NonceResponse> {
  if (address != null && address !== '' && !isAddress(address)) throw badRequest('Invalid wallet address')
  address = address || ''
  const nonce = base58Encode(randomBytes(16))
  const expiresAt = now + NONCE_TTL_MS
  await env.DB.prepare('INSERT INTO nonces (nonce, address, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(nonce, address, now, expiresAt)
    .run()
  return {
    nonce,
    domain: env.APP_DOMAIN,
    statement: SIWS_STATEMENT,
    uri: `https://${env.APP_DOMAIN}`,
    issuedAt: new Date(now).toISOString(),
    expirationTime: new Date(expiresAt).toISOString(),
    chainId: 'solana:mainnet',
  }
}

export async function verifySignIn(env: Env, body: Partial<VerifyRequest>, now = Date.now()): Promise<VerifyResponse> {
  const { address, signedMessage, signature } = body
  if (!isAddress(address)) throw badRequest('Invalid wallet address')
  if (typeof signedMessage !== 'string' || typeof signature !== 'string' || signedMessage.length > 8192)
    throw badRequest('signedMessage and signature are required')

  let messageBytes: Uint8Array
  try {
    messageBytes = base64Decode(signedMessage)
  } catch {
    throw badRequest('signedMessage must be base64')
  }
  let sig = decodeSignature(signature)
  if (!sig) {
    // Some MWA wallets (e.g. Fake Wallet) return signMessages-style output: message || signature.
    try {
      const raw = base64Decode(signature)
      if (raw.length === messageBytes.length + 64 && messageBytes.every((b, i) => raw[i] === b)) sig = raw.slice(-64)
    } catch {
      // fall through to the error below
    }
  }
  if (!sig) throw badRequest('signature must be a 64-byte ed25519 signature')

  const valid = await verifyEd25519(base58Decode(address), messageBytes, sig)
  if (!valid) throw unauthorized('Signature verification failed')

  const text = new TextDecoder().decode(messageBytes)
  const check = checkSiwsFields(parseSiwsMessage(text), { domain: env.APP_DOMAIN, address, now })
  if (!check.ok) throw unauthorized(check.reason)

  // single-use nonce bound to this address; atomic consume
  const res = await env.DB.prepare("UPDATE nonces SET used = 1 WHERE nonce = ? AND (address = ? OR address = '') AND used = 0 AND expires_at > ?")
    .bind(check.fields.nonce, address, now)
    .run()
  if (!res.meta.changes) throw unauthorized('Sign-in nonce is invalid, used or expired. Please try again.')

  await ensureUser(env.DB, address, now)
  const session = await createSession(env.DB, address, now)
  return { token: session.token, expiresAt: session.expiresAt, user: await buildMe(env.DB, address, now) }
}
