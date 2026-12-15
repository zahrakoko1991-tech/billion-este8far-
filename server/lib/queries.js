// All read-side queries. Every number shown in the UI comes from real
// aggregates over the transactions table — nothing is fabricated.
// Days are keyed in UTC (YYYY-MM-DD) so server and client agree
// regardless of device timezone.
import { getDb } from '../db.js'
import { refFor } from './refs.js'

export function utcDay(ms = Date.now()) {
  return new Date(ms).toISOString().slice(0, 10)
}

function shiftDay(day, delta) {
  const d = new Date(day + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + delta)
  return d.toISOString().slice(0, 10)
}

/** Consecutive-day streak: current run ending today or yesterday; best run ever. */
function computeStreaks(daysDesc) {
  const set = new Set(daysDesc)
  const today = utcDay()

  let current = 0
  let cursor = set.has(today) ? today : shiftDay(today, -1)
  while (set.has(cursor)) {
    current += 1
    cursor = shiftDay(cursor, -1)
  }

  const asc = [...set].sort()
  let best = 0
  let run = 0
  let prev = null
  for (const day of asc) {
    if (prev && shiftDay(prev, 1) === day) run += 1
    else run = 1
    if (run > best) best = run
    prev = day
  }
  return { currentStreak: current, bestStreak: best }
}

/** Lifetime + daily totals, streaks, and the last `days` days of history. */
export function userStats(userId, days = 90) {
  const db = getDb()
  const since = shiftDay(utcDay(), -(days - 1)) + 'T00:00:00Z'
  const sinceMs = Date.parse(since)

  const totals = db
    .prepare(
      `SELECT
         COALESCE(SUM(amount), 0) AS lifetime,
         COALESCE(SUM(CASE WHEN created_at >= ? THEN amount ELSE 0 END), 0) AS today
       FROM transactions WHERE user_id = ?`
    )
    .get(Date.parse(utcDay() + 'T00:00:00Z'), userId)

  const rows = db
    .prepare(
      `SELECT strftime('%Y-%m-%d', created_at / 1000, 'unixepoch') AS day,
              SUM(amount) AS total
       FROM transactions
       WHERE user_id = ? AND created_at >= ?
       GROUP BY day ORDER BY day DESC`
    )
    .all(userId, sinceMs)

  const { currentStreak, bestStreak } = computeStreaks(rows.map((r) => r.day))

  const byDay = Object.fromEntries(rows.map((r) => [r.day, r.total]))
  const series = []
  for (let i = days - 1; i >= 0; i--) {
    const day = shiftDay(utcDay(), -i)
    series.push({ day, total: byDay[day] || 0 })
  }

  return {
    daily: Number(totals.today || 0),
    lifetime: Number(totals.lifetime || 0),
    currentStreak,
    bestStreak,
    series,
    lastActiveDay: rows[0]?.day || null
  }
}

// Community aggregates scan every transaction. They sit on the boot path
// (/api/bootstrap), so caching them keeps each page load from blocking the
// event loop. Two things drop the cache:
//   1. every write in this process calls invalidateCommunityCache();
//   2. a write by ANOTHER connection (another process, a restore run against
//      the live file, a test cleanup) changes SQLite's data_version, which the
//      cache is keyed on. SQLite does not change data_version for this
//      connection's own writes, which is why (1) is still needed.
// The TTL is a backstop only.
const COMMUNITY_TTL_MS = 5_000
let communityCache = null

export function invalidateCommunityCache() {
  communityCache = null
}

function dataVersion() {
  const row = getDb().prepare('PRAGMA data_version').get()
  return Object.values(row)[0]
}

/** Cached wrapper around computeCommunityStats(). */
export function communityStats() {
  const nowMs = Date.now()
  // Read the version BEFORE computing: a write that lands mid-computation then
  // makes the stored version stale, so the next call recomputes.
  const version = dataVersion()
  if (
    communityCache &&
    communityCache.version === version &&
    nowMs - communityCache.at < COMMUNITY_TTL_MS
  ) {
    return communityCache.value
  }
  const value = computeCommunityStats()
  communityCache = { at: nowMs, version, value }
  return value
}

