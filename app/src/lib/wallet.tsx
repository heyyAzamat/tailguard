// One wallet API for the whole app, two transports:
//  • Seeker Connect — when the device has a Solana Mobile *certified* wallet (Seeker): branded, direct connect.
//  • Mobile Wallet Adapter (wallet-ui) — any other Android wallet (Phantom, Solflare, Fake Wallet for judges).
// Screens never touch either SDK directly.
import type { NonceResponse, VerifyRequest } from '@shared/api'
import { SeekerConnect, SeekerConnectError } from '@solana-mobile/seeker-connect-react-native'
import { getBase58Decoder, getBase64Encoder, getTransactionDecoder, type Transaction } from '@solana/kit'
import { fromUint8Array, useMobileWallet } from '@wallet-ui/react-native-kit'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'

import { APP_IDENTITY, CHAIN, RPC_PROXY_URL } from './config'

export type WalletTransport = 'seeker' | 'mwa'

type TailWallet = {
  transport: WalletTransport
  /** true when a Solana Mobile certified wallet is on the device */
  isSeeker: boolean
  address: string | null
  connect: () => Promise<string>
  /** SIWS with the server-issued nonce. Returns the payload for POST /auth/verify. */
  signIn: (n: NonceResponse) => Promise<VerifyRequest>
  /** Signs & submits server-built transactions (base64). One wallet prompt for all. Returns base58 signatures. */
  signAndSend: (txsBase64: string[]) => Promise<string[]>
  disconnect: () => Promise<void>
}

const Ctx = createContext<TailWallet | null>(null)

const b58 = getBase58Decoder()
const b64 = getBase64Encoder()
const txDecoder = getTransactionDecoder()

/**
 * wallet-ui's convertSignInResult runs MWA's base64 *strings* through TextEncoder, so we get the UTF-8 bytes of the
 * base64 text instead of the raw bytes. Undo that: if the bytes decode to base64 text, pass that text through.
 */
/** Raw bytes of an MWA field that wallet-ui may have handed us as UTF-8 bytes of base64 text. */
function mwaRawBytes(v: Uint8Array | ArrayLike<number>, rawLen?: number): Uint8Array {
  const bytes = new Uint8Array(v as ArrayLike<number>)
  if (rawLen && bytes.length === rawLen) return bytes
  const text = new TextDecoder().decode(bytes).trim()
  if (text.length > 0 && /^[A-Za-z0-9+/=_-]+$/.test(text)) {
    try {
      return new Uint8Array(b64.encode(text.replace(/-/g, '+').replace(/_/g, '/')))
    } catch {
      // not base64 after all
    }
  }
  return bytes
}

/**
 * SIWS signature → exactly 64 bytes. Some wallets (incl. Fake Wallet) return signMessages-style output,
 * i.e. signedMessage || signature, in the signature field; take the trailing 64 bytes in that case.
 */
function siwsSignature(sigField: Uint8Array | ArrayLike<number>, _message: Uint8Array): Uint8Array {
  const sig = mwaRawBytes(sigField, 64)
  if (sig.length === 64) return sig
  if (sig.length > 64) return sig.slice(sig.length - 64)
  return sig
}

function siwsInput(n: NonceResponse, address?: string) {
  return {
    domain: n.domain,
    address,
    statement: n.statement,
    uri: n.uri,
    version: '1',
    chainId: n.chainId,
    nonce: n.nonce,
    issuedAt: n.issuedAt,
    expirationTime: n.expirationTime,
  }
}

async function currentSlot(): Promise<bigint> {
  try {
    const res = await fetch(RPC_PROXY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getSlot', params: [{ commitment: 'confirmed' }] }),
    })
    const json = (await res.json()) as { result?: number }
    return BigInt(json.result ?? 0)
  } catch {
    return 0n
  }
}

