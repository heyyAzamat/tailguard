// Exit flow: Jupiter quote cross-checked against the CoinGecko onchain price.

import { MINTS, type BatchQuoteResponse, type QuoteResponse } from '../../shared/api'
import type { CoinGecko } from './cg'
import { getTokenInfo, getTokenPrices } from './cgapi'
import type { Env } from './env'
import { badRequest, upstream } from './errors'
import { buildQuoteResponse, jupiterSwapToUsdc, NoRouteError } from './jupiter'
import { cachedMintInfo, type RpcFetch, tokenBalanceRaw } from './solana'
import { isAddress, mapLimit, settle } from './util'

/** Lamports kept back when exiting native SOL so the wallet can pay fees / rent. */
const SOL_RESERVE = 10_000_000n

export function parseSlippage(v: unknown): number {
  if (v === undefined || v === null || v === '') return 100
  const n = Number(v)
  if (!Number.isInteger(n) || n < 1 || n > 5000) throw badRequest('slippageBps must be 1..5000')
  return n
}

async function decimalsFor(env: Env, cg: CoinGecko, rpc: RpcFetch, mint: string): Promise<number> {
  if (mint === MINTS.SOL) return 9
  const info = await settle(getTokenInfo(cg, mint))
  if (info?.decimals !== null && info?.decimals !== undefined) return info.decimals
  const m = await settle(cachedMintInfo(env, rpc, mint))
  if (m) return m.decimals
  throw upstream('Could not read token decimals')
}

export async function quoteExit(
  env: Env,
  cg: CoinGecko,
  rpc: RpcFetch,
  p: { mint: unknown; amount: unknown; wallet: unknown; slippageBps: number },
  decimalsHint?: number,
): Promise<QuoteResponse> {
  const { mint, amount, wallet } = p
  if (!isAddress(mint)) throw badRequest('Invalid mint')
  if (!isAddress(wallet)) throw badRequest('Invalid wallet')
  if (typeof amount !== 'string' || !/^\d{1,30}$/.test(amount) || BigInt(amount) <= 0n) throw badRequest('amount must be a positive integer string (base units)')
  if (mint === MINTS.USDC) throw badRequest('Already in USDC')

  const [jup, decimals, prices] = await Promise.all([
    jupiterSwapToUsdc(env, { inputMint: mint, amount, wallet, slippageBps: p.slippageBps }),
    decimalsHint ?? decimalsFor(env, cg, rpc, mint),
    settle(getTokenPrices(cg, [mint])),
  ])
  return buildQuoteResponse(jup, mint, decimals, prices?.get(mint)?.priceUsd ?? null)
}

export async function batchQuotes(
  env: Env,
  cg: CoinGecko,
  rpc: RpcFetch,
  wallet: string,
  mints: unknown,
  slippageBps: number,
): Promise<BatchQuoteResponse> {
  if (!Array.isArray(mints) || mints.length === 0 || mints.length > 20) throw badRequest('mints must be 1..20 addresses')
  const unique = [...new Set(mints)]
  // warm the price cache with a single batched call
  await settle(getTokenPrices(cg, unique.filter(isAddress)))

  const quotes = await mapLimit(unique, 4, async (mint): Promise<BatchQuoteResponse['quotes'][number]> => {
    const inputMint = String(mint)
    try {
      if (!isAddress(mint)) return { inputMint, error: 'Invalid mint' }
      if (mint === MINTS.USDC) return { inputMint, error: 'Already in USDC' }
      const bal = await tokenBalanceRaw(rpc, wallet, mint)
      let raw = bal.raw
      if (mint === MINTS.SOL) raw = raw > SOL_RESERVE ? raw - SOL_RESERVE : 0n
      if (raw <= 0n) return { inputMint, error: 'Zero balance' }
      return await quoteExit(env, cg, rpc, { mint, amount: raw.toString(), wallet, slippageBps }, bal.decimals ?? undefined)
    } catch (e) {
      return { inputMint, error: e instanceof NoRouteError ? 'No route' : e instanceof Error && 'code' in e && e.code === 'bad_request' ? e.message : 'Quote failed, try again' }
    }
  })
  return { quotes }
}
