// Well-known Solana mints. Used for two things:
//  1. impersonation: a token whose symbol looks like a famous ticker (after folding look-alike
//     letters, e.g. Armenian "Ս" or Greek "Τ") but whose mint is not the real one is a spoof;
//  2. regulated issuers: USDC/USDT etc. keep mint + freeze authority on purpose, so those two
//     factors are shown with the issuer's name instead of being scored as a rug risk.

/** ticker -> real mint(s) */
export const CANONICAL: Record<string, string[]> = {
  USDC: ['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'],
  USDT: ['Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'],
  PYUSD: ['2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo'],
  SOL: ['So11111111111111111111111111111111111111112'],
  WSOL: ['So11111111111111111111111111111111111111112'],
  ETH: ['7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs'],
  WETH: ['7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs'],
  WBTC: ['3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh'],
  CBBTC: ['cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij'],
  JUP: ['JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN'],
  BONK: ['DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'],
  JTO: ['jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL'],
  PYTH: ['HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3'],
  WIF: ['EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm'],
  RAY: ['4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R'],
}

/** mint -> issuer that holds mint/freeze authority by design */
export const REGULATED_ISSUER: Record<string, string> = {
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: 'Circle',
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: 'Tether',
  '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo': 'Paxos',
}

// Look-alike letters seen in spoofed tickers -> Latin.
const CONFUSABLE: Record<string, string> = {
  // Cyrillic
  А: 'A', В: 'B', С: 'C', Е: 'E', Н: 'H', І: 'I', Ј: 'J', К: 'K', М: 'M', О: 'O', Р: 'P', Ѕ: 'S', Т: 'T', Х: 'X', У: 'Y',
  а: 'A', с: 'C', е: 'E', і: 'I', ј: 'J', о: 'O', р: 'P', ѕ: 'S', х: 'X', у: 'Y',
  // Greek
  Α: 'A', Β: 'B', Ε: 'E', Ζ: 'Z', Η: 'H', Ι: 'I', Κ: 'K', Μ: 'M', Ν: 'N', Ο: 'O', Ρ: 'P', Τ: 'T', Υ: 'Y', Χ: 'X',
  ο: 'O', ν: 'V', τ: 'T',
  // Armenian
  Ս: 'U', ս: 'U', Տ: 'S', Օ: 'O', օ: 'O', Ց: 'G', Ւ: 'L',
  // misc
  '0': 'O', '$': 'S',
}

/** Uppercase Latin skeleton of a ticker: fold width/accents (NFKD) and look-alike letters. */
export function skeleton(symbol: string): string {
  let out = ''
  for (const ch of symbol.normalize('NFKD')) {
    if (/\p{M}/u.test(ch)) continue // combining marks
    out += CONFUSABLE[ch] ?? ch.toUpperCase()
  }
  return out.replace(/[\s._-]/g, '')
}

/** The famous ticker this token pretends to be, or null. */
export function impersonates(symbol: string | null | undefined, mint: string): string | null {
  if (!symbol) return null
  // the plain digit 0 is a legit character in many tickers; only fold it when other look-alikes are present
  const exotic = /[^\x20-\x7e]/.test(symbol)
  const sk = exotic ? skeleton(symbol) : symbol.toUpperCase().replace(/[\s._-]/g, '')
  const real = CANONICAL[sk]
  return real && !real.includes(mint) ? sk : null
}
