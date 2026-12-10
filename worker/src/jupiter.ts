// Jupiter swap (token → USDC) for the Exit flow.
//
// Primary: Metis Swap API v1 on api.jup.ag — GET /swap/v1/quote + POST /swap/v1/swap. Returns a
// complete unsigned VersionedTransaction that the wallet signs AND sends itself (MWA
// signAndSendTransactions), which is what the app needs.
// Fallback: Swap API v2 GET /swap/v2/order restricted to the Metis router (excludeRouters), whose
// transaction is also self-broadcastable (RFQ routes would require Jupiter's /execute).
// Both work keyless (verified 8 Dec 2026); JUPITER_API_KEY is sent as x-api-key when set.

import { MINTS, type QuoteResponse, type Source } from '../../shared/api'
import type { Env } from './env'
import { UpstreamError } from './errors'
import { isRecord, num, str, toUi } from './util'

const BASE = 'https://api.jup.ag'

export type JupQuote = {
  inAmount: string
  outAmount: string
  priceImpactPct: number
  routeLabel: string
  transaction: string
  lastValidBlockHeight: number
}

export class NoRouteError extends Error {}

type Fetch = typeof fetch

function headers(env: Pick<Env, 'JUPITER_API_KEY'>, json = false): Record<string, string> {
  const h: Record<string, string> = { accept: 'application/json' }
  if (json) h['content-type'] = 'application/json'
  if (env.JUPITER_API_KEY) h['x-api-key'] = env.JUPITER_API_KEY
  return h
}

async function call(f: Fetch, url: string, init: RequestInit): Promise<unknown> {
  let res: Response
  try {
    res = await f(url, { ...init, signal: AbortSignal.timeout(12_000) })
  } catch (e) {
    throw new UpstreamError('jupiter', 0, e instanceof Error ? e.message : 'network')
  }
  const text = await res.text()
  let body: unknown = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    // non-JSON error page
  }
  if (!res.ok) {
    const code = isRecord(body) ? String(body.errorCode ?? body.error ?? '') : ''
    if (res.status === 400 && /NO_ROUTE|COULD_NOT_FIND|TOKEN_NOT_TRADABLE|no route/i.test(code + text)) throw new NoRouteError('No route')
    throw new UpstreamError('jupiter', res.status, code || 'request failed')
  }
  return body
}

export function routeLabel(routePlan: unknown): string {
  if (!Array.isArray(routePlan)) return 'Jupiter'
  const labels: string[] = []
  for (const step of routePlan) {
    const l = isRecord(step) && isRecord(step.swapInfo) ? str(step.swapInfo.label) : null
    if (l && !labels.includes(l)) labels.push(l)
  }
  return labels.length ? labels.slice(0, 4).join(' → ') : 'Jupiter'
}

/** Jupiter reports priceImpactPct as a fraction (0.0013 = 0.13%). */
function impactPct(q: Record<string, unknown>): number {
  const pp = num(q.priceImpact)
  if (pp !== null) return Math.abs(pp)
  const frac = num(q.priceImpactPct)
  return frac === null ? 0 : Math.abs(frac) * 100
}

async function viaMetis(env: Env, f: Fetch, p: { inputMint: string; amount: string; wallet: string; slippageBps: number }): Promise<JupQuote> {
  const qs = new URLSearchParams({
    inputMint: p.inputMint,
    outputMint: MINTS.USDC,
    amount: p.amount,
    slippageBps: String(p.slippageBps),
    restrictIntermediateTokens: 'true',
  })
  const quote = await call(f, `${BASE}/swap/v1/quote?${qs}`, { headers: headers(env) })
  if (!isRecord(quote) || !str(quote.outAmount)) throw new NoRouteError('No route')
  const swap = await call(f, `${BASE}/swap/v1/swap`, {
    method: 'POST',
    headers: headers(env, true),
    body: JSON.stringify({
      quoteResponse: quote,
      userPublicKey: p.wallet,
      wrapAndUnwrapSol: true,
      dynamicComputeUnitLimit: true,
      prioritizationFeeLamports: { priorityLevelWithMaxLamports: { priorityLevel: 'veryHigh', maxLamports: 2_000_000 } },
    }),
  })
  if (!isRecord(swap) || !str(swap.swapTransaction)) throw new UpstreamError('jupiter', 200, 'no swapTransaction')
  return {
    inAmount: String(quote.inAmount),
    outAmount: String(quote.outAmount),
    priceImpactPct: impactPct(quote),
    routeLabel: routeLabel(quote.routePlan),
    transaction: str(swap.swapTransaction)!,
    lastValidBlockHeight: num(swap.lastValidBlockHeight) ?? 0,
  }
}

