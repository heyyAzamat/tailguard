// Tiers: Pro (paid in SKR/USDC, priced by CoinGecko) and Genesis (Seeker Genesis Token).

import { getSetComputeUnitLimitInstruction, getSetComputeUnitPriceInstruction } from '@solana-program/compute-budget'
import { getAddMemoInstruction } from '@solana-program/memo'
import {
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
  getTransferCheckedInstruction,
} from '@solana-program/token-2022'
import {
  address,
  appendTransactionMessageInstructions,
  blockhash as toBlockhash,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
} from '@solana/kit'
import { MINTS, type ProQuoteResponse, type ProTxResponse, type SgtResponse, type Source } from '../../shared/api'
import type { CoinGecko } from './cg'
import { findCoinId, getTokenInfo, getTokenPrices, simplePriceUsd } from './cgapi'
import { buildMe, ensureUser } from './db'
import type { Env } from './env'
import { badRequest, conflict, upstream } from './errors'
import {
  cachedMintInfo,
  cachedSkrName,
  findSgtMints,
  getParsedTransaction,
  type RpcFetch,
  TOKEN_PROGRAM,
  verifyPaymentTx,
} from './solana'
import { isAddress, isRecord, num, settle, toRaw, toUi } from './util'

export const PRO_USD = 3
export const PRO_DAYS = 30
const DAY = 86_400_000
const MIN_RECEIVED_RATIO = 0.98

type Option = ProQuoteResponse['options'][number]

export const proMemo = (wallet: string) => `tailguard:pro:${wallet}`

async function skrPriceUsd(cg: CoinGecko): Promise<number | null> {
  const prices = await settle(getTokenPrices(cg, [MINTS.SKR, MINTS.USDC]))
  const onchain = prices?.get(MINTS.SKR)?.priceUsd ?? null
  if (onchain && onchain > 0) return onchain
  const id = await settle(findCoinId(cg, 'SKR'))
  if (!id) return null
  const p = await settle(simplePriceUsd(cg, [id]))
  return p?.get(id) ?? null
}

async function usdcPriceUsd(cg: CoinGecko): Promise<number> {
  const p = (await settle(getTokenPrices(cg, [MINTS.SKR, MINTS.USDC])))?.get(MINTS.USDC)?.priceUsd
  // a stablecoin: only trust the feed when it is sane
  return p && p > 0.9 && p < 1.1 ? p : 1
}

async function decimalsOf(env: Env, cg: CoinGecko, rpc: RpcFetch, mint: string): Promise<{ decimals: number; program: string }> {
  if (mint === MINTS.USDC) return { decimals: 6, program: TOKEN_PROGRAM }
  const fromRpc = await settle(cachedMintInfo(env, rpc, mint))
  if (fromRpc) return fromRpc
  const info = await settle(getTokenInfo(cg, mint))
  if (info?.decimals !== null && info?.decimals !== undefined) return { decimals: info.decimals, program: TOKEN_PROGRAM }
  throw upstream('Could not read token decimals')
}

export async function proOptions(env: Env, cg: CoinGecko, rpc: RpcFetch): Promise<Option[]> {
  const [skrPrice, usdcPrice] = await Promise.all([skrPriceUsd(cg), usdcPriceUsd(cg)])
  const opts: Option[] = []
  const make = async (mint: string, symbol: Option['symbol'], price: number) => {
    const { decimals } = await decimalsOf(env, cg, rpc, mint)
    const raw = toRaw(PRO_USD / price, decimals, true)
    opts.push({ mint, symbol, decimals, amountRaw: raw.toString(), uiAmount: toUi(raw, decimals), priceUsd: price })
  }
  if (skrPrice) await settle(make(MINTS.SKR, 'SKR', skrPrice))
  await make(MINTS.USDC, 'USDC', usdcPrice)
  return opts.sort((a) => (a.symbol === 'SKR' ? -1 : 1))
}

export async function proQuote(env: Env, cg: CoinGecko, rpc: RpcFetch, wallet: string | null, now = Date.now()): Promise<ProQuoteResponse> {
  const options = await proOptions(env, cg, rpc)
  if (wallet) await rememberQuotes(env, wallet, options, now)
  const sources: Source[] = ['coingecko', 'geckoterminal', 'solana']
  return {
    usd: PRO_USD,
    options,
    treasury: env.TREASURY_WALLET,
    memo: wallet ? proMemo(wallet) : 'tailguard:pro:<wallet>',
    sources,
  }
}

async function rememberQuotes(env: Env, wallet: string, options: Option[], now: number) {
  await env.DB.batch(
    options.map((o) =>
      env.DB.prepare('INSERT INTO pro_quotes (wallet, mint, amount_raw, created_at) VALUES (?, ?, ?, ?)').bind(wallet, o.mint, o.amountRaw, now),
    ),
  )
}

