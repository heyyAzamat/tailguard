import { Hono, type Context } from 'hono'
import { cors } from 'hono/cors'
import { HTTPException } from 'hono/http-exception'
import type { ApiError, ExitReport, RegisterPushRequest } from '../../shared/api'
import { listEvents, sendTestPush } from './alerts'
import { issueNonce, verifySignIn } from './auth'
import { CgNotFound, CoinGecko } from './cg'
import { IMAGE_HOSTS } from './cgapi'
import { buildMe, ensureUser, purgeExpired, sessionWallet } from './db'
import { runGuardsCron } from './engine'
import type { AppEnv, Env } from './env'
import { ApiErr, badRequest, notFound, rateLimited, unauthorized, UpstreamError } from './errors'
import { batchQuotes, parseSlippage, quoteExit } from './exit'
import { createGuard, deleteGuard, listGuards, quickGuards, updateGuard } from './guards'
import { NoRouteError } from './jupiter'
import { getPortfolio, toWidget } from './portfolio'
import { buildProTx, claimSgt, proQuote, redeemProPayment } from './pro'
import { isExpoPushToken } from './push'
import { allow } from './ratelimit'
import { proxyRpc } from './rpcproxy'
import { feed, scanAddress, search } from './scan'
import { cachedSkrName, rpcClient } from './solana'
import { getTokenDetail } from './token'
import { isAddress, isRecord } from './util'

const VERSION = '1.0.0'
const MAX_JSON_BODY = 16 * 1024

type C = Context<AppEnv>

const app = new Hono<AppEnv>()

app.use('*', cors({ origin: '*', allowMethods: ['GET', 'HEAD', 'OPTIONS'], maxAge: 86400 }))

// rate limit + optional auth resolution
app.use('*', async (c, next) => {
  if (c.req.method === 'OPTIONS') return next()
  const ip = c.req.header('cf-connecting-ip') ?? 'local'
  const bucket = c.req.path.startsWith('/auth/') ? 'auth' : 'general'
  if (!(await allow(c.env, bucket, ip))) throw rateLimited()

  c.set('wallet', null)
  const header = c.req.header('authorization')
  if (header?.startsWith('Bearer ')) c.set('wallet', await sessionWallet(c.env.DB, header.slice(7).trim()))
  await next()
})

app.onError((err, c) => {
  const { status, body } = toApiError(err)
  if (status >= 500) console.error(`${c.req.method} ${c.req.path}:`, err instanceof Error ? err.message : String(err))
  return c.json(body, status)
})

app.notFound((c) => c.json<ApiError>({ error: 'Route not found', code: 'not_found' }, 404))

function toApiError(err: unknown): { status: 400 | 401 | 403 | 404 | 409 | 429 | 500 | 502; body: ApiError } {
  if (err instanceof ApiErr) return { status: err.status as 400, body: err.toJSON() }
  if (err instanceof CgNotFound) return { status: 404, body: { error: 'Not found', code: 'not_found' } }
  if (err instanceof NoRouteError) return { status: 400, body: { error: 'No swap route to USDC for this token right now', code: 'bad_request' } }
  if (err instanceof UpstreamError) {
    const name = { coingecko: 'Market data (CoinGecko)', rpc: 'Solana RPC', jupiter: 'Jupiter', expo: 'Push service' }[err.service]
    return { status: 502, body: { error: `${name} is unavailable, try again shortly`, code: 'upstream' } }
  }
  if (err instanceof HTTPException) return { status: err.status === 401 ? 401 : 400, body: { error: err.message || 'Bad request', code: err.status === 401 ? 'unauthorized' : 'bad_request' } }
  return { status: 500, body: { error: 'Internal error, please retry', code: 'upstream' } }
}

// ───────── helpers ─────────

function cgFor(c: C): CoinGecko {
  let waitUntil: ((p: Promise<unknown>) => void) | undefined
  try {
    const ctx = c.executionCtx
    waitUntil = (p) => ctx.waitUntil(p)
  } catch {
    waitUntil = undefined
  }
  return new CoinGecko(c.env, { waitUntil })
}

function requireWallet(c: C): string {
  const w = c.get('wallet')
  if (!w) throw unauthorized('Session expired, please sign in again')
  return w
}

async function jsonBody<T = Record<string, unknown>>(c: C): Promise<Partial<T>> {
  const text = await c.req.text()
  if (text.length > MAX_JSON_BODY) throw badRequest('Request body too large')
  if (!text) return {}
  try {
    const v = JSON.parse(text) as unknown
    if (!isRecord(v)) throw new Error()
    return v as Partial<T>
  } catch {
    throw badRequest('Body must be a JSON object')
  }
}

