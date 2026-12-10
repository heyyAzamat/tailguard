export function usd(n: number | null | undefined, opts: { compact?: boolean; sign?: boolean } = {}): string {
  if (n == null || !Number.isFinite(n)) return '—'
  const sign = opts.sign && n > 0 ? '+' : ''
  const abs = Math.abs(n)
  if (opts.compact && abs >= 1000) {
    const units = [
      [1e12, 'T'],
      [1e9, 'B'],
      [1e6, 'M'],
      [1e3, 'k'],
    ] as const
    for (const [v, s] of units) if (abs >= v) return `${sign}${n < 0 ? '−' : ''}$${(abs / v).toFixed(abs / v >= 100 ? 0 : 1)}${s}`
  }
  const digits = abs >= 1 ? 2 : abs >= 0.01 ? 4 : 8
  return `${sign}${n < 0 ? '−' : ''}$${abs.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: abs >= 1 ? 2 : 0 })}`
}

/** Token prices: handles sub-cent long-tail prices like $0.0₅123 */
export function price(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—'
  if (n >= 0.01) return usd(n)
  if (n === 0) return '$0'
  const s = n.toFixed(20)
  const m = s.match(/^0\.(0+)(\d{1,4})/)
  if (!m) return `$${n.toPrecision(3)}`
  const zeros = m[1].length
  if (zeros < 4) return `$${n.toPrecision(3)}`
  const sub = String(zeros)
    .split('')
    .map((d) => '₀₁₂₃₄₅₆₇₈₉'[Number(d)])
    .join('')
  return `$0.0${sub}${m[2]}`
}

export function pct(n: number | null | undefined, digits = 1): string {
  if (n == null || !Number.isFinite(n)) return '—'
  return `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(digits)}%`
}

export function amount(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`
  if (n >= 1e3) return `${(n / 1e3).toFixed(2)}k`
  return n.toLocaleString('en-US', { maximumFractionDigits: n >= 1 ? 2 : 6 })
}

export function short(a: string, n = 4) {
  return a.length <= n * 2 + 1 ? a : `${a.slice(0, n)}…${a.slice(-n)}`
}

export function ago(ts: number | string): string {
  const t = typeof ts === 'string' ? Date.parse(ts) : ts
  const s = Math.max(0, (Date.now() - t) / 1000)
  if (s < 60) return `${Math.floor(s)}s ago`
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}
