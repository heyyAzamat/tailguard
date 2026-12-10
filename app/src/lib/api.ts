import type {
  ApiError,
  BatchQuoteRequest,
  BatchQuoteResponse,
  CreateGuardRequest,
  EventsResponse,
  ExitReport,
  FeedResponse,
  Guard,
  GuardsResponse,
  Me,
  NonceResponse,
  PortfolioResponse,
  ProPaymentResponse,
  ProQuoteResponse,
  ProTxResponse,
  QuickGuardResponse,
  QuoteResponse,
  ScanResponse,
  SearchResponse,
  SgtResponse,
  TokenDetail,
  UpdateGuardRequest,
  VerifyRequest,
  VerifyResponse,
  WidgetResponse,
} from '@shared/api'

import { API_URL } from './config'
import { store } from './storage'

export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: ApiError['code'] | 'network',
  ) {
    super(message)
  }
}

type Opts = { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown; auth?: boolean; signal?: AbortSignal }

async function request<T>(path: string, { method = 'GET', body, auth = false, signal }: Opts = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const session = store.getSession()
  if (session) headers.Authorization = `Bearer ${session.token}`
  else if (auth) throw new ApiRequestError('Sign in first', 401, 'unauthorized')

  let res: Response
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    })
  } catch {
    throw new ApiRequestError('No connection to TailGuard server', 0, 'network')
  }
  const text = await res.text()
  const json = text ? JSON.parse(text) : null
  if (!res.ok) {
    const err = json as ApiError | null
    if (res.status === 401) store.setSession(null)
    throw new ApiRequestError(err?.error ?? `Request failed (${res.status})`, res.status, err?.code ?? 'upstream')
  }
  return json as T
}

const enc = encodeURIComponent

export const api = {
  // auth
  nonce: (address?: string) => request<NonceResponse>('/auth/nonce', { method: 'POST', body: { address } }),
  verify: (body: VerifyRequest) => request<VerifyResponse>('/auth/verify', { method: 'POST', body }),
  me: () => request<Me>('/me', { auth: true }),

  // data
  portfolio: (wallet: string) => request<PortfolioResponse>(`/portfolio/${enc(wallet)}`),
  token: (mint: string) => request<TokenDetail>(`/token/${enc(mint)}`),
  scan: (addr: string) => request<ScanResponse>(`/scan/${enc(addr)}`),
  search: (q: string) => request<SearchResponse>(`/search?q=${enc(q)}`),
  feed: () => request<FeedResponse>('/feed'),
  widget: (wallet: string) => request<WidgetResponse>(`/widget/${enc(wallet)}`),

  // guards
  guards: () => request<GuardsResponse>('/guards', { auth: true }),
  createGuard: (body: CreateGuardRequest) => request<Guard>('/guards', { method: 'POST', body, auth: true }),
  updateGuard: (id: string, body: UpdateGuardRequest) =>
    request<Guard>(`/guards/${enc(id)}`, { method: 'PATCH', body, auth: true }),
  deleteGuard: (id: string) => request<{ ok: true }>(`/guards/${enc(id)}`, { method: 'DELETE', auth: true }),
  quickGuard: () => request<QuickGuardResponse>('/guards/quick', { method: 'POST', auth: true }),
  events: () => request<EventsResponse>('/events', { auth: true }),

  // push
  registerPush: (expoPushToken: string, deviceName?: string) =>
    request<{ ok: true }>('/push/register', { method: 'POST', body: { expoPushToken, deviceName }, auth: true }),
  testPush: () => request<{ ok: true }>('/push/test', { method: 'POST', auth: true }),

  // exit
  quote: (p: { mint: string; amount: string; wallet: string; slippageBps?: number }) =>
    request<QuoteResponse>(
      `/quote?mint=${enc(p.mint)}&amount=${enc(p.amount)}&wallet=${enc(p.wallet)}&slippageBps=${p.slippageBps ?? 100}`,
    ),
  batchQuote: (body: BatchQuoteRequest) =>
    request<BatchQuoteResponse>('/quote/batch', { method: 'POST', body, auth: true }),
  reportExit: (body: ExitReport) => request<{ ok: true }>('/exit/report', { method: 'POST', body, auth: true }),

  // tiers
  claimSgt: () => request<SgtResponse>('/tier/sgt', { method: 'POST', auth: true }),
  proQuote: () => request<ProQuoteResponse>('/tier/pro/quote'),
  proTx: (mint: string) => request<ProTxResponse>('/tier/pro/tx', { method: 'POST', body: { mint }, auth: true }),
  payPro: (signature: string) =>
    request<ProPaymentResponse>('/tier/pro', { method: 'POST', body: { signature }, auth: true }),
}
