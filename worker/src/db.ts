// D1 access for users, sessions, tiers.

import { TIER_LIMITS, type Me, type Tier } from '../../shared/api'
import { base64UrlEncode, randomBytes, sha256Hex } from './util'

export const SESSION_TTL_MS = 30 * 86_400_000

export type UserRow = {
  wallet: string
  created_at: number
  sgt_mint: string | null
  pro_until: number | null
  skr_name: string | null
}

export function tierOf(u: Pick<UserRow, 'sgt_mint' | 'pro_until'> | null, now = Date.now()): Tier {
  if (!u) return 'free'
  if (u.pro_until && u.pro_until > now) return 'pro'
  if (u.sgt_mint) return 'genesis'
  return 'free'
}

export async function getUser(db: D1Database, wallet: string): Promise<UserRow | null> {
  return db.prepare('SELECT * FROM users WHERE wallet = ?').bind(wallet).first<UserRow>()
}

export async function ensureUser(db: D1Database, wallet: string, now = Date.now()): Promise<UserRow> {
  await db.prepare('INSERT INTO users (wallet, created_at) VALUES (?, ?) ON CONFLICT(wallet) DO NOTHING').bind(wallet, now).run()
  return (await getUser(db, wallet))!
}

export async function buildMe(db: D1Database, wallet: string, now = Date.now()): Promise<Me> {
  const [user, count] = await Promise.all([
    getUser(db, wallet),
    db.prepare('SELECT COUNT(*) AS n FROM guards WHERE wallet = ?').bind(wallet).first<{ n: number }>(),
  ])
  const tier = tierOf(user, now)
  return {
    wallet,
    tier,
    proUntil: user?.pro_until && user.pro_until > now ? user.pro_until : null,
    sgtMint: user?.sgt_mint ?? null,
    skrName: user?.skr_name ?? null,
    guardLimit: TIER_LIMITS[tier].guards,
    guardCount: count?.n ?? 0,
    checkIntervalSec: TIER_LIMITS[tier].intervalSec,
  }
}

export async function createSession(db: D1Database, wallet: string, now = Date.now()): Promise<{ token: string; expiresAt: number }> {
  const token = base64UrlEncode(randomBytes(32))
  const expiresAt = now + SESSION_TTL_MS
  await db
    .prepare('INSERT INTO sessions (token_hash, wallet, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(await sha256Hex(token), wallet, now, expiresAt)
    .run()
  return { token, expiresAt }
}

export async function sessionWallet(db: D1Database, token: string, now = Date.now()): Promise<string | null> {
  if (!token || token.length > 128) return null
  const row = await db
    .prepare('SELECT wallet, expires_at FROM sessions WHERE token_hash = ?')
    .bind(await sha256Hex(token))
    .first<{ wallet: string; expires_at: number }>()
  if (!row || row.expires_at < now) return null
  return row.wallet
}

/** Housekeeping, run hourly from the cron. */
export async function purgeExpired(db: D1Database, now = Date.now()) {
  await db.batch([
    db.prepare('DELETE FROM nonces WHERE expires_at < ?').bind(now - 3_600_000),
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now),
    db.prepare('DELETE FROM pro_quotes WHERE created_at < ?').bind(now - 86_400_000),
    db.prepare('DELETE FROM push_tests WHERE at < ?').bind(now - 86_400_000),
    db.prepare('DELETE FROM events WHERE fired_at < ?').bind(now - 30 * 86_400_000),
  ])
}