/** Builds the unsigned payment transaction (fee payer = wallet). */
export async function buildProTx(env: Env, cg: CoinGecko, rpc: RpcFetch, wallet: string, mint: unknown, now = Date.now()): Promise<ProTxResponse> {
  if (mint !== MINTS.SKR && mint !== MINTS.USDC) throw badRequest('Pay with SKR or USDC')
  if (!isAddress(env.TREASURY_WALLET)) throw upstream('Treasury is not configured')
  const options = await proOptions(env, cg, rpc)
  const opt = options.find((o) => o.mint === mint)
  if (!opt) throw upstream('SKR price is unavailable right now, try USDC')
  await rememberQuotes(env, wallet, [opt], now)

  const { program } = await decimalsOf(env, cg, rpc, opt.mint)
  const latest = await rpc('getLatestBlockhash', [{ commitment: 'confirmed' }])
  const lv = isRecord(latest) && isRecord(latest.value) ? latest.value : null
  const bh = lv && typeof lv.blockhash === 'string' ? lv.blockhash : null
  const lastValidBlockHeight = lv ? num(lv.lastValidBlockHeight) : null
  if (!bh || lastValidBlockHeight === null) throw upstream('Could not fetch a recent blockhash')

  const payer = createNoopSigner(address(wallet))
  const mintAddr = address(opt.mint)
  const tokenProgram = address(program)
  const treasury = address(env.TREASURY_WALLET)
  const [sourceAta] = await findAssociatedTokenPda({ owner: payer.address, mint: mintAddr, tokenProgram })
  const [destAta] = await findAssociatedTokenPda({ owner: treasury, mint: mintAddr, tokenProgram })

  const instructions = [
    getSetComputeUnitLimitInstruction({ units: 60_000 }),
    getSetComputeUnitPriceInstruction({ microLamports: 50_000n }),
    getCreateAssociatedTokenIdempotentInstruction({ payer, ata: destAta, owner: treasury, mint: mintAddr, tokenProgram }),
    getTransferCheckedInstruction(
      { source: sourceAta, mint: mintAddr, destination: destAta, authority: payer, amount: BigInt(opt.amountRaw), decimals: opt.decimals },
      { programAddress: tokenProgram },
    ),
    getAddMemoInstruction({ memo: proMemo(wallet) }),
  ]
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(payer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: toBlockhash(bh), lastValidBlockHeight: BigInt(lastValidBlockHeight) }, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
  )
  const tx = compileTransaction(message)
  return {
    transaction: getBase64EncodedWireTransaction(tx),
    amountRaw: opt.amountRaw,
    uiAmount: opt.uiAmount,
    symbol: opt.symbol,
    lastValidBlockHeight,
  }
}

/** Verifies a Pro payment and extends pro_until by 30 days. */
export async function redeemProPayment(env: Env, cg: CoinGecko, rpc: RpcFetch, wallet: string, signature: unknown, now = Date.now()) {
  if (typeof signature !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(signature)) throw badRequest('Invalid transaction signature')
  const used = await env.DB.prepare('SELECT wallet FROM payments WHERE signature = ?').bind(signature).first()
  if (used) throw conflict('This payment was already used')

  const tx = await getParsedTransaction(rpc, signature)
  const memo = proMemo(wallet)
  const current = await settle(proOptions(env, cg, rpc))
  let lastReason = 'Payment not found in transaction'
  for (const mint of [MINTS.SKR, MINTS.USDC]) {
    const quoted = await env.DB.prepare('SELECT MIN(CAST(amount_raw AS INTEGER)) AS a FROM pro_quotes WHERE wallet = ? AND mint = ? AND created_at > ?')
      .bind(wallet, mint, now - DAY)
      .first<{ a: number | null }>()
    const candidates: bigint[] = []
    if (quoted?.a) candidates.push(BigInt(Math.floor(quoted.a)))
    const cur = current?.find((o) => o.mint === mint)
    if (cur) candidates.push(BigInt(cur.amountRaw))
    if (!candidates.length) continue
    const base = candidates.reduce((a, b) => (a < b ? a : b))
    const minRaw = (base * BigInt(Math.round(MIN_RECEIVED_RATIO * 1000))) / 1000n
    const check = verifyPaymentTx(tx, { wallet, treasury: env.TREASURY_WALLET, mint, minRaw, memo })
    if (!check.ok) {
      lastReason = check.reason
      continue
    }
    await ensureUser(env.DB, wallet, now)
    const ins = await env.DB.prepare('INSERT INTO payments (signature, wallet, mint, amount, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(signature) DO NOTHING')
      .bind(signature, wallet, mint, check.received.toString(), now)
      .run()
    if (!ins.meta.changes) throw conflict('This payment was already used')
    await env.DB.prepare('UPDATE users SET pro_until = MAX(COALESCE(pro_until, 0), ?) + ? WHERE wallet = ?')
      .bind(now, PRO_DAYS * DAY, wallet)
      .run()
    return { ok: true, me: await buildMe(env.DB, wallet, now) }
  }
  throw badRequest(lastReason)
}

export async function claimSgt(env: Env, wallet: string, now = Date.now()): Promise<SgtResponse> {
  await ensureUser(env.DB, wallet, now)
  const mints = await findSgtMints(env, wallet)
  const skrName = await cachedSkrName(env, wallet, now)
  if (skrName) await env.DB.prepare('UPDATE users SET skr_name = ? WHERE wallet = ?').bind(skrName, wallet).run()
  if (!mints.length) {
    // the token left this wallet: drop the binding so it can be claimed by the new holder
    await env.DB.prepare('UPDATE users SET sgt_mint = NULL WHERE wallet = ?').bind(wallet).run()
    return { ok: false, sgtMint: null, me: await buildMe(env.DB, wallet, now) }
  }
  for (const mint of mints) {
    const owner = await env.DB.prepare('SELECT wallet FROM users WHERE sgt_mint = ?').bind(mint).first<{ wallet: string }>()
    if (owner && owner.wallet !== wallet) {
      // stale binding: the other wallet no longer holds it (we just saw it here), so move it
      const stillThere = await settle(findSgtMints(env, owner.wallet))
      if (stillThere === null || stillThere.includes(mint)) continue
      await env.DB.prepare('UPDATE users SET sgt_mint = NULL WHERE wallet = ?').bind(owner.wallet).run()
    }
    try {
      await env.DB.prepare('UPDATE users SET sgt_mint = ? WHERE wallet = ?').bind(mint, wallet).run()
      return { ok: true, sgtMint: mint, me: await buildMe(env.DB, wallet, now) }
    } catch {
      continue // UNIQUE race
    }
  }
  throw conflict('This Seeker Genesis Token is already linked to another wallet')
}
