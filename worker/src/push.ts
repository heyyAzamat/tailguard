// Expo Push API client. https://docs.expo.dev/push-notifications/sending-notifications/

import type { PushData, Severity } from '../../shared/api'
import type { Env } from './env'
import { chunk, isRecord } from './util'

const EXPO_URL = 'https://exp.host/--/api/v2/push/send'
const TOKEN_RE = /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,}\]$/

export function isExpoPushToken(t: unknown): t is string {
  return typeof t === 'string' && TOKEN_RE.test(t)
}

export type PushMessage = {
  to: string
  title: string
  body: string
  data: PushData
  sound: 'default'
  priority: 'high'
  channelId: 'guards' | 'rug-alarm'
  categoryId: 'guard-alert'
  ttl: number
}

export function buildMessage(to: string, n: { title: string; body: string; data: PushData; severity: Severity; alarm: boolean }): PushMessage {
  return {
    to,
    title: n.title,
    body: n.body,
    data: n.data,
    sound: 'default',
    priority: 'high',
    channelId: n.severity === 'critical' && n.alarm ? 'rug-alarm' : 'guards',
    categoryId: 'guard-alert',
    ttl: 3600,
  }
}

export type PushResult = { sent: number; failed: number; invalidTokens: string[] }

/** Sends in batches of 100; reports tokens Expo says are no longer registered. */
export async function sendPush(
  env: Pick<Env, 'EXPO_ACCESS_TOKEN'>,
  messages: PushMessage[],
  f: typeof fetch = (i, init) => fetch(i, init),
): Promise<PushResult> {
  const result: PushResult = { sent: 0, failed: 0, invalidTokens: [] }
  for (const batch of chunk(messages, 100)) {
    const headers: Record<string, string> = { accept: 'application/json', 'content-type': 'application/json' }
    if (env.EXPO_ACCESS_TOKEN) headers.authorization = `Bearer ${env.EXPO_ACCESS_TOKEN}`
    let body: unknown
    try {
      const res = await f(EXPO_URL, { method: 'POST', headers, body: JSON.stringify(batch), signal: AbortSignal.timeout(10_000) })
      body = await res.json().catch(() => null)
      if (!res.ok && !isRecord(body)) {
        result.failed += batch.length
        continue
      }
    } catch {
      result.failed += batch.length
      continue
    }
    const tickets = isRecord(body) && Array.isArray(body.data) ? body.data : []
    batch.forEach((msg, i) => {
      const t = tickets[i]
      if (isRecord(t) && t.status === 'ok') return void result.sent++
      result.failed++
      const details = isRecord(t) && isRecord(t.details) ? t.details : {}
      if (details.error === 'DeviceNotRegistered' && !result.invalidTokens.includes(msg.to)) result.invalidTokens.push(msg.to)
    })
  }
  return result
}

export async function pushTokensFor(db: D1Database, wallets: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  const unique = [...new Set(wallets)]
  for (const part of chunk(unique, 90)) {
    const rows = await db
      .prepare(`SELECT token, wallet FROM push_tokens WHERE wallet IN (${part.map(() => '?').join(',')})`)
      .bind(...part)
      .all<{ token: string; wallet: string }>()
    for (const r of rows.results) out.set(r.wallet, [...(out.get(r.wallet) ?? []), r.token])
  }
  return out
}

export async function deleteTokens(db: D1Database, tokens: string[]) {
  if (!tokens.length) return
  await db.batch(tokens.map((t) => db.prepare('DELETE FROM push_tokens WHERE token = ?').bind(t)))
}

export function exitUrl(mint: string, reason: string, eventId: string): string {
  return `tailguard://exit/${mint}?reason=${encodeURIComponent(reason)}&event=${encodeURIComponent(eventId)}`
}
