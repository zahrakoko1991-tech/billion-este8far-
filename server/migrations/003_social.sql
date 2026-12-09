-- Friends, blocks, group visibility and roles, membership requests, invitations,
-- and an audit log.
--
-- Existing contributions (transactions) are NOT modified by this migration.
-- Existing groups keep their invite codes. Their visibility defaults to
-- 'private', the safe choice: nothing becomes publicly joinable by accident.

-- Groups: visibility, description, soft delete (contributions keep their group_id).
ALTER TABLE groups ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private'
  CHECK (visibility IN ('public', 'private'));
ALTER TABLE groups ADD COLUMN description TEXT NOT NULL DEFAULT '';
-- join_mode: 'open' = a valid code or a public join adds the member at once;
-- 'approval' = joining creates a request that an owner or admin decides.
ALTER TABLE groups ADD COLUMN join_mode TEXT NOT NULL DEFAULT 'open'
  CHECK (join_mode IN ('open', 'approval'));
ALTER TABLE groups ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE groups ADD COLUMN deleted_at INTEGER;

-- Members: add the 'admin' role. SQLite cannot alter a CHECK constraint, so the
-- table is rebuilt. Nothing references group_members, so this is safe, and the
-- rows are copied as they are.
CREATE TABLE group_members_v2 (
  group_id  TEXT NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
  user_id   TEXT NOT NULL,
  role      TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (group_id, user_id)
);
INSERT INTO group_members_v2 (group_id, user_id, role, joined_at)
  SELECT group_id, user_id, role, joined_at FROM group_members;
DROP TABLE group_members;
ALTER TABLE group_members_v2 RENAME TO group_members;
CREATE INDEX IF NOT EXISTS idx_group_members_user ON group_members (user_id);

-- Users: a shareable friend code (generated per account, unique when set).
ALTER TABLE users ADD COLUMN friend_code TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_friend_code ON users (friend_code)
  WHERE friend_code IS NOT NULL;

-- Friendships. One row per pair; user_a < user_b. A pending row records who asked.
CREATE TABLE IF NOT EXISTS friendships (
  user_a       TEXT NOT NULL,
  user_b       TEXT NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('pending', 'accepted')),
  requested_by TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  PRIMARY KEY (user_a, user_b),
  CHECK (user_a < user_b),
  CHECK (requested_by = user_a OR requested_by = user_b)
);
CREATE INDEX IF NOT EXISTS idx_friendships_b ON friendships (user_b);

-- Blocks. Directional: A blocks B does not tell B. The blocker is never exposed.
CREATE TABLE IF NOT EXISTS blocks (
  blocker_id TEXT NOT NULL,
  blocked_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);
CREATE INDEX IF NOT EXISTS idx_blocks_blocked ON blocks (blocked_id);

-- Membership requests to private groups.
CREATE TABLE IF NOT EXISTS group_requests (
  id         TEXT PRIMARY KEY,
  group_id   TEXT NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL,
  status     TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at INTEGER NOT NULL,
  decided_at INTEGER,
  decided_by TEXT
);
-- At most one pending request per (group, user). Concurrent duplicates fail here.
CREATE UNIQUE INDEX IF NOT EXISTS idx_group_requests_pending
  ON group_requests (group_id, user_id) WHERE status = 'pending';

-- Invitations from a member to a friend, to a private group.
CREATE TABLE IF NOT EXISTS group_invites (
  id              TEXT PRIMARY KEY,
  group_id        TEXT NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
  invited_user_id TEXT NOT NULL,
  invited_by      TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'declined', 'revoked')),
  created_at      INTEGER NOT NULL,
  decided_at      INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_group_invites_pending
  ON group_invites (group_id, invited_user_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_group_invites_user ON group_invites (invited_user_id);

-- Audit trail for every change that affects another person's access or data.
CREATE TABLE IF NOT EXISTS audit_log (
  id         TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  actor_id   TEXT,
  action     TEXT NOT NULL,
  group_id   TEXT,
  target_id  TEXT,
  detail     TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_audit_group ON audit_log (group_id, created_at);
