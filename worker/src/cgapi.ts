// Typed CoinGecko onchain endpoints + defensive normalizers (JSON:API, numbers as strings).

import type { Candle, Holder, Pool, WhaleTrade } from '../../shared/api'
import { CgNotFound, type CoinGecko, TTL } from './cg'
import { chunk, cleanSymbol, isRecord, num, str } from './util'

/** Hosts our /img route will fetch from. */
export const IMAGE_HOSTS = new Set(['assets.geckoterminal.com', 'assets.coingecko.com', 'coin-images.coingecko.com'])
const IMG_PROXY = 'https://tailguard.tailguard-worker.workers.dev/img?u='

/** CoinGecko/GeckoTerminal token image, or null for its placeholder.
 * - coin-images.coingecko.com is unreachable from some networks (TLS reset); assets.coingecko.com serves the same paths.
 * - assets.geckoterminal.com answers 403 to the app's okhttp user agent, so those go through our /img route. */
export function imageUrl(u: string | null | undefined): string | null {
  if (!u || u.includes('missing')) return null
  const url = u.replace('://coin-images.coingecko.com/', '://assets.coingecko.com/')
  return url.startsWith('https://assets.geckoterminal.com/') ? IMG_PROXY + encodeURIComponent(url) : url
}

const NET = '/onchain/networks/solana'

type Json = Record<string, unknown>

function attrs(node: unknown): Json {
  if (!isRecord(node)) return {}
  return isRecord(node.attributes) ? node.attributes : node
}

function dataOf(body: unknown): unknown {
  return isRecord(body) ? body.data : undefined
}

function idToAddress(id: unknown): string | null {
  const s = str(id)
  if (!s) return null
  return s.startsWith('solana_') ? s.slice('solana_'.length) : s
}

function relId(node: unknown, rel: string): string | null {
  if (!isRecord(node) || !isRecord(node.relationships)) return null
  const r = node.relationships[rel]
  if (!isRecord(r) || !isRecord(r.data)) return null
  return str(r.data.id)
}

async function orNull<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p
  } catch (e) {
    if (e instanceof CgNotFound) return null
    throw e
  }
}

// ───────── token info ─────────

export type TokenInfo = {
  address: string
  name: string
  symbol: string
  decimals: number | null
  imageUrl: string | null
  coingeckoId: string | null
  websites: string[]
  twitter: string | null
  description: string | null
  gtScore: number | null
  gtVerified: boolean
  holdersCount: number | null
  top10Pct: number | null
  /** "no" when revoked, address when live, null when unknown */
  mintAuthority: string | null
  freezeAuthority: string | null
  isHoneypot: 'yes' | 'no' | 'unknown' | null
  devHoldingPct: number | null
}

function honeypot(v: unknown): TokenInfo['isHoneypot'] {
  if (v === true || v === 'yes' || v === 'true') return 'yes'
  if (v === false || v === 'no' || v === 'false') return 'no'
  if (v === 'unknown') return 'unknown'
  return null
}

function authority(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null
  if (v === false || v === 'no' || v === 'none' || v === 'null') return 'no'
  return typeof v === 'string' ? v : null
}

export function normalizeTokenInfo(body: unknown): TokenInfo | null {
  const a = attrs(dataOf(body))
  const address = str(a.address)
  if (!address) return null
  const holders = isRecord(a.holders) ? a.holders : {}
  const dist = isRecord(holders.distribution_percentage) ? holders.distribution_percentage : {}
  const image = str(a.image_url) ?? (isRecord(a.image) ? str(a.image.large) ?? str(a.image.small) : null)
  return {
    address,
    name: str(a.name) ?? cleanSymbol(str(a.symbol)),
    symbol: cleanSymbol(str(a.symbol)),
    decimals: num(a.decimals),
    imageUrl: imageUrl(image),
    coingeckoId: str(a.coingecko_coin_id),
    websites: Array.isArray(a.websites) ? a.websites.filter((w): w is string => typeof w === 'string').slice(0, 5) : [],
    twitter: str(a.twitter_handle),
    description: str(a.description),
    gtScore: num(a.gt_score),
    gtVerified: a.gt_verified === true,
    holdersCount: num(holders.count),
    top10Pct: num(dist.top_10),
    mintAuthority: authority(a.mint_authority),
    freezeAuthority: authority(a.freeze_authority),
    isHoneypot: honeypot(a.is_honeypot),
    devHoldingPct: num(a.developer_holding_percentage),
  }
}

export function getTokenInfo(cg: CoinGecko, mint: string): Promise<TokenInfo | null> {
  return orNull(cg.get(`${NET}/tokens/${mint}/info`, {}, TTL.info)).then((b) => (b ? normalizeTokenInfo(b) : null))
}

