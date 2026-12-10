// Public config only. NO secrets ever live in the app — CoinGecko / RPC keys stay in the worker.
export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? 'http://10.0.2.2:8787').replace(/\/$/, '')

/** Public https site of the app (MWA / Seeker Connect identity must be https). */
export const APP_URL = process.env.EXPO_PUBLIC_APP_URL ?? 'https://tailguard.tailguard-worker.workers.dev'

export const APP_IDENTITY = { name: 'TailGuard', uri: APP_URL, icon: 'icon.png' } as const

/** All prices & signing happen on mainnet: CoinGecko data describes mainnet. */
export const CHAIN = 'solana:mainnet' as const
export const RPC_PROXY_URL = `${API_URL}/rpc`

/** Public sample wallet with long-tail tokens — lets judges with an empty Fake Wallet see real data. */
export const SAMPLE_WALLETS: { label: string; address: string }[] = [
  // TODO(day1): pick a public wallet that holds several long-tail SPL tokens (verify via /portfolio)
  { label: 'Memecoin degen', address: '5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9' },
]

export const LINKS = {
  coingeckoApi: 'https://www.coingecko.com/en/api?utm_source=tailguard&utm_medium=referral',
  geckoterminal: 'https://www.geckoterminal.com/?utm_source=tailguard&utm_medium=referral',
  solscanTx: (sig: string) => `https://solscan.io/tx/${sig}`,
  solscanAccount: (a: string) => `https://solscan.io/account/${a}`,
  privacy: `${APP_URL}/privacy`,
  terms: `${APP_URL}/terms`,
}