async function viaOrder(env: Env, f: Fetch, p: { inputMint: string; amount: string; wallet: string; slippageBps: number }): Promise<JupQuote> {
  const qs = new URLSearchParams({
    inputMint: p.inputMint,
    outputMint: MINTS.USDC,
    amount: p.amount,
    taker: p.wallet,
    slippageBps: String(p.slippageBps),
    excludeRouters: 'jupiterz,dflow,okx',
  })
  const o = await call(f, `${BASE}/swap/v2/order?${qs}`, { headers: headers(env) })
  if (!isRecord(o)) throw new UpstreamError('jupiter', 200, 'bad order response')
  const tx = str(o.transaction)
  if (!tx) {
    if (o.errorCode !== undefined || o.errorMessage) throw new NoRouteError(String(o.errorMessage ?? 'No route'))
    throw new UpstreamError('jupiter', 200, 'order without transaction')
  }
  return {
    inAmount: String(o.inAmount),
    outAmount: String(o.outAmount),
    priceImpactPct: impactPct(o),
    routeLabel: routeLabel(o.routePlan),
    transaction: tx,
    lastValidBlockHeight: num(o.lastValidBlockHeight) ?? 0,
  }
}

export async function jupiterSwapToUsdc(
  env: Env,
  p: { inputMint: string; amount: string; wallet: string; slippageBps: number },
  f: Fetch = (i, init) => fetch(i, init),
): Promise<JupQuote> {
  try {
    return await viaMetis(env, f, p)
  } catch (e) {
    if (e instanceof NoRouteError) throw e
    return viaOrder(env, f, p)
  }
}

export function verdictFor(deviationPct: number | null): QuoteResponse['verdict'] {
  if (deviationPct === null) return 'warn'
  if (deviationPct < 3) return 'ok'
  if (deviationPct <= 10) return 'warn'
  return 'block'
}

export function buildQuoteResponse(q: JupQuote, inputMint: string, inDecimals: number, cgPriceUsd: number | null): QuoteResponse {
  const inUi = toUi(q.inAmount, inDecimals)
  const outUi = toUi(q.outAmount, 6)
  const jupiterPriceUsd = inUi > 0 ? outUi / inUi : 0
  const deviationPct = cgPriceUsd && cgPriceUsd > 0 ? (Math.abs(jupiterPriceUsd - cgPriceUsd) / cgPriceUsd) * 100 : null
  const sources: Source[] = ['jupiter', 'coingecko', 'geckoterminal']
  return {
    inputMint,
    outputMint: MINTS.USDC,
    inAmount: q.inAmount,
    outAmount: q.outAmount,
    outUiAmount: outUi,
    priceImpactPct: Math.round(q.priceImpactPct * 1000) / 1000,
    routeLabel: q.routeLabel,
    jupiterPriceUsd,
    coingeckoPriceUsd: cgPriceUsd,
    deviationPct: deviationPct === null ? null : Math.round(deviationPct * 100) / 100,
    verdict: verdictFor(deviationPct),
    transaction: q.transaction,
    lastValidBlockHeight: q.lastValidBlockHeight,
    sources,
  }
}
