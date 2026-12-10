# TailGuard Worker (backend)

Cloudflare Worker (TypeScript + Hono) that powers the TailGuard Android app. It does five jobs:

- It proxies and caches the CoinGecko API, so the key never ships in the APK.
- It computes the TailGuard Score.
- It runs the guards engine every minute and sends alerts through Expo push.
- It verifies Sign-In With Solana, Seeker Genesis Tokens and Pro payments.
- It builds Jupiter exit swaps that are cross-checked against the CoinGecko price.

The API contract is [`../shared/api.ts`](../shared/api.ts). The app and the worker both import these types.

## Stack

| | |
|---|---|
| Runtime | Cloudflare Workers, with a Cron Trigger `* * * * *` |
| HTTP | Hono 5 |
| Storage | D1 holds users, sessions, nonces, guards, events, payments and the score cache. KV holds only long-lived cache entries (TTL of 5 min or more). |
| Rate limits | Workers Rate Limiting API: 120 requests/min per IP, 10/min on `/auth/*`. `/push/test` is limited to 3 per hour per wallet, counted in D1. |
| Solana | `@solana/kit`, `@solana-program/*`, `@solana-mobile/skr-genesis-token`, `@solana-mobile/skr-domain` |
| Crypto | WebCrypto Ed25519, with `@noble/curves` as the fallback |
| Tests | Vitest + `@cloudflare/vitest-plugin`: real workerd, D1 and KV, with outbound HTTP mocked |

## Endpoints

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/auth/nonce` | – | Single-use nonce (10 min) plus the SIWS fields |
| POST | `/auth/verify` | – | Checks the ed25519 signature, domain, address, expiry and nonce. Returns a 30-day session. |
| GET | `/me` | ✓ | Tier is derived: `pro` while `proUntil` is in the future, then `genesis` if an SGT is bound, otherwise `free` |
| GET | `/portfolio/:wallet` | – | Balances, PnL and a score per token. Dust under $0.5 is hidden. Native SOL is included. |
| GET | `/token/:mint` | – | Info, top 5 pools, 7 days of hourly candles, top holders, whale trades and the score breakdown |
| GET | `/scan/:addr` | – | Detects the address type in this order: token → pool → wallet → unknown |
| GET | `/search?q=` | – | Symbol, name or address |
| GET | `/feed` | – | Public, anonymised list of alerts fired in the last 24 h (cached 30 s) |
| GET | `/widget/:wallet` | – | Compact data for the home-screen widget |
| GET/POST | `/guards` | ✓ | Limits per tier: free 3, genesis/pro 25 |
| PATCH/DELETE | `/guards/:id` | ✓ | Re-enabling a guard or changing its type takes a fresh baseline |
| POST | `/guards/quick` | ✓ | Adds liquidity −30% and price −25% guards for every holding worth $5 or more |
| GET | `/events` | ✓ | The user's alert history |
| POST | `/push/register` | ✓ | Saves the Expo push token |
| POST | `/push/test` | ✓ | Sends a realistic critical alert for the user's top holding |
| GET | `/quote?mint&amount&wallet&slippageBps` | – | Jupiter swap to USDC, compared with the CoinGecko price. Verdict: ok under 3%, warn 3–10%, block above 10%. |
| POST | `/quote/batch` | ✓ | Panic Exit: quotes 100% of the exact on-chain balance, with an error per mint if one fails |
| POST | `/exit/report` | ✓ | Saves the signatures of completed exits |
| POST | `/tier/sgt` | ✓ | Binds a Seeker Genesis Token. One SGT can belong to one wallet only (409 otherwise). |
| GET | `/tier/pro/quote` | opt | $3 for 30 days, priced in SKR and USDC from CoinGecko |
| POST | `/tier/pro/tx` | ✓ | Unsigned v0 transaction: create the treasury ATA, `transferChecked`, then a memo |
| POST | `/tier/pro` | ✓ | Verifies the payment with `getTransaction` and extends `pro_until` by 30 days |
| POST | `/rpc` | – | JSON-RPC passthrough. Only methods in the allowlist; body up to 64 KB; batches up to 20 calls. |
| GET | `/health` | – | Configuration status (never includes secrets) |

Every error comes back as `ApiError` JSON: `{ error, code }`. When CoinGecko, the RPC, Jupiter or Expo fails, the worker answers `502 upstream` with a safe message. Optional data degrades instead of failing: PnL becomes `null`, missing holders make the score `partial`, and a missing name is skipped.

## How the CoinGecko API is used

Base URL: `https://pro-api.coingecko.com/api/v3`, with the header `x-cg-pro-api-key`.