export function TailWalletProvider({ children }: { children: ReactNode }) {
  const mwa = useMobileWallet()
  const [isSeeker, setIsSeeker] = useState(false)
  const [seekerAddress, setSeekerAddress] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        await SeekerConnect.configure({ identity: APP_IDENTITY, chain: CHAIN })
        const availability = await SeekerConnect.walletAvailability()
        if (!alive || availability !== 'certified') return
        setIsSeeker(true)
        const restored = await SeekerConnect.restore()
        if (alive && restored?.accounts[0]) setSeekerAddress(restored.accounts[0].address)
      } catch {
        // Not a Seeker or SDK unavailable → MWA path.
      }
    })()
    return () => {
      alive = false
    }
  }, [])

  const transport: WalletTransport = isSeeker ? 'seeker' : 'mwa'
  const address = isSeeker ? seekerAddress : (mwa.account?.address.toString() ?? null)

  const connect = useCallback(async () => {
    if (isSeeker) {
      const auth = await SeekerConnect.connect()
      const a = auth.accounts[0]?.address
      if (!a) throw new Error('Wallet returned no account')
      setSeekerAddress(a)
      return a
    }
    const account = await mwa.connect()
    return account.address.toString()
  }, [isSeeker, mwa])

  const signIn = useCallback(
    async (n: NonceResponse): Promise<VerifyRequest> => {
      if (isSeeker) {
        const r = await SeekerConnect.signIn(siwsInput(n, seekerAddress ?? undefined))
        setSeekerAddress(r.address)
        return { address: r.address, signedMessage: fromUint8Array(r.signedMessage), signature: fromUint8Array(r.signature) }
      }
      const r = await mwa.signIn(siwsInput(n, mwa.account?.address.toString()))
      const msg = mwaRawBytes(r.signedMessage)
      return {
        address: r.account.address.toString(),
        signedMessage: fromUint8Array(msg),
        signature: fromUint8Array(siwsSignature(r.signature, msg)),
      }
    },
    [isSeeker, mwa, seekerAddress],
  )

  const signAndSend = useCallback(
    async (txsBase64: string[]) => {
      const bytes = txsBase64.map((t) => new Uint8Array(b64.encode(t)))
      if (isSeeker) {
        const sigs = await SeekerConnect.signAndSendTransactions(bytes, { commitment: 'confirmed' })
        return sigs.map((s) => b58.decode(s))
      }
      const txs = bytes.map((b) => txDecoder.decode(b)) as Transaction[]
      const sigs = await mwa.signAndSendTransactions(txs, await currentSlot())
      return sigs.map((s) => b58.decode(s))
    },
    [isSeeker, mwa],
  )

  const disconnect = useCallback(async () => {
    if (isSeeker) {
      await SeekerConnect.disconnect()
      setSeekerAddress(null)
    } else {
      await mwa.disconnect()
    }
  }, [isSeeker, mwa])

  const value = useMemo<TailWallet>(
    () => ({ transport, isSeeker, address, connect, signIn, signAndSend, disconnect }),
    [transport, isSeeker, address, connect, signIn, signAndSend, disconnect],
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useTailWallet() {
  const v = useContext(Ctx)
  if (!v) throw new Error('useTailWallet outside TailWalletProvider')
  return v
}

/** Human message for wallet errors from either SDK. `null` = user cancelled (show nothing scary). */
export function walletErrorMessage(e: unknown): string | null {
  if (e instanceof SeekerConnectError) {
    if (e.code === 'cancelled' || e.code === 'authorization-declined' || e.code === 'request-declined') return null
    if (e.code === 'no-wallet-found') return 'No Solana wallet found on this phone.'
    if (e.code === 'session-closed') return 'Wallet session closed. Check activity before retrying.'
    return e.message
  }
  const msg = e instanceof Error ? e.message : String(e)
  if (/cancel|declin|reject/i.test(msg)) return null
  if (/no.*wallet|ERROR_WALLET_NOT_FOUND/i.test(msg)) return 'No Solana wallet found. Install Phantom, Solflare or Fake Wallet.'
  return msg
}
