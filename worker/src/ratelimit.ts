// Per-IP rate limiting via the Workers Rate Limiting API (no KV writes; KV free tier = 1k writes/day).
// Falls back to an in-isolate fixed window when the binding is absent (local dev / tests).

import type { Env } from './env'

type Bucket = 'general' | 'auth'

const LIMITS: Record<Bucket, number> = { general: 120, auth: 10 }
const windows = new Map<string, { start: number; count: number }>()

export async function allow(env: Env, bucket: Bucket, ip: string, now = Date.now()): Promise<boolean> {
  const binding = bucket === 'auth' ? env.RL_AUTH : env.RL_GENERAL
  if (binding) {
    try {
      return (await binding.limit({ key: `${bucket}:${ip}` })).success
    } catch {
      // fall through to the local window rather than failing open/closed on binding errors
    }
  }
  const key = `${bucket}:${ip}`
  const w = windows.get(key)
  if (!w || now - w.start >= 60_000) {
    if (windows.size > 5000) windows.clear()
    windows.set(key, { start: now, count: 1 })
    return true
  }
  w.count++
  return w.count <= LIMITS[bucket]
}

export function resetLocalRateLimits() {
  windows.clear()
}

export const PUSH_TEST_PER_HOUR = 3

/** /push/test: 3 per hour per wallet, tracked in D1. Returns false when over the limit. */
export async function allowPushTest(db: D1Database, wallet: string, now = Date.now()): Promise<boolean> {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM push_tests WHERE wallet = ? AND at > ?').bind(wallet, now - 3_600_000).first<{ n: number }>()
  if ((row?.n ?? 0) >= PUSH_TEST_PER_HOUR) return false
  await db.prepare('INSERT INTO push_tests (wallet, at) VALUES (?, ?)').bind(wallet, now).run()
  return true
}
