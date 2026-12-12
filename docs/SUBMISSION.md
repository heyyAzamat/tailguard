# TailGuard — hackathon submission text

Ready to paste into the Long Tail hackathon form (track **Seeker Mobile Apps**).

## Project name
TailGuard

## One-liner
A pocket bodyguard for long-tail Solana tokens: it watches the small caps in your wallet, pushes an alert the minute a rug signal appears, and gets you out to USDC in two taps with the swap price checked against CoinGecko.

## Links
- APK (GitHub Release v1.0.0): https://github.com/heyyAzamat/tailguard/releases/latest
- Code: https://github.com/heyyAzamat/tailguard (Apache-2.0)
- Website, privacy, terms: https://tailguard.tailguard-worker.workers.dev
- Demo video: _<link>_

## Problem
Long-tail tokens die fast: liquidity is pulled, a whale dumps, or the mint authority comes back. People who hold these tokens usually find out from a chart hours later, when there is nothing left to sell into. Desktop dashboards don't help on the move. The moment that matters is the first minute, and the device you have in that minute is your phone.

## What we built
A native Android app (Expo / React Native) built from the official Solana Mobile template (`npx solana-mobile@latest create` → `expo-kit-wallet`), with a Cloudflare Worker backend.

1. **Sign-In With Solana** through Mobile Wallet Adapter (any Android wallet, including Fake Wallet), or Seeker Connect on a Seeker. The backend verifies the ed25519 signature.
2. **Portfolio.** Balances and realized / unrealized PnL from CoinGecko's on-chain wallet endpoints. Every token gets a colored **TailGuard Score** badge.
3. **TailGuard Score.** Our own metric built from CoinGecko / GeckoTerminal data: mint and freeze authority, honeypot flags, holder concentration, liquidity, the GT score, and copycat detection. A token that copies a famous ticker or spells it with look-alike letters (`ՍSDΤ` = Armenian *Ս* + Greek *Τ*) on the wrong mint is flagged red. Every factor is shown with its raw value and source.
4. **Guards with push.** `price_move`, `liquidity_drain`, `whale_sell` and `risk_jump` are checked server-side by a cron job (every minute on Pro, every 5 minutes on Free) and delivered as push notifications through Expo → FCM. Critical alerts use a max-importance Android channel that can bypass Do Not Disturb.
5. **Exit / Panic Exit.** Tap the alert and you land on a Jupiter swap to USDC. The quote is checked against the CoinGecko price before the wallet sees it: we warn above 3% and block above 10%. Panic Exit sells every red token with one wallet confirmation (`signAndSendTransactions`).
6. **Scan.** Point the camera at a QR (address, `solana:` URI, Solana Pay link) and get a plain-language risk card before you buy.
7. **Scam-airdrop filter.** Airdropped bags worth more than the token's whole liquidity are marked unsellable and left out of the portfolio total, so a fake "$185M ETH" doesn't inflate your balance.
8. **Home-screen widget** with portfolio value, 24 h change and the number of red tokens.
9. **Seeker extras.** Seeker Genesis Token holders get Pro free (verified server-side, one SGT per account). Pro can be paid in SKR, priced from CoinGecko and verified on-chain. `.skr` names are shown instead of raw addresses.

## Why it only makes sense on a phone
The value is the push and the two-tap exit: an alert that reaches you in your pocket, opens straight into a price-checked swap, and is signed by the wallet on the same device through MWA. The camera scanner, the widget and the Do-Not-Disturb rug alarm are phone-only too.

## How we use the CoinGecko API
All market and on-chain data comes from the CoinGecko Pro API through our backend. The key lives only in the Worker; it is never in the APK or in git.
- `/onchain/wallets/{address}/balances` and `/pnl`: portfolio and PnL.
- `/onchain/networks/solana/tokens/{mint}/info`, `/tokens/{mint}?include=top_pools`, `/tokens/{mint}/pools`, `/tokens/{mint}/top_holders`: score inputs and the token screen.
- `/onchain/networks/solana/pools/multi/{…}`: the `liquidity_drain` guard, 30 pools per call.
- `/onchain/networks/solana/pools/{pool}/ohlcv/hour` and `/trades`: chart and the `whale_sell` guard.
- `/onchain/simple/networks/solana/token_price/{…}`: cron prices, the exit price check against Jupiter, Pro pricing in SKR.
- `/onchain/search/pools`, `/search`, `/simple/price`: search and the SKR price fallback.

Responses are cached (isolate memory → Cache API → KV) and the cron batches calls, so normal load is about 2–4 calls a minute. Every screen and the widget carry CoinGecko / GeckoTerminal attribution.

## How we use Solana Mobile
- Mobile Wallet Adapter (`@wallet-ui/react-native-kit`): connect and Sign-In With Solana in one wallet session; swaps signed and sent with `signAndSendTransactions`.
- Seeker Connect on Seeker devices, with MWA as the fallback.
- Seeker Genesis Token (`@solana-mobile/skr-genesis-token`) unlocks Pro.
- SKR as a payment option for Pro.
- `.skr` domains (`@solana-mobile/skr-domain`).
- Release APK signed with our own release key, Digital Asset Links on our domain, website with privacy policy and terms: ready for the dApp Store.

## Try it in 2 minutes (works with an empty Fake Wallet)
1. Install the APK and a wallet (Fake Wallet works).
2. Connect wallet & sign in → approve Sign-In With Solana.
3. Empty portfolio? Tap **Watch sample wallet** to see real mainnet holdings with scores.
4. Guards → **Test alert** → tap the push → exit screen with the Jupiter quote checked against CoinGecko.
5. Scan → paste `8Yt8jQvS9gdHzBDjB3CvYNhze8vaTuJoPgtmWiUJoUSD` → a fake "USDT" caught as a copycat.

## Tech
Expo / React Native (expo-router), `@solana/kit`, Mobile Wallet Adapter, Expo Push + FCM, Android widget. Backend: Cloudflare Worker (Hono, TypeScript), D1 + KV, cron every minute, Helius RPC, Jupiter Swap API. 78 backend tests.

## Limitations (we say them up front)
The real mainnet swap and the Pro payment are built on Jupiter and on-chain transfer checks, but in the demo we show them as previews (the demo wallet holds no funds). `.skr` name display could not be checked against a wallet with a known primary name. The score is a heuristic built from live data, not a trained model, and every factor is shown so the user can judge it.

## Team
heyyAzamat
