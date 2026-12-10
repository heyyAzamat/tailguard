// TailGuard API contract — shared between app/ (Expo) and worker/ (Cloudflare Worker).
// Single source of truth. Both sides import these types. Keep it dependency-free.
//
// Transport: JSON over HTTPS. Auth: `Authorization: Bearer <session token>` where noted.
// Errors: non-2xx with body ApiError.

export type ApiError = { error: string; code: ErrorCode }
export type ErrorCode =
  | 'bad_request'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'rate_limited'
  | 'limit_reached' // guard limit of tier reached
  | 'upstream' // CoinGecko / RPC / Jupiter failed
  | 'conflict' // e.g. SGT already bound, payment signature reused

export type Tier = 'free' | 'genesis' | 'pro'
export type RiskBand = 'green' | 'yellow' | 'red'

/** Attribution that the UI MUST render next to the data. */
export type Source = 'coingecko' | 'geckoterminal' | 'jupiter' | 'solana'

// ───────────────────────── Auth (Sign-In With Solana) ─────────────────────────

/** POST /auth/nonce  body: { address? } — address optional (wallet may be connected in the same SIWS session) */
export type NonceRequest = { address?: string }
export type NonceResponse = {
  nonce: string // single use, 10 min TTL
  domain: string // e.g. "tailguard.tailguard-worker.workers.dev" — app must put this into SIWS input
  statement: string
  uri: string
  issuedAt: string // ISO
  expirationTime: string // ISO
  chainId: 'solana:mainnet'
}

/** POST /auth/verify */
export type VerifyRequest = {
  address: string // base58
  signedMessage: string // base64 of the exact bytes the wallet signed
  signature: string // base64 ed25519 signature
}
export type VerifyResponse = { token: string; expiresAt: number; user: Me }

/** GET /me (auth) */
export type Me = {
  wallet: string
  tier: Tier
  proUntil: number | null // unix ms
  sgtMint: string | null
  skrName: string | null // primary .skr domain
  guardLimit: number
  guardCount: number
  checkIntervalSec: number // 60 for genesis/pro, 300 for free
}

// ───────────────────────── Score ─────────────────────────

export type ScoreFactorId =
  | 'impersonation'
  | 'mint_authority'
  | 'freeze_authority'
  | 'honeypot'
  | 'top10_concentration'
  | 'dev_holding'
  | 'low_liquidity'
  | 'unlocked_liquidity'
  | 'low_gt_score'
  | 'young_pool'
  | 'sell_pressure'

export type ScoreFactor = {
  id: ScoreFactorId
  label: string // human text, e.g. "Mint authority is still live"
  points: number // added to score (0 if not triggered)
  triggered: boolean
  value: string // raw value shown to user, e.g. "62%", "yes", "$8.2k"
  source: Source
}

/** TailGuard Score — OUR metric computed from CoinGecko/GeckoTerminal data. 0 = safe, 100 = dangerous. */
export type TailScore = {
  score: number
  band: RiskBand
  factors: ScoreFactor[]
  computedAt: number
  /** true when some inputs were missing (e.g. holders not indexed); UI shows "partial" */
  partial: boolean
}

// ───────────────────────── Tokens & portfolio ─────────────────────────

export type TokenSummary = {
  mint: string
  symbol: string
  name: string
  imageUrl: string | null
  decimals: number
  priceUsd: number | null
  change24hPct: number | null
  liquidityUsd: number | null // total reserve
  topPool: string | null // pool address with highest liquidity
  score: TailScore | null
}

export type Holding = TokenSummary & {
  balance: number // ui amount
  valueUsd: number | null
  realizedPnlUsd: number | null
  unrealizedPnlUsd: number | null
  avgBuyPriceUsd: number | null
  isNative: boolean // SOL
  /** valueUsd is null because the bag can't be sold at the quoted price; excluded from totals */
  illiquid?: boolean
}

/** GET /portfolio/:wallet   (auth optional; works for any address = "watch mode") */
export type PortfolioResponse = {
  wallet: string
  skrName: string | null
  totalValueUsd: number
  change24hUsd: number
  change24hPct: number
  realizedPnlUsd: number | null
  unrealizedPnlUsd: number | null
  holdings: Holding[] // sorted by valueUsd desc; dust (< $0.5) filtered
  redCount: number
  updatedAt: number
  sources: Source[]
}