// ───────── pools ─────────

export type PoolFull = Pool & { baseMint: string | null; quoteMint: string | null; basePriceUsd: number | null }

export function normalizePool(node: unknown, dexNames: Map<string, string> = new Map()): PoolFull | null {
  const a = attrs(node)
  const address = str(a.address) ?? idToAddress(isRecord(node) ? node.id : null)
  if (!address) return null
  const pc = isRecord(a.price_change_percentage) ? a.price_change_percentage : {}
  const tx = isRecord(a.transactions) && isRecord(a.transactions.h1) ? a.transactions.h1 : null
  const vol = isRecord(a.volume_usd) ? a.volume_usd : {}
  const dexId = relId(node, 'dex')
  const buys = tx ? num(tx.buys) : null
  const sells = tx ? num(tx.sells) : null
  return {
    address,
    name: (str(a.name) ?? str(a.pool_name) ?? '').replace(/\$/g, '') || 'Pool',
    dex: (dexId && dexNames.get(dexId)) ?? prettyDex(dexId),
    reserveUsd: num(a.reserve_in_usd),
    volume24hUsd: num(vol.h24),
    createdAt: str(a.pool_created_at),
    lockedLiquidityPct: num(a.locked_liquidity_percentage),
    priceChange: { m5: num(pc.m5), h1: num(pc.h1), h24: num(pc.h24) },
    txH1: buys !== null && sells !== null ? { buys, sells } : null,
    baseMint: idToAddress(relId(node, 'base_token')),
    quoteMint: idToAddress(relId(node, 'quote_token')),
    basePriceUsd: num(a.base_token_price_usd),
  }
}

function prettyDex(id: string | null): string {
  if (!id) return 'DEX'
  return id
    .split(/[-_]/)
    .map((w) => (w ? w[0]!.toUpperCase() + w.slice(1) : w))
    .join(' ')
}

function dexMap(body: unknown): Map<string, string> {
  const m = new Map<string, string>()
  const inc = isRecord(body) && Array.isArray(body.included) ? body.included : []
  for (const n of inc) {
    if (isRecord(n) && n.type === 'dex') {
      const id = str(n.id)
      const name = str(attrs(n).name)
      if (id && name) m.set(id, name)
    }
  }
  return m
}

function poolList(body: unknown): PoolFull[] {
  const data = dataOf(body)
  const arr = Array.isArray(data) ? data : data ? [data] : []
  const dex = dexMap(body)
  return arr.map((n) => normalizePool(n, dex)).filter((p): p is PoolFull => p !== null)
}

/** Top pools of a token sorted by reserve desc. */
export async function getTokenPools(cg: CoinGecko, mint: string): Promise<PoolFull[]> {
  const body = await orNull(cg.get(`${NET}/tokens/${mint}/pools`, { include: 'dex' }, TTL.pool))
  if (!body) return []
  return poolList(body).sort((a, b) => (b.reserveUsd ?? 0) - (a.reserveUsd ?? 0))
}

export async function getPool(cg: CoinGecko, address: string): Promise<PoolFull | null> {
  const body = await orNull(cg.get(`${NET}/pools/${address}`, { include: 'dex' }, TTL.pool))
  return body ? (poolList(body)[0] ?? null) : null
}

/** pools/multi in chunks of 30. Fresh data for the cron. */
export async function getPoolsMulti(cg: CoinGecko, addresses: string[], fresh = false): Promise<Map<string, PoolFull>> {
  const out = new Map<string, PoolFull>()
  for (const part of chunk([...new Set(addresses)], 30)) {
    const body = await orNull(cg.get(`${NET}/pools/multi/${part.join(',')}`, {}, TTL.pool, { fresh }))
    for (const p of body ? poolList(body) : []) out.set(p.address, p)
  }
  return out
}

// ───────── token market (price + total reserve + top pools in one call) ─────────

export type TokenMarket = {
  address: string
  symbol: string
  name: string
  decimals: number | null
  imageUrl: string | null
  priceUsd: number | null
  totalReserveUsd: number | null
  coingeckoId: string | null
  topPools: PoolFull[]
}

