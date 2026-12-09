// Competitions and rankings.
//
// A competition ranks participants by the SUM of their contributions inside a
// fixed window. Group competitions count only contributions made to that group.
// Global competitions are created by admins. Nothing here carries a reward:
// there is no prize, points-for-money, or merit-linked field.
//
// Ranking rules (enforced in SQL):
//  - anonymous users (privacy_mode 0) are never listed;
//  - users on a ranking hold (anti-fraud or admin) are never listed;
//  - a viewer always sees their own total, and their own rank only if they are ranked.

import crypto from 'node:crypto'
import { getDb } from '../db.js'
import { publicLabel } from './social.js'
import { notify } from './notify.js'

const DAY = 86_400_000
const MAX_DURATION_MS = 90 * DAY
const MIN_DURATION_MS = 60 * 60 * 1000
const MAX_AHEAD_MS = 366 * DAY
const MAX_ACTIVE_GROUP_COMPETITIONS = 5
const MAX_ACTIVE_GLOBAL_COMPETITIONS = 20
const LIST_LIMIT = 50

export class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

/**
 * Opaque, per-scope pseudonym for a ranked user. Other users never receive the
 * internal account or device id. Scope is the competition id, or 'global'.
 */
export function rankToken(scope, userId) {
  return crypto.createHash('sha256').update(`rank:${scope}:${userId}`).digest('hex').slice(0, 16)
}
const fail = (status, message) => {
  throw new HttpError(status, message)
}

export function competitionStatus(c, now = Date.now()) {
  if (c.status === 'cancelled') return 'cancelled'
  if (now < c.starts_at) return 'upcoming'
  if (now <= c.ends_at) return 'running'
  return 'ended'
}

/** Validated title, description, and window from a request body. */
export function parseWindow(body, now = Date.now()) {
  const title = String(body?.title ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80)
  if (title.length < 3) fail(400, 'Title must be at least 3 characters')
  const description = String(body?.description ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 300)
  const startsAt = body?.startsAt === undefined ? now : Number(body.startsAt)
  const endsAt = Number(body?.endsAt)
  if (!Number.isInteger(startsAt) || !Number.isInteger(endsAt)) fail(400, 'Start and end must be timestamps')
  if (startsAt < now - 60_000) fail(400, 'Start cannot be in the past')
  if (startsAt > now + MAX_AHEAD_MS) fail(400, 'Start is too far in the future')
  if (endsAt <= startsAt) fail(400, 'End must be after start')
  const duration = endsAt - startsAt
  if (duration < MIN_DURATION_MS) fail(400, 'A competition lasts at least one hour')
  if (duration > MAX_DURATION_MS) fail(400, 'A competition lasts at most 90 days')
  return { title, description, startsAt, endsAt }
}

/** Ranked rows for a competition, honouring the ranking rules above. */
export function rankingFor(db, c, viewerId, limit = LIST_LIMIT) {
  const rows = db
    .prepare(
      `SELECT t.user_id AS uid, SUM(t.amount) AS total, MIN(t.created_at) AS first_at,
              u.display_name, u.nickname, u.privacy_mode
         FROM transactions t
         JOIN competition_entries e ON e.competition_id = @cid AND e.user_id = t.user_id
         JOIN users u ON u.id = t.user_id
        WHERE t.created_at >= @s AND t.created_at <= @e
          AND u.ranking_hold = 0 AND u.privacy_mode > 0
          AND (@gid IS NULL OR t.group_id = @gid)
        GROUP BY t.user_id
        ORDER BY total DESC, first_at ASC
        LIMIT @lim`
    )
    .all({ cid: c.id, s: c.starts_at, e: c.ends_at, gid: c.group_id, lim: limit })
  return rows.map((r, i) => ({
    rank: i + 1,
    token: rankToken(c.id, r.uid),
    isYou: r.uid === viewerId,
    label: publicLabel(r),
    total: Number(r.total)
  }))
}

