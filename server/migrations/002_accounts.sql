-- Accounts and sessions.
-- An account is a login (email + password) bound to a server-created user
-- identity (users.id). Client-provided device IDs are never bound as account
-- ownership proof; historical anonymous identities remain isolated.
--
-- Secrets: passwords are stored only as scrypt hashes; session tokens are
-- stored only as SHA-256 hashes. Plaintext of either never reaches the disk.

CREATE TABLE IF NOT EXISTS accounts (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL UNIQUE REFERENCES users(id),
  email          TEXT NOT NULL UNIQUE,            -- stored lower-cased
  password_hash  TEXT NOT NULL,                   -- scrypt$N$r$p$salt$hash
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  disabled_at    INTEGER                          -- set by admins only (future)
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash     TEXT PRIMARY KEY,                -- sha256 of the bearer token
  account_id     TEXT NOT NULL REFERENCES accounts(id),
  created_at     INTEGER NOT NULL,
  last_seen_at   INTEGER NOT NULL,
  expires_at     INTEGER NOT NULL,
  revoked_at     INTEGER,
  user_agent     TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_sessions_account ON sessions (account_id);