export function normalizeTokenMarket(body: unknown): TokenMarket | null {
  const node = dataOf(body)
  const a = attrs(node)
  const address = str(a.address)
  if (!address) return null
  const included = isRecord(body) && Array.isArray(body.included) ? body.included : []
  const pools = included
    .filter((n) => isRecord(n) && n.type === 'pool')
    .map((n) => normalizePool(n))
    .filter((p): p is PoolFull => p !== null)
    .sort((x, y) => (y.reserveUsd ?? 0) - (x.reserveUsd ?? 0))
  const image = str(a.image_url)
  return {
    address,
    symbol: cleanSymbol(str(a.symbol)),
    name: str(a.name) ?? cleanSymbol(str(a.symbol)),
    decimals: num(a.decimals),
    imageUrl: imageUrl(image),
    priceUsd: num(a.price_usd),
    totalReserveUsd: num(a.total_reserve_in_usd),
    coingeckoId: str(a.coingecko_coin_id),
    topPools: pools,
  }
}

/** Token images for up to `mints.length` tokens, 30 per request (the balances endpoint returns none). */
export async function getTokenImages(cg: CoinGecko, mints: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  for (let i = 0; i < mints.length; i += 30) {
    const part = mints.slice(i, i + 30)
    const body = await orNull(cg.get(`${NET}/tokens/multi/${part.join(',')}`, {}, TTL.info))
    const list = isRecord(body) && Array.isArray(body.data) ? body.data : []
    for (const n of list) {
      const a = attrs(n)
      const addr = str(a.address)
      const img = imageUrl(str(a.image_url))
      if (addr && img) out.set(addr, img)
    }
  }
  return out
}

export function getTokenMarket(cg: CoinGecko, mint: string): Promise<TokenMarket | null> {
  return orNull(cg.get(`${NET}/tokens/${mint}`, { include: 'top_pools' }, TTL.pool)).then((b) =>
    b ? normalizeTokenMarket(b) : null,
  )
}

// ───────── simple onchain prices (batch, cron) ─────────

export type TokenPrice = { priceUsd: number | null; reserveUsd: number | null; change24hPct: number | null }

export function normalizeTokenPrices(body: unknown): Map<string, TokenPrice> {
  const a = attrs(dataOf(body))
  const prices = isRecord(a.token_prices) ? a.token_prices : {}
  const reserves = isRecord(a.total_reserve_in_usd) ? a.total_reserve_in_usd : {}
  const changes = isRecord(a.h24_price_change_percentage) ? a.h24_price_change_percentage : {}
  const out = new Map<string, TokenPrice>()
  const keys = new Set([...Object.keys(prices), ...Object.keys(reserves)])
  for (const k of keys) {
    out.set(k, { priceUsd: num(prices[k]), reserveUsd: num(reserves[k]), change24hPct: num(changes[k]) })
  }
  return out
}

export async function getTokenPrices(cg: CoinGecko, mints: string[], fresh = false): Promise<Map<string, TokenPrice>> {
  const out = new Map<string, TokenPrice>()
  const unique = [...new Set(mints)]
  // CoinGecko may return keys lower-cased; map back case-insensitively
  const byLower = new Map(unique.map((m) => [m.toLowerCase(), m]))
  for (const part of chunk(unique, 100)) {
    const body = await cg.get(
      `/onchain/simple/networks/solana/token_price/${part.join(',')}`,
      { include_total_reserve_in_usd: true, include_24hr_price_change: true },
      TTL.price,
      { fresh },
    )
    for (const [k, v] of normalizeTokenPrices(body)) out.set(byLower.get(k.toLowerCase()) ?? k, v)
  }
  return out
}

// ───────── OHLCV / trades / holders ─────────

export function normalizeOhlcv(body: unknown): Candle[] {
  const list = attrs(dataOf(body)).ohlcv_list
  if (!Array.isArray(list)) return []
  const out: Candle[] = []
  for (const row of list) {
    if (!Array.isArray(row) || row.length < 6) continue
    const v = row.slice(0, 6).map(num)
    if (v.some((x) => x === null)) continue
    const [t, o, h, l, c, vol] = v as number[]
    out.push([t!, o!, h!, l!, c!, vol!])
  }
  return out.sort((a, b) => a[0] - b[0])
}

export async function getOhlcv(cg: CoinGecko, pool: string): Promise<Candle[]> {
  const body = await orNull(cg.get(`${NET}/pools/${pool}/ohlcv/hour`, { aggregate: 1, limit: 168 }, TTL.ohlcv))
  return body ? normalizeOhlcv(body) : []
}

export function normalizeTrades(body: unknown): WhaleTrade[] {
  const data = dataOf(body)
  if (!Array.isArray(data)) return []
  const out: WhaleTrade[] = []
  for (const n of data) {
    const a = attrs(n)
    const kind = a.kind === 'buy' || a.kind === 'sell' ? a.kind : null
    const volumeUsd = num(a.volume_in_usd)
    const tx = str(a.tx_hash)
    const at = str(a.block_timestamp)
    if (!kind || volumeUsd === null || !tx || !at) continue
    out.push({ tx, kind, volumeUsd, from: str(a.tx_from_address) ?? '', at })
  }
  return out.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
}

