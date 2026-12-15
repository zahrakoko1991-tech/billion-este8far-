-- 001_init.sql — BILLION ESTE8FAR foundational schema
-- Non-destructive: every statement is IF NOT EXISTS / INSERT OR IGNORE,
-- so re-running against an existing database never drops or rewrites data.
-- Applied inside a transaction by scripts/migrate.mjs; do NOT add BEGIN/COMMIT here.

CREATE TABLE IF NOT EXISTS schema_migrations (
  version    TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

-- ─────────────────────────────────────────────────────────────
-- Users (device-local identity; no passwords, no external auth)
-- privacy_mode: 0 = anonymous, 1 = nickname, 2 = full display name
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
  id              TEXT PRIMARY KEY,
  display_name    TEXT NOT NULL DEFAULT '',
  nickname        TEXT NOT NULL DEFAULT '',
  privacy_mode    INTEGER NOT NULL DEFAULT 0
                  CHECK (privacy_mode BETWEEN 0 AND 2),
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);

-- ─────────────────────────────────────────────────────────────
-- The single source of truth for every count in the product.
-- `id` is a client-generated UUID = the idempotency key: re-sending
-- the same transaction (retry, duplicate flush) is a no-op thanks to
-- INSERT OR IGNORE, so taps are never double-counted or lost.
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS transactions (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  amount      INTEGER NOT NULL CHECK (amount >= 1 AND amount <= 500),
  source      TEXT NOT NULL DEFAULT 'counter'
              CHECK (source IN ('counter', 'sebha', 'import')),
  dhikr       TEXT NOT NULL DEFAULT '',
  group_id    TEXT,
  created_at  INTEGER NOT NULL,   -- client epoch ms (when the tap happened)
  received_at INTEGER NOT NULL    -- server epoch ms (when we persisted it)
);

CREATE INDEX IF NOT EXISTS idx_tx_user_time ON transactions (user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_tx_time       ON transactions (created_at);
CREATE INDEX IF NOT EXISTS idx_tx_group      ON transactions (group_id);

-- ─────────────────────────────────────────────────────────────
-- Private groups (family & friends) joined via invite code
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS groups (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  goal        INTEGER NOT NULL DEFAULT 1000000 CHECK (goal >= 1),
  invite_code TEXT NOT NULL UNIQUE,
  created_by  TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS group_members (
  group_id TEXT NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
  user_id  TEXT NOT NULL,
  role     TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (group_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_members_user ON group_members (user_id);

-- ─────────────────────────────────────────────────────────────
-- Key/value settings (prefs JSON, active group, community goal…)
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS settings (
  user_id    TEXT NOT NULL,
  key        TEXT NOT NULL,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, key)
);

-- Global 1 Billion Istighfar goal (immutable constant, seeded once).
INSERT OR IGNORE INTO settings (user_id, key, value, updated_at)
VALUES ('__global__', 'community_goal', '1000000000', strftime('%s', 'now') * 1000);
