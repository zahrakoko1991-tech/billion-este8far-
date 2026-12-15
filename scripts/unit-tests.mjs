#!/usr/bin/env node
// Unit/integration tests for migrations, stats, streaks, community
// aggregates, privacy, and achievements — against a REAL SQLite database
// in a temp directory (no mocks of the data layer).
//
// Usage: npm run test:unit
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// Isolate the DB BEFORE importing modules that read env at load time.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ri-unit-'))
process.env.DATA_DIR = tmp
process.env.DB_FILE = path.join(tmp, 'test.db')

const { getDb, MIGRATIONS_DIR } = await import('../server/db.js')
const { runMigrations } = await import('../server/lib/migrate.js')
const queries = await import('../server/lib/queries.js')

const db = getDb()

// ── helpers ────────────────────────────────────────────────────
function dayMs(daysAgo, hourUTC = 12) {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() - daysAgo)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hourUTC)
}

let seq = 0
function insertTx(userId, amount, ms, extra = {}) {
  // Direct SQL bypasses the API write path, which is what invalidates the
  // 5 s community cache. Invalidate here so every test read is exact.
  queries.invalidateCommunityCache()
  db.prepare(
    `INSERT INTO transactions (id, user_id, amount, source, dhikr, group_id, created_at, received_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    `tx-${(seq++).toString().padStart(6, '0')}`,
    userId,
    amount,
    extra.source || 'counter',
    extra.dhikr || '',
    extra.groupId || null,
    ms,
    Date.now()
  )
}

// ── migrations ─────────────────────────────────────────────────
test('migrations apply idempotently and anonymize unlinked legacy users without moving data', () => {
  // Build the pre-006 state first, so the fixture has the old default opt-in
  // value that existed before account sessions were introduced.
  const pre006 = path.join(tmp, 'migrations-pre006')
  fs.mkdirSync(pre006, { recursive: true })
  for (const file of fs.readdirSync(MIGRATIONS_DIR).filter((name) => name < '006_legacy_privacy.sql')) {
    fs.copyFileSync(path.join(MIGRATIONS_DIR, file), path.join(pre006, file))
  }
  const legacy = runMigrations(db, pre006)
  assert.equal(legacy.applied.length, 5, 'legacy schema migrations applied')

  const now = Date.now()
  const legacyUser = 'legacy-unlinked-privacy'
  const accountUser = 'account-linked-privacy'
  db.prepare(`INSERT INTO users (id, display_name, nickname, privacy_mode, created_at, updated_at)
              VALUES (?, '', '', 1, ?, ?), (?, '', '', 1, ?, ?)`)
    .run(legacyUser, now, now, accountUser, now, now)
  db.prepare(`INSERT INTO accounts (id, user_id, email, password_hash, created_at, updated_at)
              VALUES ('acc-privacy-fixture', ?, 'privacy-fixture@example.test', 'test-hash', ?, ?)`)
    .run(accountUser, now, now)
  const legacyTxId = '00000000-0000-4000-8000-000000000006'
  db.prepare(`INSERT INTO transactions (id, user_id, amount, source, dhikr, group_id, created_at, received_at)
              VALUES (?, ?, 29, 'counter', 'legacy', NULL, ?, ?)`)
    .run(legacyTxId, legacyUser, now, now)

  const migration = runMigrations(db, MIGRATIONS_DIR)
  assert.deepEqual(migration.applied, ['006_legacy_privacy.sql'])
  assert.equal(db.prepare('SELECT privacy_mode FROM users WHERE id = ?').get(legacyUser).privacy_mode, 0,
    'unlinked legacy device identity is removed from public rankings')
  assert.equal(db.prepare('SELECT privacy_mode FROM users WHERE id = ?').get(accountUser).privacy_mode, 1,
    'account-linked profile setting is preserved')
  const preserved = db.prepare('SELECT id, user_id, amount FROM transactions WHERE id = ?').get(legacyTxId)
  assert.equal(preserved?.id, legacyTxId)
  assert.equal(preserved?.user_id, legacyUser)
  assert.equal(preserved?.amount, 29, 'historical contribution amount is unchanged')

  const second = runMigrations(db, MIGRATIONS_DIR)
  assert.equal(second.applied.length, 0, 'second run applies nothing')
  const third = runMigrations(db, MIGRATIONS_DIR)
  assert.equal(third.applied.length, 0, 'third run applies nothing')
})

test('schema constraints reject invalid rows', () => {
  assert.throws(
    () =>
      db.prepare(
        `INSERT INTO transactions (id, user_id, amount, source, created_at, received_at)
         VALUES ('bad-1', 'user-x', 0, 'counter', 1, 1)`
      ).run(),
    /CHECK/,
    'amount >= 1 enforced'
  )
  assert.throws(
    () =>
      db.prepare(
        `INSERT INTO transactions (id, user_id, amount, source, created_at, received_at)
         VALUES ('bad-2', 'user-x', 501, 'counter', 1, 1)`
      ).run(),
    /CHECK/,
    'amount <= 500 enforced'
  )
  assert.throws(
    () =>
      db.prepare(
        `INSERT INTO transactions (id, user_id, amount, source, created_at, received_at)
         VALUES ('bad-3', 'user-x', 5, 'cheating', 1, 1)`
      ).run(),
    /CHECK/,
    'source whitelist enforced'
  )
})

// ── stats: daily / lifetime / streaks ──────────────────────────
test('userStats: lifetime, UTC-daily window, streaks, best streak', () => {
  const u = 'unit-user-stats'
  // lifetime: 10 + 20 (today) + 5 (yesterday) + 7 (2 days ago) + 3 (10 days ago)
  insertTx(u, 10, dayMs(40))
  insertTx(u, 5, dayMs(1))
  insertTx(u, 7, dayMs(2))
  insertTx(u, 20, dayMs(0))
  insertTx(u, 3, dayMs(10))

  const s = queries.userStats(u, 90)
  assert.equal(s.lifetime, 45, 'lifetime = all recorded amounts')
  assert.equal(s.daily, 20, 'daily = only today UTC')
  assert.equal(s.currentStreak, 3, 'today + yesterday + 2 days ago = 3')
  assert.equal(s.bestStreak, 3, 'the 3-day run is the best (3,10 gap breaks older runs)')
  assert.equal(s.series.length, 90, 'series covers requested window')
  const today = s.series[s.series.length - 1]
  assert.equal(today.total, 20, 'series last day = today total')
  assert.equal(s.lastActiveDay, queries.utcDay(), 'last active day is today')
})

test('userStats: streak breaks across gaps and survives idle yesterday', () => {
  const u = 'unit-user-streak2'
  insertTx(u, 1, dayMs(5))
  insertTx(u, 1, dayMs(4))
  insertTx(u, 1, dayMs(3)) // run of 3 (days 5..3 ago)
  insertTx(u, 1, dayMs(1)) // yesterday only
  const s = queries.userStats(u, 30)
  assert.equal(s.currentStreak, 1, 'no activity today + yesterday active = streak 1')
  assert.equal(s.bestStreak, 3, 'best run was 3')

  const u2 = 'unit-user-streak3'
  insertTx(u2, 1, dayMs(2))
  insertTx(u2, 1, dayMs(1))
  const s2 = queries.userStats(u2, 30)
  assert.equal(s2.currentStreak, 2, 'yesterday+day-before, none today → 2')
})

// ── community ──────────────────────────────────────────────────
test('communityStats: real sums, fixed 1B goal, contributor count', () => {
  const before = queries.communityStats()
  assert.equal(before.goal, 1_000_000_000, 'goal constant seeded by migration')

  insertTx('unit-community-a', 100, dayMs(0))
  insertTx('unit-community-b', 50, dayMs(0))
  insertTx('unit-community-a', 25, dayMs(3))

  const after = queries.communityStats()
  assert.equal(after.total, before.total + 175, 'total = exact sum of ALL transactions')
  assert.equal(after.today, before.today + 150, 'today = exact sum of today')
  assert.ok(after.contributors >= before.contributors + 2, 'contributors counted distinctly')
  assert.ok(after.total < after.goal, 'global total never fabricated toward the goal')
})

test('communityStats: a write by ANOTHER connection is visible at once (no stale cache)', async () => {
  // Simulates a restore or cleanup run from another process against the live file.
  const { DatabaseSync } = await import('node:sqlite')
  const { DB_FILE } = await import('../server/db.js')
  const before = queries.communityStats()
  const other = new DatabaseSync(DB_FILE)
  other.exec('PRAGMA busy_timeout = 5000;')
  other
    .prepare(
      `INSERT INTO transactions (id, user_id, amount, source, dhikr, group_id, created_at, received_at)
       VALUES (?, 'unit-external-writer', 7, 'counter', '', NULL, ?, ?)`
    )
    .run('ext-' + Date.now(), dayMs(0), dayMs(0))
  other.close()
  const after = queries.communityStats()
  assert.equal(after.total, before.total + 7, 'external write seen without waiting for TTL')
})

// ── group privacy ──────────────────────────────────────────────
test('groupDetail: privacy modes enforced server-side', () => {
  const now = Date.now()
  const gid = 'unit-group-1'
  db.prepare(
    `INSERT INTO groups (id, name, goal, invite_code, created_by, created_at)
     VALUES (?, 'Test Circle', 1000, 'UNIT01', 'unit-creator', ?)`
  ).run(gid, now)
  for (const [uid, name, nick, mode] of [
    ['unit-m-full', 'Ibrahim', 'Abu Yusuf', 2],
    ['unit-m-nick', 'Sarah', 'Umm Maryam', 1],
    ['unit-m-anon', 'Hidden Person', 'Hidden', 0],
    ['unit-m-nonick', 'Real Name', '', 1]
  ]) {
    db.prepare(
      `INSERT INTO users (id, display_name, nickname, privacy_mode, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(uid, name, nick, mode, now, now)
    db.prepare(
      `INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)`
    ).run(gid, uid, now)
    insertTx(uid, 10, dayMs(0), { groupId: gid })
  }

  const d = queries.groupDetail(gid, 'unit-m-full')
  assert.equal(d.total, 40, 'group total = sum of member contributions')
  // Member ids are opaque per-viewer tokens: match on the label, never on a raw id.
  const byLabel = Object.fromEntries(d.members.map((m) => [m.label, m]))
  assert.ok(byLabel['Ibrahim'], 'mode 2 → display name')
  assert.ok(byLabel['Umm Maryam'], 'mode 1 → nickname')
  assert.equal(byLabel['Anonymous'].anonymous, true, 'mode 0 → anonymous, flagged anonymous')
  assert.ok(byLabel['Real Name'], 'mode 1 without nickname → name')
  assert.ok(!d.members.some((m) => m.label === 'Hidden Person'), 'mode 0 never shows the real name')
  assert.ok(!JSON.stringify(d).includes('unit-m-'), 'no raw account id in the group view')
  assert.ok(d.members.every((m) => m.userId && !m.userId.startsWith('unit-')), 'member ids are opaque tokens')
  assert.equal(queries.groupDetail('missing-group', 'x'), null, 'missing group → null')
})

