// Extracts a Solana address from anything a user might scan or paste:
// raw base58, solana: URIs (Solana Pay, incl. spl-token=), and links from explorers/DEX screeners.
const B58 = /[1-9A-HJ-NP-Za-km-z]{32,44}/

export type ParsedScan = { address: string; hint: 'token' | 'wallet' | 'pool' | 'unknown'; raw: string }

export function isAddress(s: string) {
  return new RegExp(`^${B58.source}$`).test(s)
}

export function parseScan(input: string): ParsedScan | null {
  const raw = input.trim()
  if (!raw) return null
  if (isAddress(raw)) return { address: raw, hint: 'unknown', raw }

  if (raw.toLowerCase().startsWith('solana:')) {
    try {
      const u = new URL(raw.replace(/^solana:/i, 'solana://x/'))
      const splToken = u.searchParams.get('spl-token')
      if (splToken && isAddress(splToken)) return { address: splToken, hint: 'token', raw }
      const recipient = u.pathname.replace(/^\//, '')
      if (isAddress(recipient)) return { address: recipient, hint: 'wallet', raw }
    } catch {
      /* fallthrough */
    }
  }

  try {
    const u = new URL(raw)
    const host = u.hostname.replace(/^www\./, '')
    const parts = u.pathname.split('/').filter(Boolean)
    const last = parts.find((p) => isAddress(p)) ?? [...u.searchParams.values()].find(isAddress)
    if (last) {
      let hint: ParsedScan['hint'] = 'unknown'
      if (/\/(token|coin|tokens)\//.test(u.pathname) || host === 'pump.fun' || host === 'jup.ag') hint = 'token'
      else if (/\/(account|address|wallet|portfolio)\//.test(u.pathname)) hint = 'wallet'
      else if (/\/pools?\//.test(u.pathname) || host === 'dexscreener.com') hint = 'pool'
      return { address: last, hint, raw }
    }
  } catch {
    /* not a URL */
  }

  const m = raw.match(B58)
  return m ? { address: m[0], hint: 'unknown', raw } : null
}
