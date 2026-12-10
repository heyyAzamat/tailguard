-- TailGuard D1 schema. Idempotent: safe to re-run.
-- Tier is derived, not stored: pro if pro_until > now, else genesis if sgt_mint is bound, else free.

CREATE TABLE IF NOT EXISTS users (
  wallet      TEXT PRIMARY KEY,
  created_at  INTEGER NOT NULL,
  sgt_mint    TEXT UNIQUE,
  pro_until   INTEGER,
  skr_name    TEXT
);

-- Session tokens are stored as SHA-256 hashes only.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,
  wallet      TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS nonces (
  nonce       TEXT PRIMARY KEY,
  address     TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  used        INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_nonces_expires ON nonces(expires_at);

CREATE TABLE IF NOT EXISTS push_tokens (
  token        TEXT PRIMARY KEY,
  wallet       TEXT NOT NULL,
  device_name  TEXT,
  updated_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_push_wallet ON push_tokens(wallet);

CREATE TABLE IF NOT EXISTS guards (
  id                  TEXT PRIMARY KEY,
  wallet              TEXT NOT NULL,
  mint                TEXT NOT NULL,
  pool                TEXT,
  symbol              TEXT NOT NULL,
  image_url           TEXT,
  type                TEXT NOT NULL CHECK (type IN ('price_move','liquidity_drain','whale_sell','risk_jump')),
  params              TEXT NOT NULL,              -- JSON GuardParams
  baseline            TEXT NOT NULL,              -- JSON {priceUsd, reserveUsd, score, at}
  enabled             INTEGER NOT NULL DEFAULT 1,
  alarm               INTEGER NOT NULL DEFAULT 0,
  cooldown_s          INTEGER NOT NULL DEFAULT 1800,
  last_fired_at       INTEGER,
  last_checked_at     INTEGER,
  last_trade_at       INTEGER,                    -- whale_sell: newest trade already seen (unix ms)
  last_score          INTEGER,                    -- risk_jump: score at previous check
  created_at          INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_guards_wallet ON guards(wallet);
CREATE INDEX IF NOT EXISTS idx_guards_enabled ON guards(enabled);

CREATE TABLE IF NOT EXISTS events (
  id          TEXT PRIMARY KEY,
  guard_id    TEXT NOT NULL,
  wallet      TEXT NOT NULL,
  mint        TEXT NOT NULL,
  symbol      TEXT NOT NULL,
  type        TEXT NOT NULL,
  severity    TEXT NOT NULL,
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  data        TEXT NOT NULL,                      -- JSON
  is_test     INTEGER NOT NULL DEFAULT 0,
  fired_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_wallet ON events(wallet, fired_at);
CREATE INDEX IF NOT EXISTS idx_events_fired ON events(fired_at);

-- Cached TailGuard Score per mint (shared by API and cron; recomputed at most every 15 min).
CREATE TABLE IF NOT EXISTS mint_scores (
  mint         TEXT PRIMARY KEY,
  score        INTEGER NOT NULL,
  score_json   TEXT NOT NULL,
  top_pool     TEXT,
  computed_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
  signature   TEXT PRIMARY KEY,
  wallet      TEXT NOT NULL,
  mint        TEXT NOT NULL,
  amount      TEXT NOT NULL,
  at          INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS pro_quotes (
  wallet      TEXT NOT NULL,
  mint        TEXT NOT NULL,
  amount_raw  TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pro_quotes ON pro_quotes(wallet, mint, created_at);

CREATE TABLE IF NOT EXISTS exits (
  signature   TEXT PRIMARY KEY,
  wallet      TEXT NOT NULL,
  mints       TEXT NOT NULL,
  at          INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS push_tests (
  wallet      TEXT NOT NULL,
  at          INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_push_tests ON push_tests(wallet, at);

CREATE TABLE IF NOT EXISTS name_cache (
  wallet      TEXT PRIMARY KEY,
  skr_name    TEXT,
  at          INTEGER NOT NULL
);