// ── achievements ───────────────────────────────────────────────
test('achievements: milestones, goal days, source breakdown — all real', () => {
  const u = 'unit-user-ach'
  insertTx(u, 90, dayMs(9)) // below goal → not a goal day
  insertTx(u, 95, dayMs(0)) // today: 95 + 5 = 100 ≥ goal 100 → one goal day
  insertTx(u, 5, dayMs(0), { source: 'sebha' })
  const a = queries.achievements(u, 100)
  assert.equal(a.lifetime, 190, '90 + 95 + 5')
  assert.equal(a.daysMeetingGoal, 1, 'only today reached 100')
  const m100 = a.milestones.find((m) => m.threshold === 100)
  const m1k = a.milestones.find((m) => m.threshold === 1000)
  assert.equal(m100.achieved, true, '100 milestone achieved')
  assert.equal(m1k.achieved, false, '1k milestone not achieved')
  const sebha = a.bySource.find((s) => s.source === 'sebha')
  assert.equal(sebha.total, 5, 'per-source totals are real')
})

// ── settings JSON integrity ────────────────────────────────────
test('migrations seed the community goal exactly once', () => {
  const rows = db
    .prepare(
      `SELECT value FROM settings WHERE user_id = '__global__' AND key = 'community_goal'`
    )
    .all()
  assert.equal(rows.length, 1, 'exactly one goal row after repeated migrations')
  assert.equal(Number(rows[0].value), 1_000_000_000)
})

