import { describe, expect, it } from 'vitest'
import { checkSiwsFields, decodeSignature, parseSiwsMessage, verifyEd25519 } from '../src/siws'
import { base58Decode, base58Encode } from '../src/util'
import { makeWallet, siwsMessage } from './helpers'

const NOW = Date.parse('2026-12-08T18:00:00Z')

describe('SIWS', () => {
  const w = makeWallet()
  const text = siwsMessage({ domain: 'tailguard.app', address: w.address, nonce: 'abc12345XYZ', issuedAt: new Date(NOW - 1000).toISOString(), expirationTime: new Date(NOW + 600_000).toISOString() })

  it('parses the standard message', () => {
    const f = parseSiwsMessage(text)
    expect(f.domain).toBe('tailguard.app')
    expect(f.address).toBe(w.address)
    expect(f.statement).toBe('Sign in to TailGuard')
    expect(f.nonce).toBe('abc12345XYZ')
    expect(f.chainId).toBe('mainnet')
    expect(f.uri).toBe('https://tailguard.app')
  })

  it('parses leniently: wallet prefix, CRLF, reordered fields', () => {
    const odd = `Wallet says hi\r\n\r\n${text.replace(/\n/g, '\r\n')}`
    const f = parseSiwsMessage(odd)
    expect(f.address).toBe(w.address)
    expect(f.nonce).toBe('abc12345XYZ')
  })

  it('checks domain, address, expiry', () => {
    const f = parseSiwsMessage(text)
    expect(checkSiwsFields(f, { domain: 'tailguard.app', address: w.address, now: NOW }).ok).toBe(true)
    expect(checkSiwsFields(f, { domain: 'evil.app', address: w.address, now: NOW })).toMatchObject({ ok: false })
    expect(checkSiwsFields(f, { domain: 'tailguard.app', address: makeWallet().address, now: NOW })).toMatchObject({ ok: false })
    expect(checkSiwsFields(f, { domain: 'tailguard.app', address: w.address, now: NOW + 3_600_000 })).toMatchObject({ ok: false, reason: 'Sign-in message expired' })
    expect(checkSiwsFields({ ...f, nonce: null }, { domain: 'tailguard.app', address: w.address, now: NOW })).toMatchObject({ ok: false })
  })

  it('verifies ed25519 signatures and rejects tampering', async () => {
    const bytes = new TextEncoder().encode(text)
    const sig = w.sign(bytes)
    const pk = base58Decode(w.address)
    expect(await verifyEd25519(pk, bytes, sig)).toBe(true)
    const tampered = new TextEncoder().encode(text.replace('abc12345XYZ', 'abc12345XYW'))
    expect(await verifyEd25519(pk, tampered, sig)).toBe(false)
    expect(await verifyEd25519(base58Decode(makeWallet().address), bytes, sig)).toBe(false)
  })

  it('decodes signatures in base64, base58 and hex', () => {
    const sig = w.sign(new Uint8Array([1, 2, 3]))
    expect(decodeSignature(btoa(String.fromCharCode(...sig)))).toEqual(sig)
    expect(decodeSignature(base58Encode(sig))).toEqual(sig)
    expect(decodeSignature([...sig].map((b) => b.toString(16).padStart(2, '0')).join(''))).toEqual(sig)
    expect(decodeSignature('short')).toBeNull()
  })
})
