import { RPC_PROXY_URL } from './config'

type Status = { confirmationStatus?: 'processed' | 'confirmed' | 'finalized'; err: unknown } | null

/** Polls signature statuses until all are confirmed (or failed / timeout). */
export async function confirmSignatures(sigs: string[], timeoutMs = 60_000): Promise<Record<string, 'confirmed' | 'failed' | 'pending'>> {
  const out: Record<string, 'confirmed' | 'failed' | 'pending'> = Object.fromEntries(sigs.map((s) => [s, 'pending']))
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const pending = sigs.filter((s) => out[s] === 'pending')
    if (pending.length === 0) break
    try {
      const res = await fetch(RPC_PROXY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getSignatureStatuses', params: [pending, { searchTransactionHistory: false }] }),
      })
      const json = (await res.json()) as { result?: { value: Status[] } }
      json.result?.value.forEach((st, i) => {
        if (!st) return
        if (st.err) out[pending[i]] = 'failed'
        else if (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized') out[pending[i]] = 'confirmed'
      })
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 1500))
  }
  return out
}

/** ui amount → raw base units as string, floor, without float drift for typical sizes. */
export function toRaw(ui: number, decimals: number): string {
  const [i, f = ''] = ui.toFixed(Math.min(decimals, 12)).split('.')
  const raw = BigInt(i + (f + '0'.repeat(decimals)).slice(0, decimals))
  return raw.toString()
}