export async function getTrades(cg: CoinGecko, pool: string, minUsd: number, fresh = false): Promise<WhaleTrade[]> {
  const body = await orNull(
    cg.get(`${NET}/pools/${pool}/trades`, { trade_volume_in_usd_greater_than: Math.floor(minUsd) }, TTL.pool, { fresh }),
  )
  return body ? normalizeTrades(body) : []
}

export function normalizeHolders(body: unknown): Holder[] {
  const a = attrs(dataOf(body))
  const list = Array.isArray(a.holders) ? a.holders : Array.isArray(dataOf(body)) ? (dataOf(body) as unknown[]) : []
  const out: Holder[] = []
  list.forEach((h, i) => {
    const x = attrs(h)
    const address = str(x.address)
    const percentage = num(x.percentage)
    if (!address || percentage === null) return
    out.push({
      rank: num(x.rank) ?? i + 1,
      address,
      label: str(x.label),
      percentage,
      valueUsd: num(x.value) ?? num(x.value_usd),
    })
  })
  return out.slice(0, 10)
}

export async function getTopHolders(cg: CoinGecko, mint: string): Promise<Holder[]> {
  const body = await orNull(cg.get(`${NET}/tokens/${mint}/top_holders`, { holders: 10 }, TTL.holders))
  return body ? normalizeHolders(body) : []
}

// ───────── search ─────────

export type SearchHit = {
  mint: string
  symbol: string
  name: string
  imageUrl: string | null
  decimals: number | null
  priceUsd: number | null
  change24hPct: number | null
  liquidityUsd: number | null
  pool: string
}

export function normalizeSearchPools(body: unknown): SearchHit[] {
  const data = dataOf(body)
  if (!Array.isArray(data)) return []
  const tokens = new Map<string, Json>()
  const included = isRecord(body) && Array.isArray(body.included) ? body.included : []
  for (const n of included) if (isRecord(n) && n.type === 'token' && str(n.id)) tokens.set(str(n.id)!, attrs(n))
  const best = new Map<string, SearchHit>()
  for (const n of data) {
    const p = normalizePool(n)
    const baseId = relId(n, 'base_token')
    if (!p || !p.baseMint || !baseId) continue
    const t = tokens.get(baseId)
    const poolName = p.name.split('/')[0]?.trim() ?? ''
    const hit: SearchHit = {
      mint: p.baseMint,
      symbol: cleanSymbol(str(t?.symbol) ?? poolName),
      name: str(t?.name) ?? poolName,
      imageUrl: imageUrl(str(t?.image_url)),
      decimals: num(t?.decimals),
      priceUsd: p.basePriceUsd,
      change24hPct: p.priceChange.h24,
      liquidityUsd: p.reserveUsd,
      pool: p.address,
    }
    const prev = best.get(hit.mint)
    if (!prev || (hit.liquidityUsd ?? 0) > (prev.liquidityUsd ?? 0)) best.set(hit.mint, hit)
  }
  return [...best.values()].sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0))
}

export async function searchPools(cg: CoinGecko, query: string): Promise<SearchHit[]> {
  const body = await cg.get('/onchain/search/pools', { query, network: 'solana', include: 'base_token' }, TTL.search)
  return normalizeSearchPools(body)
}

// ───────── wallet ─────────

export type WalletBalance = {
  mint: string
  isNative: boolean
  balance: number
  decimals: number | null
  priceUsd: number | null
  valueUsd: number | null
  change24hPct: number | null
  reserveUsd: number | null
  coingeckoId: string | null
  symbol: string | null
  name: string | null
  imageUrl: string | null
}

export const WSOL = 'So11111111111111111111111111111111111111112'

/** Balance may be raw base units or a UI amount; pick the reading consistent with value_usd. */
export function uiBalance(balance: unknown, decimals: number | null, priceUsd: number | null, valueUsd: number | null): number {
  const raw = typeof balance === 'string' ? balance : typeof balance === 'number' ? String(balance) : ''
  const n = num(raw)
  if (n === null) return 0
  if (decimals === null || decimals === 0) return n
  const scaled = n / 10 ** decimals
  if (priceUsd && valueUsd && priceUsd > 0 && valueUsd > 0) {
    const expected = valueUsd / priceUsd
    return Math.abs(Math.log(scaled / expected)) < Math.abs(Math.log(n / expected)) ? scaled : n
  }
  return raw.includes('.') || raw.includes('e') ? n : scaled
}

