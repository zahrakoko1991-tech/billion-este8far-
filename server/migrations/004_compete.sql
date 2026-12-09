-- Competitions, rankings support, anti-fraud flags, in-app notifications, admin.
--
-- Competitions rank by contribution TOTALS inside a time window. There is no
-- reward, prize, or money column anywhere in this schema: competitions cannot
-- sell Istighfar and cannot link any reward to religious merit. Real-money
-- prizes stay disabled until a funder and an Egyptian legal review exist.

-- Admins are granted by a local script (scripts/make-admin.mjs), never by the API.
ALTER TABLE accounts ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1));

-- Set by anti-fraud (automatically after repeated flags) or by an admin. A held
-- user keeps their contributions and totals; they are only left out of rankings.
ALTER TABLE users ADD COLUMN ranking_hold INTEGER NOT NULL DEFAULT 0 CHECK (ranking_hold IN (0, 1));

CREATE TABLE IF NOT EXISTS competitions (
  id          TEXT PRIMARY KEY,
  scope       TEXT NOT NULL CHECK (scope IN ('global', 'group')),
  group_id    TEXT REFERENCES groups (id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  starts_at   INTEGER NOT NULL,
  ends_at     INTEGER NOT NULL,
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  created_by  TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  CHECK (ends_at > starts_at),
  CHECK ((scope = 'group' AND group_id IS NOT NULL) OR (scope = 'global' AND group_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_competitions_group ON competitions (group_id);
CREATE INDEX IF NOT EXISTS idx_competitions_window ON competitions (status, ends_at);

CREATE TABLE IF NOT EXISTS competition_entries (
  competition_id TEXT NOT NULL REFERENCES competitions (id) ON DELETE CASCADE,
  user_id        TEXT NOT NULL,
  joined_at      INTEGER NOT NULL,
  PRIMARY KEY (competition_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_entries_user ON competition_entries (user_id);

CREATE TABLE IF NOT EXISTS fraud_flags (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('future_timestamp', 'burst_per_minute', 'daily_volume')),
  detail      TEXT NOT NULL DEFAULT '{}',
  created_at  INTEGER NOT NULL,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed', 'confirmed')),
  reviewed_by TEXT,
  reviewed_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_flags_status ON fraud_flags (status, created_at);
CREATE INDEX IF NOT EXISTS idx_flags_user ON fraud_flags (user_id, created_at);

-- In-app notifications. `data` is a small JSON object restricted by the server to
-- an allowlist of keys. It never carries invite codes or other secrets.
CREATE TABLE IF NOT EXISTS notifications (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  kind       TEXT NOT NULL,
  data       TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  read_at    INTEGER
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications (user_id, created_at);