function addressParam(c: C, name: string): string {
  const v = c.req.param(name)
  if (!isAddress(v)) throw badRequest('Not a valid Solana address')
  return v
}

// ───────── meta ─────────

app.get('/', (c) => c.json({ name: 'TailGuard API', version: VERSION, ok: true, attribution: 'Data provided by CoinGecko & GeckoTerminal' }))
// token images from hosts that refuse the app's okhttp user agent (allowlisted, cached at the edge)
app.get('/img', async (c) => {
  let target: URL
  try { target = new URL(c.req.query('u') ?? '') } catch { return c.text('bad url', 400) }
  if (target.protocol !== 'https:' || !IMAGE_HOSTS.has(target.hostname)) return c.text('host not allowed', 400)
  const r = await fetch(target.toString(), { headers: { 'User-Agent': 'TailGuard/1.0' }, cf: { cacheTtl: 604800, cacheEverything: true } })
  const type = r.headers.get('content-type') ?? ''
  if (!r.ok || !type.startsWith('image/')) return c.text('not found', 404)
  return new Response(r.body, { headers: { 'content-type': type, 'cache-control': 'public, max-age=604800' } })
})

app.get('/health', (c) => c.json({ ok: true, version: VERSION, coingecko: c.env.CG_API_KEY ? 'pro' : 'public-fallback', rpc: !!c.env.RPC_URL }))

// ───────── auth ─────────

app.post('/auth/nonce', async (c) => c.json(await issueNonce(c.env, (await jsonBody<{ address?: string }>(c)).address)))
app.post('/auth/verify', async (c) => c.json(await verifySignIn(c.env, await jsonBody(c))))
app.get('/me', async (c) => {
  const wallet = requireWallet(c)
  const me = await buildMe(c.env.DB, wallet)
  if (!me.skrName && c.env.RPC_URL) {
    // best effort, cached for a day in name_cache
    const name = await cachedSkrName(c.env, wallet)
    if (name) {
      await c.env.DB.prepare('UPDATE users SET skr_name = ? WHERE wallet = ?').bind(name, wallet).run()
      me.skrName = name
    }
  }
  return c.json(me)
})

// ───────── market data ─────────

app.get('/portfolio/:wallet', async (c) => c.json(await getPortfolio(c.env, cgFor(c), addressParam(c, 'wallet'))))
app.get('/token/:mint', async (c) => c.json(await getTokenDetail(cgFor(c), c.env.DB, addressParam(c, 'mint'))))
app.get('/scan/:addr', async (c) => c.json(await scanAddress(c.env, cgFor(c), addressParam(c, 'addr'))))
app.get('/search', async (c) => c.json(await search(c.env, cgFor(c), c.req.query('q') ?? '')))
app.get('/widget/:wallet', async (c) => {
  const p = await getPortfolio(c.env, cgFor(c), addressParam(c, 'wallet'))
  c.header('cache-control', 'public, max-age=60')
  return c.json(toWidget(p))
})

let feedCache: { at: number; body: unknown } | null = null
app.get('/feed', async (c) => {
  const now = Date.now()
  if (!feedCache || now - feedCache.at > 30_000) feedCache = { at: now, body: await feed(c.env.DB, now) }
  c.header('cache-control', 'public, max-age=30')
  return c.json(feedCache.body)
})

// ───────── guards ─────────

app.get('/guards', async (c) => c.json(await listGuards(c.env.DB, requireWallet(c))))
app.post('/guards', async (c) => c.json(await createGuard(c.env, cgFor(c), requireWallet(c), await jsonBody(c)), 201))
app.post('/guards/quick', async (c) => c.json(await quickGuards(c.env, cgFor(c), requireWallet(c))))
app.patch('/guards/:id', async (c) => c.json(await updateGuard(c.env, cgFor(c), requireWallet(c), c.req.param('id'), await jsonBody(c))))
app.delete('/guards/:id', async (c) => {
  await deleteGuard(c.env.DB, requireWallet(c), c.req.param('id'))
  return c.json({ ok: true as const })
})
app.get('/events', async (c) => c.json(await listEvents(c.env.DB, requireWallet(c), Number(c.req.query('limit') ?? 50) || 50)))

// ───────── push ─────────

