import { describe, expect, it } from 'vitest'
import { MINTS } from '../../shared/api'
import { verifyPaymentTx } from '../src/solana'

const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const TREASURY = 'US517G5965aydkZ46HS38QLi7UQiSojurfbQfKCELFx'
const MEMO = `tailguard:pro:${WALLET}`

function tx(over: { err?: unknown; signer?: string; memo?: string | null; received?: bigint; mint?: string; owner?: string } = {}) {
  const mint = over.mint ?? MINTS.USDC
  const owner = over.owner ?? TREASURY
  const received = over.received ?? 3_000_000n
  return {
    slot: 1,
    blockTime: 1796760000,
    meta: {
      err: over.err ?? null,
      preTokenBalances: [
        { accountIndex: 2, mint, owner, uiTokenAmount: { amount: '1000000', decimals: 6 } },
        { accountIndex: 1, mint, owner: WALLET, uiTokenAmount: { amount: '9000000', decimals: 6 } },
      ],
      postTokenBalances: [
        { accountIndex: 2, mint, owner, uiTokenAmount: { amount: String(1_000_000n + received), decimals: 6 } },
        { accountIndex: 1, mint, owner: WALLET, uiTokenAmount: { amount: String(9_000_000n - received), decimals: 6 } },
      ],
      innerInstructions: [],
      logMessages: [],
    },
    transaction: {
      signatures: ['sig'],
      message: {
        accountKeys: [
          { pubkey: over.signer ?? WALLET, signer: true, writable: true },
          { pubkey: 'src', signer: false, writable: true },
          { pubkey: 'dst', signer: false, writable: true },
        ],
        instructions: [
          { program: 'spl-token', programId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', parsed: { type: 'transferChecked', info: {} } },
          ...(over.memo === null ? [] : [{ program: 'spl-memo', programId: 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr', parsed: over.memo ?? MEMO }]),
        ],
      },
    },
  }
}

const params = { wallet: WALLET, treasury: TREASURY, mint: MINTS.USDC, minRaw: 2_940_000n, memo: MEMO }

describe('Pro payment verification', () => {
  it('accepts a valid USDC payment', () => {
    expect(verifyPaymentTx(tx(), params)).toEqual({ ok: true, received: 3_000_000n })
  })
  it('accepts within the 2% tolerance, rejects below', () => {
    expect(verifyPaymentTx(tx({ received: 2_950_000n }), params).ok).toBe(true)
    expect(verifyPaymentTx(tx({ received: 2_900_000n }), params)).toMatchObject({ ok: false, reason: 'Payment amount is too low' })
  })
  it('rejects failed, unsigned, memo-less, wrong mint, wrong recipient, missing tx', () => {
    expect(verifyPaymentTx(tx({ err: { InstructionError: [0, 'x'] } }), params).ok).toBe(false)
    expect(verifyPaymentTx(tx({ signer: TREASURY }), params)).toMatchObject({ reason: 'Transaction is not signed by your wallet' })
    expect(verifyPaymentTx(tx({ memo: null }), params)).toMatchObject({ reason: 'Payment memo missing' })
    expect(verifyPaymentTx(tx({ memo: 'tailguard:pro:someoneElse' }), params)).toMatchObject({ reason: 'Payment memo missing' })
    expect(verifyPaymentTx(tx({ mint: MINTS.SKR }), params).ok).toBe(false)
    expect(verifyPaymentTx(tx({ owner: WALLET }), params).ok).toBe(false)
    expect(verifyPaymentTx(null, params).ok).toBe(false)
  })
  it('finds the memo in log messages too', () => {
    const t = tx({ memo: null })
    t.meta.logMessages = [`Program log: Memo (len 58): "${MEMO}"`] as never
    expect(verifyPaymentTx(t, params).ok).toBe(true)
  })
})
