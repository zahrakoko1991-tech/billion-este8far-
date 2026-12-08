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
test('migrations apply and are idempotent', () => {
  const first = runMigrations(db, MIGRATIONS_DIR)
  assert.ok(first.applied.length >= 1, 'first run applies migrations')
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
  const byUser = Object.fromEntries(d.members.map((m) => [m.userId, m]))
  assert.equal(byUser['unit-m-full'].label, 'Ibrahim', 'mode 2 → display name')
  assert.equal(byUser['unit-m-nick'].label, 'Umm Maryam', 'mode 1 → nickname')
  assert.equal(byUser['unit-m-anon'].label, 'Anonymous', 'mode 0 → anonymous')
  assert.equal(byUser['unit-m-anon'].anonymous, true, 'anonymous flag set')
  assert.equal(byUser['unit-m-nonick'].label, 'Real Name', 'mode 1 without nickname → name')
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

test('temp database is cleaned up', () => {
  db.close()
  fs.rmSync(tmp, { recursive: true, force: true })
  assert.ok(!fs.existsSync(tmp))
})