app.post('/push/register', async (c) => {
  const wallet = requireWallet(c)
  const { expoPushToken, deviceName } = await jsonBody<RegisterPushRequest>(c)
  if (!isExpoPushToken(expoPushToken)) throw badRequest('Invalid Expo push token')
  await ensureUser(c.env.DB, wallet)
  await c.env.DB.prepare(
    `INSERT INTO push_tokens (token, wallet, device_name, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(token) DO UPDATE SET wallet = excluded.wallet, device_name = excluded.device_name, updated_at = excluded.updated_at`,
  )
    .bind(expoPushToken, wallet, typeof deviceName === 'string' ? deviceName.slice(0, 64) : null, Date.now())
    .run()
  return c.json({ ok: true as const })
})
app.post('/push/test', async (c) => c.json(await sendTestPush(c.env, cgFor(c), requireWallet(c))))

// ───────── exit ─────────

app.get('/quote', async (c) =>
  c.json(
    await quoteExit(c.env, cgFor(c), rpcClient(c.env), {
      mint: c.req.query('mint'),
      amount: c.req.query('amount'),
      wallet: c.req.query('wallet'),
      slippageBps: parseSlippage(c.req.query('slippageBps')),
    }),
  ),
)
app.post('/quote/batch', async (c) => {
  const wallet = requireWallet(c)
  const body = await jsonBody<{ wallet: string; mints: string[]; slippageBps: number }>(c)
  if (body.wallet !== undefined && body.wallet !== wallet) throw badRequest('wallet must be your signed-in wallet')
  return c.json(await batchQuotes(c.env, cgFor(c), rpcClient(c.env), wallet, body.mints, parseSlippage(body.slippageBps)))
})
app.post('/exit/report', async (c) => {
  const wallet = requireWallet(c)
  const { signatures, mints } = await jsonBody<ExitReport>(c)
  if (!Array.isArray(signatures) || signatures.length === 0 || signatures.length > 20) throw badRequest('signatures must be 1..20 items')
  const valid = signatures.filter((s): s is string => typeof s === 'string' && /^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(s))
  if (valid.length !== signatures.length) throw badRequest('Invalid signature')
  const mintList = JSON.stringify(Array.isArray(mints) ? mints.filter(isAddress).slice(0, 20) : [])
  const now = Date.now()
  await c.env.DB.batch(
    valid.map((s) => c.env.DB.prepare('INSERT INTO exits (signature, wallet, mints, at) VALUES (?, ?, ?, ?) ON CONFLICT(signature) DO NOTHING').bind(s, wallet, mintList, now)),
  )
  return c.json({ ok: true as const })
})

// ───────── tiers ─────────

app.post('/tier/sgt', async (c) => c.json(await claimSgt(c.env, requireWallet(c))))
app.get('/tier/pro/quote', async (c) => {
  const q = c.req.query('wallet')
  const wallet = c.get('wallet') ?? (isAddress(q) ? q : null)
  return c.json(await proQuote(c.env, cgFor(c), rpcClient(c.env), wallet))
})
app.post('/tier/pro/tx', async (c) => {
  const wallet = requireWallet(c)
  const { mint } = await jsonBody<{ mint: string }>(c)
  return c.json(await buildProTx(c.env, cgFor(c), rpcClient(c.env), wallet, mint))
})
app.post('/tier/pro', async (c) => {
  const wallet = requireWallet(c)
  const { signature } = await jsonBody<{ signature: string }>(c)
  return c.json(await redeemProPayment(c.env, cgFor(c), rpcClient(c.env), wallet, signature))
})

// ───────── rpc ─────────

app.post('/rpc', async (c) => proxyRpc(c.env, c.req.raw))

app.all('*', () => {
  throw notFound('Route not found')
})

export { app }

export default {
  fetch: app.fetch,
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    const cg = new CoinGecko(env, { waitUntil: (p) => ctx.waitUntil(p) })
    ctx.waitUntil(
      (async () => {
        try {
          const stats = await runGuardsCron(env, cg, controller.scheduledTime)
          if (stats.fired) console.log(`guards: checked ${stats.guards}, fired ${stats.fired}, pushed ${stats.pushed}, cg calls ${stats.cgCalls}`)
        } catch (e) {
          console.error('guards cron failed:', e instanceof Error ? e.message : String(e))
        }
        if (Math.floor(controller.scheduledTime / 60_000) % 60 === 0) await purgeExpired(env.DB).catch(() => {})
      })(),
    )
  },
} satisfies ExportedHandler<Env>