/** The viewer's own total and rank (rank is null when they are not listed). */
export function myStanding(db, c, userId) {
  const mine = Number(
    db
      .prepare(
        `SELECT COALESCE(SUM(t.amount), 0) AS s FROM transactions t
          WHERE t.user_id = @uid AND t.created_at >= @s AND t.created_at <= @e
            AND (@gid IS NULL OR t.group_id = @gid)`
      )
      .get({ uid: userId, s: c.starts_at, e: c.ends_at, gid: c.group_id }).s
  )
  const me = db.prepare('SELECT ranking_hold, privacy_mode FROM users WHERE id = ?').get(userId)
  const ranked = me && me.ranking_hold === 0 && me.privacy_mode > 0
  if (!ranked || mine === 0) return { total: mine, rank: null }
  const above = Number(
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM (
           SELECT t.user_id, SUM(t.amount) AS total
             FROM transactions t
             JOIN competition_entries e ON e.competition_id = @cid AND e.user_id = t.user_id
             JOIN users u ON u.id = t.user_id
            WHERE t.created_at >= @s AND t.created_at <= @e
              AND u.ranking_hold = 0 AND u.privacy_mode > 0
              AND (@gid IS NULL OR t.group_id = @gid)
            GROUP BY t.user_id
           HAVING total > @mine)`
      )
      .get({ cid: c.id, s: c.starts_at, e: c.ends_at, gid: c.group_id, mine }).c
  )
  return { total: mine, rank: above + 1 }
}

export function registerCompetitionRoutes(app, ctx) {
  const { requireUser, requireSession, authLimit, bad, ensureUser, tx, invalidate } = ctx
  const db = getDb()
  const now = () => Date.now()

  const route = (fn) => (req, res) => {
    try {
      fn(req, res)
    } catch (err) {
      if (err instanceof HttpError) return bad(res, err.message, err.status)
      throw err
    }
  }

  const liveGroup = (id) => db.prepare('SELECT id, name FROM groups WHERE id = ? AND deleted_at IS NULL').get(id)
  const memberRole = (groupId, userId) =>
    db
      .prepare(
        `SELECT m.role FROM group_members m JOIN groups g ON g.id = m.group_id
          WHERE m.group_id = ? AND m.user_id = ? AND g.deleted_at IS NULL`
      )
      .get(groupId, userId)

  // A group competition is visible only to members of that group. A global one to anyone.
  function visibleTo(c, userId) {
    if (c.scope === 'global') return true
    return Boolean(memberRole(c.group_id, userId))
  }

  function loadCompetition(id) {
    return db
      .prepare(
        `SELECT c.*, g.name AS group_name FROM competitions c
           LEFT JOIN groups g ON g.id = c.group_id
          WHERE c.id = ? AND (c.scope = 'global' OR g.deleted_at IS NULL)`
      )
      .get(id)
  }

  function summary(c, userId) {
    const entrants = Number(db.prepare('SELECT COUNT(*) AS n FROM competition_entries WHERE competition_id = ?').get(c.id).n)
    const joined = Boolean(
      db.prepare('SELECT 1 FROM competition_entries WHERE competition_id = ? AND user_id = ?').get(c.id, userId)
    )
    return {
      id: c.id,
      scope: c.scope,
      groupId: c.group_id,
      groupName: c.group_name || null,
      title: c.title,
      description: c.description,
      startsAt: c.starts_at,
      endsAt: c.ends_at,
      status: competitionStatus(c),
      entrants,
      joined
    }
  }

  function detail(c, userId) {
    const me = myStanding(db, c, userId)
    return {
      ...summary(c, userId),
      ranking: rankingFor(db, c, userId),
      mine: { joined: summary(c, userId).joined, total: me.total, rank: me.rank }
    }
  }

  // ── listing and detail ─────────────────────────────────────

  app.get('/api/competitions', route((req, res) => {
    const userId = requireUser(req, res)
    if (!userId) return
    const t = now()
    const rows = db
      .prepare(
        `SELECT c.*, g.name AS group_name FROM competitions c
           LEFT JOIN groups g ON g.id = c.group_id
          WHERE c.status = 'active' AND c.ends_at > ?
            AND (c.scope = 'global'
                 OR (g.deleted_at IS NULL AND EXISTS (
                       SELECT 1 FROM group_members m WHERE m.group_id = c.group_id AND m.user_id = ?)))
          ORDER BY c.starts_at ASC
          LIMIT 100`
      )
      .all(t, userId)
    res.json({ competitions: rows.map((c) => summary(c, userId)) })
  }))

  app.get('/api/competitions/:id', route((req, res) => {
    const userId = requireUser(req, res)
    if (!userId) return
    const c = loadCompetition(String(req.params.id))
    if (!c || !visibleTo(c, userId)) return bad(res, 'Competition not found', 404)
    res.json({ competition: detail(c, userId) })
  }))

  // ── joining ────────────────────────────────────────────────

  app.post('/api/competitions/:id/join', route((req, res) => {
    const userId = requireUser(req, res)
    if (!userId) return
    if (!authLimit('comp-join', userId, 30)) return bad(res, 'Too many attempts. Try again later.', 429)
    ensureUser(userId)
    const c = loadCompetition(String(req.params.id))
    if (!c || !visibleTo(c, userId)) return bad(res, 'Competition not found', 404)
    if (competitionStatus(c) === 'cancelled' || competitionStatus(c) === 'ended') {
      return bad(res, 'This competition has ended', 409)
    }
    tx((d) => {
      d.prepare(
        `INSERT INTO competition_entries (competition_id, user_id, joined_at) VALUES (?, ?, ?)
         ON CONFLICT(competition_id, user_id) DO NOTHING`
      ).run(c.id, userId, now())
    })
    res.json({ competition: detail(c, userId) })
  }))

  app.post('/api/competitions/:id/leave', route((req, res) => {
    const userId = requireUser(req, res)
    if (!userId) return
    const c = loadCompetition(String(req.params.id))
    if (!c || !visibleTo(c, userId)) return bad(res, 'Competition not found', 404)
    if (competitionStatus(c) === 'ended') return bad(res, 'This competition has ended', 409)
    db.prepare('DELETE FROM competition_entries WHERE competition_id = ? AND user_id = ?').run(c.id, userId)
    res.json({ ok: true })
  }))

  // ── group competitions (owner or admin of the group) ───────

  app.post('/api/groups/:id/competitions', route((req, res) => {
    const userId = requireUser(req, res)
    if (!userId) return
    if (!authLimit('comp-create', userId, 10)) return bad(res, 'Too many attempts. Try again later.', 429)
    const groupId = String(req.params.id)
    const g = liveGroup(groupId)
    const role = memberRole(groupId, userId)
    if (!g || !role) return bad(res, 'Group not found', 404)
    if (role.role !== 'owner' && role.role !== 'admin') fail(403, 'Your role does not allow this action')
    const w = parseWindow(req.body, now())
    const active = Number(
      db.prepare(
        `SELECT COUNT(*) AS c FROM competitions WHERE group_id = ? AND status = 'active' AND ends_at > ?`
      ).get(groupId, now()).c
    )
    if (active >= MAX_ACTIVE_GROUP_COMPETITIONS) fail(409, 'This group already has the maximum number of competitions')

    const id = crypto.randomUUID()
    tx((d) => {
      d.prepare(
        `INSERT INTO competitions (id, scope, group_id, title, description, starts_at, ends_at, created_by, created_at)
         VALUES (?, 'group', ?, ?, ?, ?, ?, ?, ?)`
      ).run(id, groupId, w.title, w.description, w.startsAt, w.endsAt, userId, now())
      // Everyone in the group hears about it, except the person who created it.
      const members = d.prepare('SELECT user_id FROM group_members WHERE group_id = ? AND user_id <> ?').all(groupId, userId)
      for (const m of members) notify(d, m.user_id, 'competition.new', { title: w.title, groupName: g.name })
    })
    const c = loadCompetition(id)
    res.status(201).json({ competition: summary(c, userId) })
  }))

  // ── rankings ───────────────────────────────────────────────

  const PERIOD_MS = { week: 7 * DAY, month: 30 * DAY, all: null }
  function periodStart(period) {
    if (!(period in PERIOD_MS)) fail(400, 'Period must be week, month, or all')
    const span = PERIOD_MS[period]
    return span === null ? 0 : now() - span
  }

  // Top users by contributions in the period. Anonymous and held users are excluded.
  app.get('/api/rankings', route((req, res) => {
    const userId = requireUser(req, res)
    if (!userId) return
    const period = String(req.query.period || 'week')
    const start = periodStart(period)
    const rows = db
      .prepare(
        `SELECT t.user_id AS uid, SUM(t.amount) AS total, MIN(t.created_at) AS first_at,
                u.display_name, u.nickname, u.privacy_mode
           FROM transactions t JOIN users u ON u.id = t.user_id
          WHERE t.created_at >= ? AND u.ranking_hold = 0 AND u.privacy_mode > 0
          GROUP BY t.user_id ORDER BY total DESC, first_at ASC LIMIT ?`
      )
      .all(start, LIST_LIMIT)
    const top = rows.map((r, i) => ({
      rank: i + 1,
      token: rankToken('global', r.uid),
      isYou: r.uid === userId,
      label: publicLabel(r),
      total: Number(r.total)
    }))
    res.json({ period, top, you: standingFor(userId, start, null) })
  }))

  // Only friends and the viewer. Requires a session because friendships do.
  app.get('/api/rankings/friends', route((req, res) => {
    const sess = requireSession(req, res)
    if (!sess) return
    const me = sess.user_id
    const period = String(req.query.period || 'week')
    const start = periodStart(period)
    const rows = db
      .prepare(
        `WITH circle AS (
           SELECT ? AS uid
           UNION SELECT CASE WHEN user_a = ? THEN user_b ELSE user_a END
             FROM friendships WHERE (user_a = ? OR user_b = ?) AND status = 'accepted')
         SELECT t.user_id AS uid, SUM(t.amount) AS total, MIN(t.created_at) AS first_at,
                u.display_name, u.nickname, u.privacy_mode
           FROM transactions t
           JOIN users u ON u.id = t.user_id
          WHERE t.user_id IN (SELECT uid FROM circle)
            AND t.created_at >= ? AND u.ranking_hold = 0
            AND (u.privacy_mode > 0 OR t.user_id = ?)
          GROUP BY t.user_id ORDER BY total DESC, first_at ASC LIMIT ?`
      )
      .all(me, me, me, me, start, me, LIST_LIMIT)
    const top = rows.map((r, i) => ({
      rank: i + 1,
      token: rankToken('global', r.uid),
      isYou: r.uid === me,
      label: r.uid === me ? 'أنت' : publicLabel(r),
      total: Number(r.total)
    }))
    res.json({ period, top, you: standingFor(me, start, 'friends') })
  }))

  // The viewer's own total and position among the same population.
  function standingFor(userId, start, scope) {
    const mine = Number(
      db.prepare('SELECT COALESCE(SUM(amount), 0) AS s FROM transactions WHERE user_id = ? AND created_at >= ?').get(userId, start).s
    )
    const me = db.prepare('SELECT ranking_hold, privacy_mode FROM users WHERE id = ?').get(userId)
    const listed = me && me.ranking_hold === 0 && me.privacy_mode > 0
    if (!listed || mine === 0) return { total: mine, rank: null }
    const above = Number(
      db
        .prepare(
          `SELECT COUNT(*) AS c FROM (
             SELECT t.user_id, SUM(t.amount) AS total FROM transactions t
               JOIN users u ON u.id = t.user_id
              WHERE t.created_at >= @s AND u.ranking_hold = 0 AND u.privacy_mode > 0
                ${scope === 'friends' ? `AND (t.user_id = @me OR t.user_id IN (
                      SELECT CASE WHEN user_a = @me THEN user_b ELSE user_a END
                        FROM friendships WHERE (user_a = @me OR user_b = @me) AND status = 'accepted'))` : ''}
              GROUP BY t.user_id HAVING total > @mine)`
        )
        .get(scope === 'friends' ? { s: start, me: userId, mine } : { s: start, mine }).c
    )
    return { total: mine, rank: above + 1 }
  }

  return { summary, detail, loadCompetition, competitionStatus }
}