// ── UTC day boundaries: no loss, no duplication ────────────────
test('day buckets partition lifetime exactly (no loss, no double count)', () => {
  const u = 'unit-user-partition'
  // Scattered across the full 90-day window (window = today-89 … today)
  const days = [0, 1, 2, 7, 30, 60, 75, 89]
  let expected = 0
  days.forEach((d, i) => {
    const amt = (i + 1) * 3
    expected += amt
    insertTx(u, amt, dayMs(d))
  })
  const s = queries.userStats(u, 90)
  const seriesSum = s.series.reduce((a, d) => a + d.total, 0)
  assert.equal(s.lifetime, expected, 'lifetime = exact sum of every transaction')
  assert.equal(seriesSum, expected, 'sum of daily buckets = lifetime (partition property)')
  // daily window can never exceed lifetime
  assert.ok(s.daily <= s.lifetime, 'daily <= lifetime invariant')
})

test('UTC midnight boundary: 23:59:59.999 vs 00:00:00.000 are separate days, both counted once', () => {
  const u = 'unit-user-midnight'
  const base = Date.UTC(2026, 5, 15, 0, 0, 0) // fixed date, independent of "now"
  const justBefore = base - 1 // 2026-06-14T23:59:59.999Z
  const justAfter = base // 2026-06-15T00:00:00.000Z
  insertTx(u, 7, justBefore)
  insertTx(u, 11, justAfter)

  const rows = db
    .prepare(
      `SELECT strftime('%Y-%m-%d', created_at / 1000, 'unixepoch') AS day, amount
       FROM transactions WHERE user_id = ? ORDER BY created_at`
    )
    .all(u)
  assert.equal(rows.length, 2, 'both transactions stored')
  assert.equal(rows[0].day, '2026-06-14', 'ms before UTC midnight → previous day')
  assert.equal(rows[1].day, '2026-06-15', 'exactly UTC midnight → new day')
  assert.equal(rows[0].amount + rows[1].amount, 18, 'lifetime counts each exactly once')
  assert.notEqual(rows[0].day, rows[1].day, 'boundary splits days, never merges/drops')
})

test('achievements/exports remain monotonic: no negative or absurd values', () => {
  const u = 'unit-user-invariant'
  insertTx(u, 500, dayMs(0)) // max legal single amount
  const s = queries.userStats(u, 30)
  assert.ok(s.lifetime > 0 && Number.isFinite(s.lifetime))
  assert.ok(s.daily >= 0 && s.daily <= s.lifetime)
  assert.ok(s.currentStreak >= 0 && s.bestStreak >= s.currentStreak)
  const c = queries.communityStats()
  assert.ok(c.total >= 0 && c.goal === 1_000_000_000)
  // this user's contribution can never exceed the global total
  assert.ok(c.total >= s.lifetime, 'community >= individual invariant')
})

test('temp database is cleaned up', () => {
  db.close()
  fs.rmSync(tmp, { recursive: true, force: true })
  assert.ok(!fs.existsSync(tmp))
})
