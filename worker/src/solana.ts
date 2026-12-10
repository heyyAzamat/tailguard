// Solana RPC helpers: raw JSON-RPC, balances, decimals, payment verification, SGT, .skr.

import { getPrimarySkrDomain } from '@solana-mobile/skr-domain'
import { getSeekerGenesisTokens } from '@solana-mobile/skr-genesis-token'
import { address as toAddress, createSolanaRpc } from '@solana/kit'
import { MINTS } from '../../shared/api'
import type { Env } from './env'
import { UpstreamError } from './errors'
import { isRecord, num, str, withTimeout } from './util'

export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
export const MEMO_PROGRAMS = ['MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr', 'Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo']

export type RpcFetch = (method: string, params: unknown[]) => Promise<unknown>

export function rpcClient(env: Pick<Env, 'RPC_URL'>, fetchFn: typeof fetch = (i, init) => fetch(i, init)): RpcFetch {
  return async (method, params) => {
    if (!env.RPC_URL) throw new UpstreamError('rpc', 0, 'RPC_URL not configured')
    let res: Response
    try {
      res = await fetchFn(env.RPC_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(10_000),
      })
    } catch (e) {
      throw new UpstreamError('rpc', 0, e instanceof Error ? e.message : 'network')
    }
    if (!res.ok) throw new UpstreamError('rpc', res.status, method)
    const body = (await res.json()) as { result?: unknown; error?: { message?: string } }
    if (body.error) throw new UpstreamError('rpc', 200, `${method}: ${body.error.message ?? 'error'}`)
    return body.result
  }
}

// ───────── balances & mints ─────────

/** Total raw balance of `mint` held by `owner` across Token and Token-2022 accounts. */
export async function tokenBalanceRaw(rpc: RpcFetch, owner: string, mint: string): Promise<{ raw: bigint; decimals: number | null }> {
  if (mint === MINTS.SOL) {
    const r = await rpc('getBalance', [owner, { commitment: 'confirmed' }])
    const lamports = isRecord(r) ? BigInt(String(r.value ?? 0)) : 0n
    return { raw: lamports, decimals: 9 }
  }
  const results = await Promise.all(
    [TOKEN_PROGRAM, TOKEN_2022_PROGRAM].map((programId) =>
      rpc('getTokenAccountsByOwner', [owner, { programId }, { encoding: 'jsonParsed', commitment: 'confirmed' }]).catch(() => null),
    ),
  )
  let raw = 0n
  let decimals: number | null = null
  for (const r of results) {
    const list = isRecord(r) && Array.isArray(r.value) ? r.value : []
    for (const acc of list) {
      const info = parsedInfo(acc)
      if (!info || info.mint !== mint) continue
      const ta = isRecord(info.tokenAmount) ? info.tokenAmount : {}
      raw += BigInt(String(ta.amount ?? '0'))
      decimals = num(ta.decimals) ?? decimals
    }
  }
  return { raw, decimals }
}

function parsedInfo(acc: unknown): Record<string, unknown> | null {
  if (!isRecord(acc) || !isRecord(acc.account)) return null
  const data = acc.account.data
  if (!isRecord(data) || !isRecord(data.parsed) || !isRecord(data.parsed.info)) return null
  return data.parsed.info
}

/** Decimals and owning token program of a mint. */
export async function mintInfo(rpc: RpcFetch, mint: string): Promise<{ decimals: number; program: string }> {
  const r = await rpc('getAccountInfo', [mint, { encoding: 'jsonParsed', commitment: 'confirmed' }])
  const v = isRecord(r) ? r.value : null
  if (!isRecord(v)) throw new UpstreamError('rpc', 404, 'mint not found')
  const program = str(v.owner) ?? TOKEN_PROGRAM
  const data = v.data
  const decimals = isRecord(data) && isRecord(data.parsed) && isRecord(data.parsed.info) ? num(data.parsed.info.decimals) : null
  if (decimals === null) throw new UpstreamError('rpc', 200, 'mint has no decimals')
  return { decimals, program }
}

/** KV-cached mint info (rarely changes; 1 write per mint per 30 days). */
export async function cachedMintInfo(env: Env, rpc: RpcFetch, mint: string): Promise<{ decimals: number; program: string }> {
  const key = `mint:${mint}`
  const hit = await env.CACHE.get<{ decimals: number; program: string }>(key, 'json').catch(() => null)
  if (hit) return hit
  const info = await mintInfo(rpc, mint)
  await env.CACHE.put(key, JSON.stringify(info), { expirationTtl: 30 * 86_400 }).catch(() => {})
  return info
}

// ───────── payment verification ─────────

export type PaymentCheck = { ok: true; received: bigint } | { ok: false; reason: string }

/**
 * Verifies a jsonParsed transaction pays `treasury` at least `minRaw` of `mint`, is signed by
 * `wallet`, succeeded and carries `memo`. Pure (operates on the getTransaction result).
 */