// Public view: invite codes are deliberately NOT selected here. Anyone can read
// this endpoint, so exposing codes would let strangers join private groups.
/** Global 1-billion progress from real sums across all users. */
function computeCommunityStats() {
  const db = getDb()
  const goalRow = db
    .prepare(
      `SELECT value FROM settings WHERE user_id = '__global__' AND key = 'community_goal'`
    )
    .get()

  const agg = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total,
              COUNT(DISTINCT user_id) AS contributors,
              COALESCE(SUM(CASE WHEN created_at >= ? THEN amount ELSE 0 END), 0) AS today
       FROM transactions`
    )
    .get(Date.parse(utcDay() + 'T00:00:00Z'))

  const groups = db
    .prepare(
      `SELECT g.id, g.name, g.goal,
              COALESCE(SUM(t.amount), 0) AS total,
              (SELECT COUNT(*) FROM group_members m WHERE m.group_id = g.id) AS members
       FROM groups g
       LEFT JOIN transactions t ON t.group_id = g.id
       GROUP BY g.id
       ORDER BY total DESC, g.created_at DESC
       LIMIT 12`
    )
    .all()

  return {
    total: Number(agg.total || 0),
    goal: goalRow ? Number(goalRow.value) : 1_000_000_000,
    contributors: Number(agg.contributors || 0),
    today: Number(agg.today || 0),
    // Groups are private/invite-only; the community aggregate must not
    // disclose their existence, membership, totals, or invite credentials.
    groups: []
  }
}

/** Groups the user belongs to, with their own contribution. */
export function listGroupsFor(userId) {
  const db = getDb()
  return db
    .prepare(
      `SELECT g.id, g.name, g.goal,
              CASE WHEN gm.role = 'owner' THEN g.invite_code ELSE NULL END AS invite_code,
              g.created_at,
              gm.role, gm.joined_at,
              COALESCE((SELECT SUM(t.amount) FROM transactions t
                        WHERE t.group_id = g.id AND t.user_id = ?), 0) AS my_total,
              COALESCE((SELECT SUM(t.amount) FROM transactions t
                        WHERE t.group_id = g.id), 0) AS total,
              (SELECT COUNT(*) FROM group_members m WHERE m.group_id = g.id) AS members
       FROM group_members gm
       JOIN groups g ON g.id = gm.group_id
       WHERE gm.user_id = ? AND g.deleted_at IS NULL
       ORDER BY gm.joined_at DESC`
    )
    .all(userId, userId)
    .map((r) => ({ ...r, my_total: Number(r.my_total), total: Number(r.total) }))
}

/** Group detail for the viewer, applying each member's privacy choice. */
export function groupDetail(groupId, viewerId) {
  const db = getDb()
  const group = db
    .prepare('SELECT * FROM groups WHERE id = ? AND deleted_at IS NULL')
    .get(groupId)
  if (!group) return null

  const total = Number(
    db
      .prepare('SELECT COALESCE(SUM(amount), 0) AS t FROM transactions WHERE group_id = ?')
      .get(groupId).t
  )

  const members = db
    .prepare(
      `SELECT m.user_id, m.role, m.joined_at,
              u.display_name, u.nickname, u.privacy_mode,
              COALESCE((SELECT SUM(t.amount) FROM transactions t
                        WHERE t.group_id = m.group_id AND t.user_id = m.user_id), 0) AS total
       FROM group_members m
       LEFT JOIN users u ON u.id = m.user_id
       WHERE m.group_id = ?
       ORDER BY m.joined_at ASC`
    )
    .all(groupId)
    .map((r) => {
      const mode = r.privacy_mode ?? 0
      let label = 'Anonymous'
      if (mode === 2 && r.display_name) label = r.display_name
      else if (mode === 1) label = r.nickname || r.display_name || 'Anonymous'
      return {
        userId: viewerId ? refFor(viewerId, r.user_id) : null,
        role: r.role,
        label,
        anonymous: mode === 0 || !label || label === 'Anonymous',
        total: Number(r.total),
        isViewer: r.user_id === viewerId
      }
    })

  return {
    id: group.id,
    name: group.name,
    goal: Number(group.goal),
    createdAt: group.created_at,
    total,
    members
  }
}

const MILESTONES = [
  100, 500, 1000, 5000, 10_000, 50_000, 100_000,
  500_000, 1_000_000, 5_000_000, 10_000_000, 100_000_000, 1_000_000_000
]

/** Achievements derived purely from historical records. */
export function achievements(userId, dailyGoal = 1000) {
  const db = getDb()
  const stats = userStats(userId, 365)

  const reachedDays = Number(
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM (
           SELECT strftime('%Y-%m-%d', created_at / 1000, 'unixepoch') AS day,
                  SUM(amount) AS total
           FROM transactions WHERE user_id = ?
           GROUP BY day HAVING total >= ?)`
      )
      .get(userId, dailyGoal).c
  )

  const sourceRows = db
    .prepare(
      `SELECT source, SUM(amount) AS total, COUNT(*) AS n
       FROM transactions WHERE user_id = ? GROUP BY source`
    )
    .all(userId)

  return {
    ...stats,
    dailyGoal,
    daysMeetingGoal: reachedDays,
    milestones: MILESTONES.map((threshold) => ({
      threshold,
      achieved: stats.lifetime >= threshold
    })),
    bySource: sourceRows.map((r) => ({
      source: r.source,
      total: Number(r.total),
      count: Number(r.n)
    }))
  }
}