| Endpoint | Feature | Cache |
|---|---|---|
| `/onchain/wallets/{a}/balances` | Portfolio | 60 s |
| `/onchain/wallets/{a}/pnl` | Realised and unrealised PnL | 60 s |
| `/onchain/networks/solana/tokens/{a}/info` | Score inputs: authorities, honeypot, holders, GT score | 1 h |
| `/onchain/networks/solana/tokens/{a}?include=top_pools` | Price, total reserve, top pool | 60 s |
| `/onchain/networks/solana/tokens/{a}/pools?include=dex` | Token screen pools | 60 s |
| `/onchain/networks/solana/tokens/{a}/top_holders` | Holders list | 1 h |
| `/onchain/networks/solana/pools/{p}` | Scan a pool | 60 s |
| `/onchain/networks/solana/pools/multi/{p,…}` | Cron: liquidity_drain, up to 30 pools per call | fresh |
| `/onchain/networks/solana/pools/{p}/ohlcv/hour` | Chart | 5 min |
| `/onchain/networks/solana/pools/{p}/trades` | Whale trades, whale_sell guard | 60 s / fresh |
| `/onchain/simple/networks/solana/token_price/{≤100}` | Cron prices and reserves, exit price check, Pro pricing | 30 s / fresh |
| `/onchain/search/pools` | Search | 5 min |
| `/search`, `/simple/price` | SKR price fallback for Pro | 1 day / 30 s |

Responses are cached in three layers: isolate memory, then the Cache API, then KV (only for TTLs of 5 min or more). Concurrent identical requests within one isolate share a single upstream call. If CoinGecko fails, the worker serves stale data up to 10× the TTL. The cron batches its calls: 1 price call per 100 mints, 1 `pools/multi` call per 30 pools, 1 trades call per watched pool, and at most one score recompute per mint every 15 min. A typical load is about 2–4 calls per minute, which fits within 500k credits a month.

Without `CG_API_KEY`, the worker falls back to the public GeckoTerminal API, which returns the same JSON:API shapes. This is useful for `wrangler dev`, but wallet endpoints and top holders need the key.

## Jupiter

- **Primary:** Metis Swap API v1 on `https://api.jup.ag`: `GET /swap/v1/quote`, then `POST /swap/v1/swap` with `dynamicComputeUnitLimit` and a priority fee capped at `veryHigh`. It returns a complete unsigned transaction that the wallet signs and sends itself through MWA `signAndSendTransactions`.
- **Fallback:** Swap API v2 `GET /swap/v2/order?taker=…&excludeRouters=jupiterz,dflow,okx`, which restricts routing to the Metis router. That transaction is also safe to broadcast from the wallet; RFQ routes would require Jupiter's `/execute`.
- Both work without a key (verified 8 Dec 2026). If `JUPITER_API_KEY` is set, it is sent as `x-api-key`.

## Guards engine (cron)

The engine runs every minute. Free-tier guards are checked only when `minute % 5 == 0`.

| Guard | Fires when | Severity | After it fires |
|---|---|---|---|
| `price_move` | Price moves ±pct% from the baseline | warning | The baseline resets. It also refreshes every 24 h. |
| `liquidity_drain` | Top pool reserve, or total reserve if there is no pool, drops pct% from its peak | critical if the drop is 50% or more | The baseline becomes the current reserve. It also rises to each new high. |
| `whale_sell` | A new sell of at least the guard's USD amount appears in the top pool | critical at 10× the amount | The trade cursor always advances, even during cooldown |
| `risk_jump` | The TailGuard Score crosses minScore | critical if the mint authority is live | — |

The default cooldown is 30 min per guard. Pushes go out in batches of 100. Channels: `rug-alarm` for critical alerts on guards with the alarm on, `guards` for everything else. Every push has `priority: high` and `categoryId: guard-alert`. Data: `{ url: "tailguard://exit/<mint>?reason=<type>&event=<id>", eventId, mint, severity }`. Tokens that Expo reports as `DeviceNotRegistered` are deleted.

## Develop

```bash
cd worker
npm install
cp .dev.vars.example .dev.vars        # fill in the keys you have; leave the rest empty
npm run db:local                      # create the local D1 schema
npm run dev                           # http://localhost:8787 (Android emulator: http://10.0.2.2:8787)
npm run check                         # tsc + vitest + bundle dry-run
```

## Deploy

```bash
cd worker
npx wrangler login
npm run setup:cf                      # creates D1 + KV, writes ids into wrangler.toml, applies schema.sql
npx wrangler secret put CG_API_KEY
npx wrangler secret put RPC_URL       # e.g. https://mainnet.helius-rpc.com/?api-key=...
npx wrangler secret put JUPITER_API_KEY     # optional
npx wrangler secret put EXPO_ACCESS_TOKEN   # optional (only if Expo push security is enabled)
# edit wrangler.toml: TREASURY_WALLET = "<your wallet>", APP_DOMAIN if it differs
npm run deploy
```

Then set `EXPO_PUBLIC_API_URL=https://tailguard.<your-subdomain>.workers.dev` in the app.

The Rate Limiting bindings, Cache API and Cron work on the free Workers plan. KV writes are deliberately rare: the free plan allows 1,000 KV writes a day.