function balancesArray(body: unknown): unknown[] {
  if (!isRecord(body)) return []
  if (Array.isArray(body.balances)) return body.balances
  const data = body.data
  if (Array.isArray(data)) {
    // either a list of balance resources or a list of wallet resources containing balances
    const nested = data.flatMap((d) => {
      const a = attrs(d)
      return Array.isArray(a.balances) ? a.balances : []
    })
    return nested.length ? nested : data
  }
  const a = attrs(data)
  if (Array.isArray(a.balances)) return a.balances
  return []
}

export function normalizeBalances(body: unknown): WalletBalance[] {
  const out: WalletBalance[] = []
  for (const item of balancesArray(body)) {
    const a = attrs(item)
    const isNative = a.token_type === 'native' || a.address === null || a.address === undefined
    const mint = isNative ? WSOL : str(a.address) ?? str(a.token_address)
    if (!mint) continue
    const decimals = num(a.decimals) ?? (isNative ? 9 : null)
    const priceUsd = num(a.price_usd)
    const valueUsd = num(a.value_usd)
    out.push({
      mint,
      isNative,
      balance: uiBalance(a.balance ?? a.amount, decimals, priceUsd, valueUsd),
      decimals,
      priceUsd,
      valueUsd,
      change24hPct: num(a.h24_price_change_percentage) ?? num(a.price_change_percentage_24h),
      reserveUsd: num(a.total_reserve_in_usd),
      coingeckoId: str(a.coingecko_coin_id),
      symbol: str(a.symbol) ? cleanSymbol(str(a.symbol)) : isNative ? 'SOL' : null,
      name: str(a.name) ?? (isNative ? 'Solana' : null),
      imageUrl: imageUrl(str(a.image_url) ?? str(a.image)),
    })
  }
  return out
}

export async function getWalletBalances(cg: CoinGecko, wallet: string): Promise<WalletBalance[]> {
  const body = await cg.get(`/onchain/wallets/${wallet}/balances`, { networks: 'solana', per_page: 100 }, TTL.wallet)
  return normalizeBalances(body)
}

export type WalletPnl = {
  realizedUsd: number | null
  unrealizedUsd: number | null
  byMint: Map<string, { realizedUsd: number | null; unrealizedUsd: number | null; avgBuyUsd: number | null }>
}

export function normalizePnl(body: unknown): WalletPnl {
  let a: Json = isRecord(body) ? body : {}
  const d = isRecord(body) ? body.data : undefined
  if (isRecord(d)) a = attrs(d)
  else if (Array.isArray(d) && d.length) a = attrs(d[0])
  const stats = Array.isArray(a.token_stats) ? a.token_stats : []
  const byMint: WalletPnl['byMint'] = new Map()
  for (const s of stats) {
    const x = attrs(s)
    const mint = str(x.address) ?? str(x.token_address)
    if (!mint) continue
    byMint.set(mint, {
      realizedUsd: num(x.realized_pnl_usd),
      unrealizedUsd: num(x.unrealized_pnl_usd),
      avgBuyUsd: num(x.average_buy_price_usd),
    })
  }
  return { realizedUsd: num(a.total_realized_pnl_usd), unrealizedUsd: num(a.total_unrealized_pnl_usd), byMint }
}

export async function getWalletPnl(cg: CoinGecko, wallet: string): Promise<WalletPnl> {
  const body = await cg.get(`/onchain/wallets/${wallet}/pnl`, { networks: 'solana', per_page: 300 }, TTL.wallet)
  return normalizePnl(body)
}

// ───────── non-onchain (coin ids) ─────────

export async function simplePriceUsd(cg: CoinGecko, ids: string[]): Promise<Map<string, number>> {
  const body = await cg.get('/simple/price', { ids: ids.join(','), vs_currencies: 'usd' }, TTL.price)
  const out = new Map<string, number>()
  if (isRecord(body)) for (const id of ids) {
    const row = body[id]
    const p = isRecord(row) ? num(row.usd) : null
    if (p !== null) out.set(id, p)
  }
  return out
}

/** Finds a coin id by symbol via /search (cached a day). */
export async function findCoinId(cg: CoinGecko, symbol: string): Promise<string | null> {
  const body = await cg.get('/search', { query: symbol }, TTL.day)
  const coins = isRecord(body) && Array.isArray(body.coins) ? body.coins : []
  const want = symbol.toLowerCase()
  for (const c of coins) if (isRecord(c) && String(c.symbol).toLowerCase() === want) return str(c.id)
  return null
}