export type Pool = {
  address: string
  name: string // "WIF / SOL"
  dex: string
  reserveUsd: number | null
  volume24hUsd: number | null
  createdAt: string | null
  lockedLiquidityPct: number | null
  priceChange: { m5: number | null; h1: number | null; h24: number | null }
  txH1: { buys: number; sells: number } | null
}

export type Candle = [t: number, o: number, h: number, l: number, c: number, v: number] // t = unix sec

export type Holder = { rank: number; address: string; label: string | null; percentage: number; valueUsd: number | null }

export type WhaleTrade = {
  tx: string
  kind: 'buy' | 'sell'
  volumeUsd: number
  from: string
  at: string // ISO
}

/** GET /token/:mint */
export type TokenDetail = TokenSummary & {
  description: string | null
  websites: string[]
  twitter: string | null
  gtScore: number | null
  gtVerified: boolean
  holdersCount: number | null
  top10Pct: number | null
  mintAuthority: string | null // "no" or address
  freezeAuthority: string | null
  pools: Pool[] // top 5
  candles: Candle[] // top pool, 1h x 168 (7d)
  topHolders: Holder[] // up to 10
  whaleTrades: WhaleTrade[] // last 24h, >= $5k, up to 20
  coingeckoId: string | null
  sources: Source[]
}

/** GET /scan/:addr — figures out what the address is */
export type ScanResponse =
  | { kind: 'token'; token: TokenDetail }
  | { kind: 'pool'; pool: Pool; token: TokenDetail }
  | { kind: 'wallet'; portfolio: PortfolioResponse }
  | { kind: 'unknown'; address: string }

/** GET /search?q=  — symbol / name / address */
export type SearchResponse = { results: TokenSummary[] }

// ───────────────────────── Guards ─────────────────────────

export type GuardType = 'price_move' | 'liquidity_drain' | 'whale_sell' | 'risk_jump'

export type GuardParams =
  | { type: 'price_move'; pct: number; direction: 'up' | 'down' | 'both' } // vs baseline
  | { type: 'liquidity_drain'; pct: number } // reserve drop vs baseline, e.g. 30
  | { type: 'whale_sell'; usd: number } // single sell >= usd
  | { type: 'risk_jump'; minScore: number } // TailScore crosses minScore (e.g. authority re-enabled)

export type Severity = 'info' | 'warning' | 'critical'

export type Guard = {
  id: string
  mint: string
  symbol: string
  imageUrl: string | null
  pool: string | null
  params: GuardParams
  baseline: { priceUsd: number | null; reserveUsd: number | null; score: number | null; at: number }
  enabled: boolean
  /** critical alerts use the "rug alarm" channel (bypasses quiet, full-screen) */
  alarm: boolean
  lastFiredAt: number | null
  createdAt: number
}

/** GET /guards (auth) */
export type GuardsResponse = { guards: Guard[]; limit: number }
/** POST /guards (auth) */
export type CreateGuardRequest = { mint: string; params: GuardParams; alarm?: boolean }
/** PATCH /guards/:id (auth) */
export type UpdateGuardRequest = { params?: GuardParams; enabled?: boolean; alarm?: boolean }
/** POST /guards/quick (auth) — "Guard my whole bag": default guard set for every holding with value >= $5 */
export type QuickGuardResponse = { created: number; guards: Guard[] }

/** GET /events (auth) — alert history */
export type AlertEvent = {
  id: string
  guardId: string
  mint: string
  symbol: string
  type: GuardType
  severity: Severity
  title: string
  body: string
  data: Record<string, number | string | null> // e.g. { dropPct: 42, reserveBefore, reserveAfter }
  firedAt: number
}
export type EventsResponse = { events: AlertEvent[] }

/** GET /feed — PUBLIC anonymised "caught today" feed (no wallets) — social proof on home screen */
export type FeedResponse = { events: Omit<AlertEvent, 'guardId' | 'id'>[]; caught24h: number }

/** Push payload `data` field (Expo push → FCM). App routes on `url`. */
export type PushData = {
  url: string // tailguard://exit/<mint>?reason=liquidity_drain&event=<id>
  eventId: string
  mint: string
  severity: Severity
}

