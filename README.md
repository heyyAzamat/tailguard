# TailGuard — pocket bodyguard for long-tail Solana tokens

Native Android app (Expo / React Native) for the **Long Tail Hackathon — Seeker Mobile Apps track**.

TailGuard watches the small-cap tokens in your wallet and pushes an alert the minute a rug signal appears —
liquidity drain, whale dump, mint authority coming back, sharp price move. Tap the alert and exit to USDC in two taps:
the Jupiter quote is checked against the CoinGecko price before your wallet ever sees the transaction.

**[⬇ Download the APK (v1.0.0)](https://github.com/heyyAzamat/tailguard/releases/latest)** · Solana mainnet · Android 8+

Built from 1 Dec 2026 for the hackathon, starting from the official Solana Mobile template:
`npx solana-mobile@latest create` → **`expo-kit-wallet`** (Expo, expo-router, `@wallet-ui/react-native-kit`, `@solana/kit`).

| Portfolio | Token score: fake USDT caught | Exit: quote checked vs CoinGecko | Pro (SGT free / pay in SKR) |
|---|---|---|---|
| <img src="docs/screenshots/01-portfolio.png" width="200"> | <img src="docs/screenshots/02-token-score.png" width="200"> | <img src="docs/screenshots/03-exit.png" width="200"> | <img src="docs/screenshots/04-pro.png" width="200"> |

## Features

- **Sign-In With Solana** via Mobile Wallet Adapter (any Android wallet, incl. Fake Wallet) or **Seeker Connect** on Seeker.
- **Portfolio** — balances and realized / unrealized PnL from CoinGecko on-chain wallet endpoints, every token with a colored **TailGuard Score** badge.
- **Token screen** — pool chart, score breakdown (every factor with its raw value and source), pools, liquidity, top holders.
- **Guards** — `price_move`, `liquidity_drain`, `whale_sell`, `risk_jump`; checked server-side every minute (Cloudflare cron), delivered as push.
- **Rug alarm** — critical alerts use a MAX-importance Android channel that can bypass Do Not Disturb.
- **Exit / Panic Exit** — Jupiter swap to USDC, price-checked against CoinGecko (warn > 3 %, block > 10 %); Panic Exit sells all red tokens with one wallet confirmation (batched `signAndSendTransactions`).
- **Copycat & scam-airdrop detection** — a token that copies a famous ticker (`ETH`, `USDC`…) or spells it with look-alike letters (`ՍSDΤ` = Armenian *Ս* + Greek *Τ*) on a mint that isn't the real one is flagged red. Airdropped bags worth more than the token's whole liquidity are shown as unsellable and left out of the portfolio total, so a fake "$185M ETH" doesn't inflate your balance.
- **Scan** — camera QR (address, `solana:` URI, Solana Pay link) → plain-language risk card.
- **Watch any wallet** — judges with an empty Fake Wallet can open a sample wallet with real long-tail holdings.
- **Home-screen widget** — portfolio value, 24 h change, red-token count.
- **Seeker extras** — SGT holders get Pro free; Pro can be paid in SKR priced via CoinGecko; `.skr` names instead of addresses.

TailGuard Score is **our own metric** computed from CoinGecko / GeckoTerminal data; it is not a CoinGecko field.

## How the CoinGecko API is used

All market and on-chain data comes from the **CoinGecko Pro API** (`https://pro-api.coingecko.com/api/v3`, header `x-cg-pro-api-key`).
The key lives only in the backend (Cloudflare Worker secret); the app never sees it.

| Endpoint | Used for |
|---|---|
| `/onchain/wallets/{a}/balances` | Portfolio |
| `/onchain/wallets/{a}/pnl` | Realized / unrealized PnL |
| `/onchain/networks/solana/tokens/{a}/info` | Score inputs: authorities, honeypot, holder distribution, GT score |
| `/onchain/networks/solana/tokens/{a}?include=top_pools` | Price, reserves, top pool |
| `/onchain/networks/solana/tokens/{a}/pools` | Token screen pools |
| `/onchain/networks/solana/tokens/{a}/top_holders` | Holders list |
| `/onchain/networks/solana/pools/multi/{…}` | Cron: `liquidity_drain` guard (30 pools per call) |
| `/onchain/networks/solana/pools/{p}/ohlcv/hour` | Chart |
| `/onchain/networks/solana/pools/{p}/trades` | `whale_sell` guard |
| `/onchain/simple/networks/solana/token_price/{…}` | Cron prices, **exit price check vs Jupiter**, Pro pricing in SKR |
| `/onchain/search/pools`, `/search`, `/simple/price` | Search, SKR price fallback |

Responses are cached (isolate memory → Cache API → KV) and the cron batches calls, so normal load is ~2–4 calls per minute.
Every screen and the widget show “Data provided by CoinGecko” / “On-chain data by GeckoTerminal” with links.
More detail: [`worker/README.md`](worker/README.md).

## How Solana Mobile is used

- **Mobile Wallet Adapter** (`@wallet-ui/react-native-kit`) — connect + **Sign-In With Solana** in one wallet session; the backend verifies the ed25519 signature and issues a session. Swaps are signed and sent with `signAndSendTransactions`.
- **Seeker Connect** — on a Seeker with a certified wallet the app uses Seeker Connect for a branded direct connect, sign-in and transactions; everything else falls back to MWA.
- **Seeker Genesis Token** (`@solana-mobile/skr-genesis-token`) — verified server-side; one SGT mint unlocks Pro for one account.
- **SKR** — Pro can be paid in SKR, amount computed from the CoinGecko price, transfer verified on-chain.
- **`.skr` domains** (`@solana-mobile/skr-domain`) — shown instead of raw addresses.
- Native Android only: push channels, home-screen widget, camera scanner.

## Try it (2 minutes, works with an empty Fake Wallet)

1. Install the APK from the [GitHub Release](https://github.com/heyyAzamat/tailguard/releases/latest) on an Android 8+ device or emulator, plus a wallet (for testing: [Fake Wallet](https://github.com/solana-mobile/mobile-wallet-adapter/tree/main/android/fakewallet)).
2. **Connect wallet & sign in** → approve Sign-In With Solana in the wallet (no transaction, no fee). Allow notifications.
3. Empty portfolio? Tap **Watch sample wallet**: real mainnet holdings with TailGuard Scores. Open any token for the score breakdown, chart and holders.
4. **Guards** tab → **Test alert**. A rug alert arrives as a push notification. Tap it: the exit screen shows the Jupiter route checked against the CoinGecko price (a preview, since the wallet holds nothing).
5. **Scan** → paste `8Yt8jQvS9gdHzBDjB3CvYNhze8vaTuJoPgtmWiUJoUSD`: a fake "USDT" spelled with Armenian and Greek letters, caught as a copycat.
6. Any token screen → **Guard** → pick a signal → **Set guard**. Guards are checked server-side (every 5 min on Free, every minute on Pro) and fire real push alerts.

Website, privacy policy and terms: <https://tailguard.tailguard-worker.workers.dev>

## Architecture

```
Android app (Expo, React Native)  ──HTTPS──▶  Cloudflare Worker (Hono, TS)  ──▶  CoinGecko Pro API
  MWA / Seeker Connect, push, widget             D1 + KV, cron every minute        Solana RPC (Helius)
                                                 Expo Push → FCM                   Jupiter Swap API
```

- `app/` — Expo app (expo-router)
- `worker/` — backend API + guards engine
- `shared/api.ts` — API contract shared by both

## Run locally

```bash
# backend
cd worker && npm i && cp .dev.vars.example .dev.vars   # fill in keys
npm run db:local && npx wrangler dev --port 8787 --ip 0.0.0.0

# app (Android emulator reaches the host at 10.0.2.2)
cd app && npm i && cp .env.example .env               # EXPO_PUBLIC_API_URL=http://10.0.2.2:8787
npx expo run:android
```

Env templates: [`worker/.dev.vars.example`](worker/.dev.vars.example), [`app/.env.example`](app/.env.example).
Push notifications need your own Firebase `app/google-services.json` (not committed).

Release APK: `cd app && npx expo prebuild -p android && cd android && ./gradlew assembleRelease`.
It is signed with the key from `~/.tailguard-signing/signing.properties` (or the path in `TAILGUARD_SIGNING_PROPS`):
`TAILGUARD_STORE_FILE`, `TAILGUARD_STORE_PASSWORD`, `TAILGUARD_KEY_ALIAS`, `TAILGUARD_KEY_PASSWORD`.
Without that file the release build falls back to the debug key ([`app/plugins/withReleaseSigning.js`](app/plugins/withReleaseSigning.js)).

## License

[Apache-2.0](LICENSE)