export function verifyPaymentTx(tx: unknown, p: { wallet: string; treasury: string; mint: string; minRaw: bigint; memo: string }): PaymentCheck {
  if (!isRecord(tx)) return { ok: false, reason: 'Transaction not found (yet). Retry in a few seconds.' }
  const meta = isRecord(tx.meta) ? tx.meta : null
  if (!meta) return { ok: false, reason: 'Transaction has no metadata' }
  if (meta.err !== null && meta.err !== undefined) return { ok: false, reason: 'Transaction failed on-chain' }

  const message = isRecord(tx.transaction) && isRecord(tx.transaction.message) ? tx.transaction.message : null
  const keys = message && Array.isArray(message.accountKeys) ? message.accountKeys : []
  const signers = keys
    .map((k) => (isRecord(k) ? (k.signer ? str(k.pubkey) : null) : null))
    .filter((k): k is string => !!k)
  // legacy (non-parsed) shape: first numRequiredSignatures keys are signers
  if (!signers.length && message && isRecord(message.header)) {
    const n = num(message.header.numRequiredSignatures) ?? 0
    keys.slice(0, n).forEach((k) => typeof k === 'string' && signers.push(k))
  }
  if (!signers.includes(p.wallet)) return { ok: false, reason: 'Transaction is not signed by your wallet' }

  if (!hasMemo(tx, meta, p.memo)) return { ok: false, reason: 'Payment memo missing' }

  const sum = (list: unknown) => {
    let total = 0n
    for (const b of Array.isArray(list) ? list : []) {
      if (!isRecord(b) || b.mint !== p.mint || b.owner !== p.treasury) continue
      const ui = isRecord(b.uiTokenAmount) ? b.uiTokenAmount : {}
      total += BigInt(String(ui.amount ?? '0'))
    }
    return total
  }
  const received = sum(meta.postTokenBalances) - sum(meta.preTokenBalances)
  if (received < p.minRaw) return { ok: false, reason: 'Payment amount is too low' }
  return { ok: true, received }
}

function hasMemo(tx: Record<string, unknown>, meta: Record<string, unknown>, memo: string): boolean {
  const ixs: unknown[] = []
  const message = isRecord(tx.transaction) && isRecord(tx.transaction.message) ? tx.transaction.message : {}
  if (Array.isArray(message.instructions)) ixs.push(...message.instructions)
  if (Array.isArray(meta.innerInstructions))
    for (const inner of meta.innerInstructions) if (isRecord(inner) && Array.isArray(inner.instructions)) ixs.push(...inner.instructions)
  for (const ix of ixs) {
    if (!isRecord(ix)) continue
    const isMemo = ix.program === 'spl-memo' || MEMO_PROGRAMS.includes(String(ix.programId))
    if (isMemo && typeof ix.parsed === 'string' && ix.parsed.trim() === memo) return true
  }
  const logs = Array.isArray(meta.logMessages) ? meta.logMessages : []
  return logs.some((l) => typeof l === 'string' && l.includes('Memo') && l.includes(`"${memo}"`))
}

export async function getParsedTransaction(rpc: RpcFetch, signature: string): Promise<unknown> {
  return rpc('getTransaction', [signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'confirmed' }])
}

// ───────── SGT & .skr (official Solana Mobile packages via @solana/kit) ─────────

export async function findSgtMints(env: Env, wallet: string): Promise<string[]> {
  if (!env.RPC_URL) throw new UpstreamError('rpc', 0, 'RPC_URL not configured')
  const rpc = createSolanaRpc(env.RPC_URL)
  const tokens = await withTimeout(getSeekerGenesisTokens(rpc, toAddress(wallet)), 12_000, 'SGT lookup')
  return tokens.map((t) => t.mint as string)
}

export async function primarySkrName(env: Env, wallet: string): Promise<string | null> {
  if (!env.RPC_URL) return null
  try {
    const rpc = createSolanaRpc(env.RPC_URL)
    return await withTimeout(getPrimarySkrDomain(rpc, toAddress(wallet)), 4_000, '.skr lookup')
  } catch {
    return null
  }
}

/** .skr name with a 1-day D1 cache (best effort, never throws). */
export async function cachedSkrName(env: Env, wallet: string, now = Date.now()): Promise<string | null> {
  try {
    const row = await env.DB.prepare('SELECT skr_name, at FROM name_cache WHERE wallet = ?').bind(wallet).first<{ skr_name: string | null; at: number }>()
    if (row && now - row.at < 86_400_000) return row.skr_name
    if (!env.RPC_URL) return row?.skr_name ?? null
    const name = await primarySkrName(env, wallet)
    await env.DB.prepare(
      'INSERT INTO name_cache (wallet, skr_name, at) VALUES (?, ?, ?) ON CONFLICT(wallet) DO UPDATE SET skr_name = excluded.skr_name, at = excluded.at',
    )
      .bind(wallet, name, now)
      .run()
    return name
  } catch {
    return null
  }
}