/** POST /push/register (auth) */
export type RegisterPushRequest = { expoPushToken: string; deviceName?: string }

/** POST /push/test (auth) — sends a sample alert to this user's devices (demo + judges) */

// ───────────────────────── Exit / swap ─────────────────────────

/** GET /quote?mint=&amount=&wallet=&slippageBps=   amount = raw base units (string) of input token, output = USDC */
export type QuoteResponse = {
  inputMint: string
  outputMint: string // USDC
  inAmount: string
  outAmount: string
  outUiAmount: number
  priceImpactPct: number
  routeLabel: string // "Raydium → Orca"
  jupiterPriceUsd: number // implied price of input token
  coingeckoPriceUsd: number | null
  deviationPct: number | null // |jup - cg| / cg * 100
  verdict: 'ok' | 'warn' | 'block' // <3 ok, 3–10 warn, >10 block
  transaction: string // base64 VersionedTransaction, unsigned, fee payer = wallet
  lastValidBlockHeight: number
  sources: Source[]
}

/** POST /quote/batch (auth) — Panic Exit: quotes for many mints at once (each 100% of balance) */
export type BatchQuoteRequest = { wallet: string; mints: string[]; slippageBps?: number }
export type BatchQuoteResponse = { quotes: (QuoteResponse | { inputMint: string; error: string })[] }

/** POST /exit/report (auth) — app reports signatures after wallet signed&sent, for history */
export type ExitReport = { signatures: string[]; mints: string[] }

// ───────────────────────── Tiers: SGT & Pro ─────────────────────────

/** POST /tier/sgt (auth) — server checks SGT on session wallet; binds mint (unique) */
export type SgtResponse = { ok: boolean; sgtMint: string | null; me: Me }

/** GET /tier/pro/quote — price of 30-day Pro in SKR and USDC, priced via CoinGecko */
export type ProQuoteResponse = {
  usd: number
  options: {
    mint: string
    symbol: 'SKR' | 'USDC'
    decimals: number
    amountRaw: string
    uiAmount: number
    priceUsd: number
  }[]
  treasury: string // owner wallet; app builds transferChecked to its ATA
  memo: string // app adds memo instruction with this (binds payment to wallet)
  sources: Source[]
}

/**
 * POST /tier/pro/tx (auth) — server builds the UNSIGNED payment tx (fee payer = session wallet):
 * create treasury ATA idempotent + transferChecked(amountRaw of chosen mint) + memo. App signs & sends via wallet,
 * then calls POST /tier/pro with the signature. Keeps tx building in one place for both MWA and Seeker Connect.
 */
export type ProTxRequest = { mint: string }
export type ProTxResponse = { transaction: string; amountRaw: string; uiAmount: number; symbol: 'SKR' | 'USDC'; lastValidBlockHeight: number }

/** POST /tier/pro (auth) */
export type ProPaymentRequest = { signature: string }
export type ProPaymentResponse = { ok: boolean; me: Me }

// ───────────────────────── Misc ─────────────────────────

/** POST /rpc — JSON-RPC passthrough to mainnet (method allowlist). Body/response = standard JSON-RPC. */
export const RPC_ALLOWED_METHODS = [
  'getLatestBlockhash',
  'getBalance',
  'getSignatureStatuses',
  'getTokenAccountsByOwner',
  'getAccountInfo',
  'getFeeForMessage',
  'getMinimumBalanceForRentExemption',
  'sendTransaction',
  'simulateTransaction',
  'getSlot',
  'getBlockHeight',
  'getEpochInfo',
  'isBlockhashValid',
] as const

/** GET /widget/:wallet — compact data for Android home-screen widget */
export type WidgetResponse = {
  totalValueUsd: number
  change24hPct: number
  redCount: number
  top: { symbol: string; change24hPct: number | null; band: RiskBand | null }[] // 3
  updatedAt: number
}

export const MINTS = {
  SOL: 'So11111111111111111111111111111111111111112',
  USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  SKR: 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3',
} as const

export const SGT_GROUP = 'GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te'

export const TIER_LIMITS: Record<Tier, { guards: number; intervalSec: number }> = {
  free: { guards: 3, intervalSec: 300 },
  genesis: { guards: 25, intervalSec: 60 },
  pro: { guards: 25, intervalSec: 60 },
}
