// POST /rpc — JSON-RPC passthrough with a method allowlist (keeps the RPC key server-side).

import { RPC_ALLOWED_METHODS } from '../../shared/api'
import type { Env } from './env'
import { badRequest, forbidden, upstream } from './errors'
import { isRecord } from './util'

export const RPC_MAX_BODY = 64 * 1024
const MAX_BATCH = 20
const allowed = new Set<string>(RPC_ALLOWED_METHODS)

export function validateRpcPayload(text: string): unknown {
  if (text.length > RPC_MAX_BODY) throw badRequest('Request body too large')
  let payload: unknown
  try {
    payload = JSON.parse(text)
  } catch {
    throw badRequest('Invalid JSON')
  }
  const calls = Array.isArray(payload) ? payload : [payload]
  if (calls.length === 0 || calls.length > MAX_BATCH) throw badRequest(`Batch must contain 1..${MAX_BATCH} calls`)
  for (const c of calls) {
    if (!isRecord(c) || typeof c.method !== 'string') throw badRequest('Invalid JSON-RPC request')
    if (!allowed.has(c.method)) throw forbidden(`RPC method not allowed: ${c.method.slice(0, 40)}`)
  }
  return payload
}

export async function proxyRpc(env: Env, req: Request, f: typeof fetch = (i, init) => fetch(i, init)): Promise<Response> {
  const declared = Number(req.headers.get('content-length') ?? '0')
  if (declared > RPC_MAX_BODY) throw badRequest('Request body too large')
  const text = await req.text()
  const payload = validateRpcPayload(text)
  if (!env.RPC_URL) throw upstream('RPC is not configured')
  let res: Response
  try {
    res = await f(env.RPC_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    })
  } catch {
    throw upstream('Solana RPC is unavailable')
  }
  if (res.status >= 500 || res.status === 429) throw upstream('Solana RPC is busy, try again')
  return new Response(res.body, { status: res.status, headers: { 'content-type': 'application/json' } })
}
