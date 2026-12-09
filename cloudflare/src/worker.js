// ROYAL ISTIGHFAR — Cloudflare Worker + D1 proof of concept.
//
// ISOLATED PROOF OF CONCEPT. Not deployed. Does not replace server/index.js.
// Mirrors the Express API contract route-for-route so that
// cloudflare/contract-test.mjs can run the same scenarios against both.
//
// Known, documented differences (see docs/HOSTING_EVALUATION.md and
// cloudflare/README.md):
//  - Rate limiting is per isolate (in-memory), not global. A global limit needs
//    a Durable Object, which is a paid-tier feature on Cloudflare.
//  - Each request's community stats are computed fresh (no 5-second cache).
//  - Batches are split into chunks of 100 statements. Each chunk is atomic; the
//    whole request is idempotent by transaction ID, so retries are safe.
//  - Health reports uptimeSec as null (Workers have no process uptime).

import { createRateLimiter } from '../../server/lib/rateLimit.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ID_RE = /^[A-Za-z0-9_-]{8,64}$/
const CODE_RE = /^[A-Z0-9]{6}$/
const SOURCE_OK = new Set(['counter', 'sebha', 'import'])
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f]/g
const MAX_BODY_BYTES = 256 * 1024
const BATCH_CHUNK = 100
const MILESTONES = [
  100, 500, 1000, 5000, 10_000, 50_000, 100_000,
  500_000, 1_000_000, 5_000_000, 10_000_000, 100_000_000, 1_000_000_000
]
const DEFAULT_PREFS = {
  step: 1,
  dailyGoal: 1000,
  sound: false,
  haptic: true,
  reminders: false,
  activeGroup: null,
  sebhaTarget: 33,
  sebhaTheme: 'onyx'
}

// Per-isolate limiter (same module as the Express server).
const limiter = createRateLimiter({ windowMs: 60_000, max: 3000, maxBuckets: 50_000 })

// ── pure helpers (ported from server/lib/queries.js) ─────────

function utcDay(ms = Date.now()) {
  return new Date(ms).toISOString().slice(0, 10)
}

function shiftDay(day, delta) {
  const d = new Date(day + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + delta)
  return d.toISOString().slice(0, 10)
}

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

function cleanStr(v, max) {
  if (typeof v !== 'string') return ''
  return v.replace(CONTROL_RE, '').trim().slice(0, max)
}

function clampInt(v, min, max, fallback) {
  const n = Number.parseInt(v, 10)
  if (Number.isNaN(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

function makeInviteCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // no confusable 0/O/1/I
  const bytes = crypto.getRandomValues(new Uint8Array(6))
  let out = ''
  for (const b of bytes) out += alphabet[b % alphabet.length]
  return out
}

// ── HTTP helpers ─────────────────────────────────────────────

function json(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers }
  })
}

function bad(msg, status = 400) {
  return json({ error: msg }, status)
}

// Same rule as server/index.js: the two native WebView shell origins are
// always allowed (exact origins, no wildcards); ALLOWED_ORIGINS adds more.
const NATIVE_SHELL_ORIGINS = ['capacitor://localhost', 'https://localhost']

function corsHeaders(origin, env) {
  const allowed = new Set([
    ...NATIVE_SHELL_ORIGINS,
    ...String(env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean)
  ])
  if (!origin || !allowed.has(origin)) return null
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin'
  }
}

/** Parse JSON like express.json(): only when the content type says JSON. */
async function readBody(request) {
  const type = request.headers.get('content-type') || ''
  if (!type.includes('application/json')) return { ok: true, body: {} }
  const declared = Number(request.headers.get('content-length') || 0)
  if (declared > MAX_BODY_BYTES) return { ok: false, res: bad('Request body too large', 413) }
  const text = await request.text()
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) {
    return { ok: false, res: bad('Request body too large', 413) }
  }
  if (text.trim() === '') return { ok: true, body: {} }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, res: bad('Invalid JSON body') }
  }
  if (parsed === null || typeof parsed !== 'object') return { ok: false, res: bad('Invalid JSON body') }
  return { ok: true, body: parsed }
}

// ── data access (D1) ─────────────────────────────────────────

async function ensureUser(db, userId) {
  const now = Date.now()
  await db
    .prepare(
      `INSERT INTO users (id, display_name, nickname, privacy_mode, created_at, updated_at)
       VALUES (?, '', '', 0, ?, ?)
       ON CONFLICT(id) DO NOTHING`
    )
    .bind(userId, now, now)
    .run()
}

function getProfile(db, userId) {
  return db
    .prepare('SELECT id, display_name, nickname, privacy_mode, created_at FROM users WHERE id = ?')
    .bind(userId)
    .first()
}

async function getPrefs(db, userId) {
  const row = await db
    .prepare(`SELECT value FROM settings WHERE user_id = ? AND key = 'prefs'`)
    .bind(userId)
    .first()
  if (row) {
    try {
      return JSON.parse(row.value)
    } catch {
      /* fall through */
    }
  }
  return null
}

function savePrefsStmt(db, userId, prefs) {
  return db
    .prepare(
      `INSERT INTO settings (user_id, key, value, updated_at) VALUES (?, 'prefs', ?, ?)
       ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .bind(userId, JSON.stringify(prefs), Date.now())
}

async function userStats(db, userId, days = 90) {
  const since = shiftDay(utcDay(), -(days - 1)) + 'T00:00:00Z'
  const sinceMs = Date.parse(since)

  const totals = await db
    .prepare(
      `SELECT
         COALESCE(SUM(amount), 0) AS lifetime,
         COALESCE(SUM(CASE WHEN created_at >= ? THEN amount ELSE 0 END), 0) AS today
       FROM transactions WHERE user_id = ?`
    )
    .bind(Date.parse(utcDay() + 'T00:00:00Z'), userId)
    .first()

  const { results: rows } = await db
    .prepare(
      `SELECT strftime('%Y-%m-%d', created_at / 1000, 'unixepoch') AS day,
              SUM(amount) AS total
       FROM transactions
       WHERE user_id = ? AND created_at >= ?
       GROUP BY day ORDER BY day DESC`
    )
    .bind(userId, sinceMs)
    .all()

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

async function communityStats(db) {
  const goalRow = await db
    .prepare(`SELECT value FROM settings WHERE user_id = '__global__' AND key = 'community_goal'`)
    .first()
  const agg = await db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total,
              COUNT(DISTINCT user_id) AS contributors,
              COALESCE(SUM(CASE WHEN created_at >= ? THEN amount ELSE 0 END), 0) AS today
       FROM transactions`
    )
    .bind(Date.parse(utcDay() + 'T00:00:00Z'))
    .first()
  // Public view: invite codes are deliberately NOT included (private groups).
  const { results: groups } = await db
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
    groups
  }
}

async function listGroupsFor(db, userId) {
  const { results } = await db
    .prepare(
      `SELECT g.id, g.name, g.goal,
              CASE WHEN gm.role = 'owner' THEN g.invite_code ELSE NULL END AS invite_code,
              g.created_at, gm.role, gm.joined_at,
              COALESCE((SELECT SUM(t.amount) FROM transactions t
                        WHERE t.group_id = g.id AND t.user_id = ?), 0) AS my_total,
              COALESCE((SELECT SUM(t.amount) FROM transactions t
                        WHERE t.group_id = g.id), 0) AS total,
              (SELECT COUNT(*) FROM group_members m WHERE m.group_id = g.id) AS members
       FROM group_members gm
       JOIN groups g ON g.id = gm.group_id
       WHERE gm.user_id = ?
       ORDER BY gm.joined_at DESC`
    )
    .bind(userId, userId)
    .all()
  // A null invite_code (not the owner) is omitted, as in server/lib/queries.js.
  // Key order matches server/lib/queries.js so the two shapes compare identically.
  return results.map((r) => ({
    id: r.id,
    name: r.name,
    goal: r.goal,
    ...(r.invite_code ? { invite_code: r.invite_code } : {}),
    created_at: r.created_at,
    role: r.role,
    joined_at: r.joined_at,
    my_total: Number(r.my_total),
    total: Number(r.total),
    members: r.members
  }))
}

// Viewer-scoped opaque token for `targetId`, as in server/lib/refs.js.
async function refFor(db, viewerId, targetId) {
  const find = () =>
    db.prepare('SELECT token FROM opaque_refs WHERE viewer_id = ? AND target_id = ?').bind(viewerId, targetId).first()
  const hit = await find()
  if (hit) return hit.token
  const bytes = crypto.getRandomValues(new Uint8Array(18))
  const token = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  await db
    .prepare(
      `INSERT INTO opaque_refs (token, viewer_id, target_id, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(viewer_id, target_id) DO NOTHING`
    )
    .bind(token, viewerId, targetId, Date.now())
    .run()
  return (await find()).token
}

async function groupDetail(db, groupId, viewerId) {
  const group = await db.prepare('SELECT * FROM groups WHERE id = ?').bind(groupId).first()
  if (!group) return null
  const t = await db
    .prepare('SELECT COALESCE(SUM(amount), 0) AS t FROM transactions WHERE group_id = ?')
    .bind(groupId)
    .first()
  const { results } = await db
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
    .bind(groupId)
    .all()
  // Member ids are viewer-scoped opaque tokens (see refFor); raw account ids never leave the Worker.
  const members = await Promise.all(
    results.map(async (r) => {
      const mode = r.privacy_mode ?? 1
      let label = 'Anonymous'
      if (mode === 2 && r.display_name) label = r.display_name
      else if (mode === 1) label = r.nickname || r.display_name || 'Anonymous'
      return {
        userId: await refFor(db, viewerId, r.user_id),
        role: r.role,
        label,
        anonymous: mode === 0 || !label || label === 'Anonymous',
        total: Number(r.total),
        isViewer: r.user_id === viewerId
      }
    })
  )
  return {
    id: group.id,
    name: group.name,
    goal: Number(group.goal),
    // The invite code is the owner's secret: only the owner's view carries it.
    ...(members.some((m) => m.isViewer && m.role === 'owner') ? { inviteCode: group.invite_code } : {}),
    createdAt: group.created_at,
    total: Number(t.t),
    members
  }
}

async function achievements(db, userId, dailyGoal = 1000) {
  const stats = await userStats(db, userId, 365)
  const reached = await db
    .prepare(
      `SELECT COUNT(*) AS c FROM (
         SELECT strftime('%Y-%m-%d', created_at / 1000, 'unixepoch') AS day,
                SUM(amount) AS total
         FROM transactions WHERE user_id = ? GROUP BY day HAVING total >= ?)`
    )
    .bind(userId, dailyGoal)
    .first()
  const { results: sources } = await db
    .prepare(
      `SELECT source, SUM(amount) AS total, COUNT(*) AS n
       FROM transactions WHERE user_id = ? GROUP BY source`
    )
    .bind(userId)
    .all()
  return {
    ...stats,
    dailyGoal,
    daysMeetingGoal: Number(reached.c),
    milestones: MILESTONES.map((threshold) => ({ threshold, achieved: stats.lifetime >= threshold })),
    bySource: sources.map((r) => ({ source: r.source, total: Number(r.total), count: Number(r.n) }))
  }
}

// ── route handlers ───────────────────────────────────────────

function requireUser(url, body) {
  const q = url.searchParams.get('userId')
  const id = String(q ?? body?.userId ?? '')
  return ID_RE.test(id) ? id : null
}

const INVALID_USER = () => bad('Invalid or missing userId')

async function handleIncrements(db, userId, body) {
  const items = body?.items
  if (!Array.isArray(items) || items.length === 0) return bad('items must be a non-empty array')
  if (items.length > 1000) return bad('Batch too large (max 1000)', 413)
  if (!limiter.hit(userId, items.length)) return bad('Rate limit exceeded', 429)

  await ensureUser(db, userId)

  // Validate everything BEFORE writing (same order as the Express server).
  const normalized = []
  const groupIds = new Set()
  for (const raw of items) {
    const id = String(raw?.id ?? '')
    if (!UUID_RE.test(id)) return bad('Every item needs a UUID id (idempotency key)')
    const amount = Number.parseInt(raw?.amount, 10)
    if (!Number.isInteger(amount) || amount < 1 || amount > 500) {
      return bad('amount must be an integer between 1 and 500')
    }
    const source = String(raw?.source || 'counter')
    if (!SOURCE_OK.has(source)) return bad('Unknown source')
    const dhikr = cleanStr(raw?.dhikr || '', 120)
    const createdAt = Number.parseInt(raw?.createdAt, 10)
    if (!Number.isInteger(createdAt) || createdAt < 1_600_000_000_000 || createdAt > Date.now() + 300_000) {
      return bad('createdAt out of range')
    }
    const groupId = raw?.groupId ? String(raw.groupId) : null
    if (groupId) {
      if (!ID_RE.test(groupId)) return bad('Invalid groupId')
      groupIds.add(groupId)
    }
    normalized.push({ id, amount, source, dhikr, groupId, createdAt })
  }

  // One membership query per distinct group, not per item.
  for (const gid of groupIds) {
    const m = await db
      .prepare('SELECT 1 AS ok FROM group_members WHERE group_id = ? AND user_id = ?')
      .bind(gid, userId)
      .first()
    if (!m) return bad('Not a member of that group', 403)
  }

  // Idempotent writes. ON CONFLICT DO NOTHING makes duplicates harmless.
  let applied = 0
  const now = Date.now()
  const stmts = normalized.map((t) =>
    db
      .prepare(
        `INSERT INTO transactions (id, user_id, amount, source, dhikr, group_id, created_at, received_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO NOTHING`
      )
      .bind(t.id, userId, t.amount, t.source, t.dhikr, t.groupId, t.createdAt, now)
  )
  for (let i = 0; i < stmts.length; i += BATCH_CHUNK) {
    const results = await db.batch(stmts.slice(i, i + BATCH_CHUNK))
    for (const r of results) applied += Number(r.meta?.changes || 0)
  }

  const stats = await userStats(db, userId)
  return json({
    applied,
    duplicates: normalized.length - applied,
    daily: stats.daily,
    lifetime: stats.lifetime
  }, 200)
}

async function handleBootstrap(db, userId) {
  await ensureUser(db, userId)
  const profile = await getProfile(db, userId)
  const prefs = { ...DEFAULT_PREFS, ...((await getPrefs(db, userId)) || {}) }
  return json({
    profile,
    prefs,
    stats: await userStats(db, userId),
    community: await communityStats(db),
    groups: await listGroupsFor(db, userId)
  }, 200)
}

async function handleSettings(db, userId, body) {
  await ensureUser(db, userId)
  const incoming = body?.prefs
  if (!incoming || typeof incoming !== 'object') return bad('prefs object required')
  const prefs = { ...DEFAULT_PREFS, ...((await getPrefs(db, userId)) || {}) }
  prefs.step = clampInt(incoming.step, 1, 100, prefs.step)
  prefs.dailyGoal = clampInt(incoming.dailyGoal, 1, 1_000_000, prefs.dailyGoal)
  prefs.sound = Boolean(incoming.sound)
  prefs.haptic = Boolean(incoming.haptic)
  prefs.reminders = Boolean(incoming.reminders)
  prefs.sebhaTarget = [33, 100, 1000, 0].includes(Number(incoming.sebhaTarget))
    ? Number(incoming.sebhaTarget)
    : prefs.sebhaTarget
  prefs.sebhaTheme = ['onyx', 'jade', 'pearl'].includes(String(incoming.sebhaTheme))
    ? String(incoming.sebhaTheme)
    : prefs.sebhaTheme
  prefs.activeGroup = incoming.activeGroup ? String(incoming.activeGroup) : null
  if (prefs.activeGroup) {
    const m = await db
      .prepare('SELECT 1 AS ok FROM group_members WHERE group_id = ? AND user_id = ?')
      .bind(prefs.activeGroup, userId)
      .first()
    if (!m) return bad('Not a member of that group', 403)
  }
  await savePrefsStmt(db, userId, prefs).run()
  return json({ prefs }, 200)
}

async function handleProfile(db, userId, body) {
  await ensureUser(db, userId)
  const displayName = cleanStr(body?.displayName ?? '', 60)
  const nickname = cleanStr(body?.nickname ?? '', 40)
  const privacyMode = clampInt(body?.privacyMode, 0, 2, 0)
  await db
    .prepare('UPDATE users SET display_name = ?, nickname = ?, privacy_mode = ?, updated_at = ? WHERE id = ?')
    .bind(displayName, nickname, privacyMode, Date.now(), userId)
    .run()
  return json({ profile: await getProfile(db, userId) }, 200)
}

async function handleCreateGroup(db, userId, body) {
  await ensureUser(db, userId)
  const name = cleanStr(body?.name ?? '', 60)
  if (name.length < 2) return bad('Group name must be at least 2 characters')
  const goal = clampInt(body?.goal, 1, 1_000_000_000, 1_000_000)
  const id = crypto.randomUUID()
  let inviteCode = makeInviteCode()
  for (let i = 0; i < 5; i++) {
    try {
      const now = Date.now()
      await db.batch([
        db
          .prepare(
            `INSERT INTO groups (id, name, goal, invite_code, created_by, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          .bind(id, name, goal, inviteCode, userId, now),
        db
          .prepare(`INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)`)
          .bind(id, userId, now)
      ])
      break
    } catch (err) {
      const msg = String(err?.message ?? err)
      if (msg.includes('UNIQUE') && msg.includes('invite_code')) {
        if (i >= 4) return bad('Could not allocate invite code', 500)
        inviteCode = makeInviteCode()
      } else {
        throw err
      }
    }
  }
  return json({ group: await groupDetail(db, id, userId) }, 201)
}

async function handleJoin(db, userId, body) {
  await ensureUser(db, userId)
  const code = cleanStr(body?.code ?? '', 6).toUpperCase()
  if (!CODE_RE.test(code)) return bad('Invite code must be 6 characters')
  const group = await db.prepare('SELECT id FROM groups WHERE invite_code = ?').bind(code).first()
  if (!group) return bad('No group found for that code', 404)
  await db
    .prepare(
      `INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)
       ON CONFLICT(group_id, user_id) DO NOTHING`
    )
    .bind(group.id, userId, Date.now())
    .run()
  return json({ group: await groupDetail(db, group.id, userId) }, 200)
}

async function handleLeave(db, userId, groupId) {
  const detail = await groupDetail(db, groupId, userId)
  if (!detail) return bad('Group not found', 404)
  const me = detail.members.find((m) => m.isViewer)
  if (!me) return bad('Group not found', 404)
  if (me.role === 'owner' && detail.members.length > 1) {
    return bad('Transfer ownership before leaving, or delete the group', 409)
  }
  const stmts = []
  if (me.role === 'owner' && detail.members.length === 1) {
    stmts.push(db.prepare('DELETE FROM groups WHERE id = ?').bind(groupId))
  } else {
    stmts.push(
      db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').bind(groupId, userId)
    )
  }
  stmts.push(
    db
      .prepare(
        `UPDATE settings SET value = json_remove(value, '$.activeGroup')
         WHERE user_id = ? AND key = 'prefs' AND json_valid(value)`
      )
      .bind(userId)
  )
  await db.batch(stmts)
  return json({ ok: true }, 200)
}

async function handleExport(db, userId) {
  const profile = await getProfile(db, userId)
  const { results: transactions } = await db
    .prepare(
      'SELECT id, amount, source, dhikr, group_id, created_at, received_at FROM transactions WHERE user_id = ? ORDER BY created_at'
    )
    .bind(userId)
    .all()
  const prefs = await getPrefs(db, userId)
  return json(
    { exportedAt: new Date().toISOString(), profile, prefs, transactions },
    200,
    { 'Content-Disposition': `attachment; filename="royal-istighfar-export-${userId}.json"` }
  )
}

// ── router ───────────────────────────────────────────────────

async function route(request, env, url, body) {
  const { method } = request
  const path = url.pathname.replace(/\/+$/, '') || '/'
  const db = env.DB

  if (method === 'GET' && path === '/api/health') {
    try {
      await db.prepare('SELECT 1 AS ok').first()
      return json({ ok: true, db: 'ok', time: Date.now(), uptimeSec: null }, 200)
    } catch (err) {
      console.error('[health] database probe failed:', err?.message)
      return json({ ok: false, db: 'error', time: Date.now() }, 503)
    }
  }

  if (method === 'GET' && path === '/api/community') {
    return json(await communityStats(db), 200)
  }

  // Routes that need a user.
  const userRoutes = [
    ['GET', '/api/bootstrap'],
    ['POST', '/api/increments'],
    ['GET', '/api/stats'],
    ['GET', '/api/achievements'],
    ['PUT', '/api/profile'],
    ['PUT', '/api/settings'],
    ['POST', '/api/groups'],
    ['POST', '/api/groups/join'],
    ['GET', '/api/groups'],
    ['GET', '/api/export']
  ]
  const groupParam = path.match(/^\/api\/groups\/([^/]+)(\/leave)?$/)
  const isGroupParamRoute =
    groupParam && ((method === 'GET' && !groupParam[2]) || (method === 'POST' && groupParam[2]))
  const matched = userRoutes.some(([m, p]) => m === method && p === path) || isGroupParamRoute
  if (!matched) return json({ error: 'Not found' }, 404)

  const userId = requireUser(url, body)
  if (!userId) return INVALID_USER()

  if (method === 'GET' && path === '/api/bootstrap') return handleBootstrap(db, userId)
  if (method === 'POST' && path === '/api/increments') return handleIncrements(db, userId, body)
  if (method === 'GET' && path === '/api/stats') return json(await userStats(db, userId), 200)
  if (method === 'GET' && path === '/api/achievements') {
    await ensureUser(db, userId)
    const prefs = { ...DEFAULT_PREFS, ...((await getPrefs(db, userId)) || {}) }
    return json(await achievements(db, userId, prefs.dailyGoal), 200)
  }
  if (method === 'PUT' && path === '/api/profile') return handleProfile(db, userId, body)
  if (method === 'PUT' && path === '/api/settings') return handleSettings(db, userId, body)
  if (method === 'POST' && path === '/api/groups') return handleCreateGroup(db, userId, body)
  if (method === 'POST' && path === '/api/groups/join') return handleJoin(db, userId, body)
  if (method === 'GET' && path === '/api/groups') {
    return json({ groups: await listGroupsFor(db, userId) }, 200)
  }
  if (method === 'GET' && path === '/api/export') return handleExport(db, userId)

  if (method === 'GET' && isGroupParamRoute && !groupParam[2]) {
    const detail = await groupDetail(db, decodeURIComponent(groupParam[1]), userId)
    if (!detail) return bad('Group not found', 404)
    return json({ group: detail, isMember: detail.members.some((m) => m.isViewer) }, 200)
  }
  if (method === 'POST' && isGroupParamRoute && groupParam[2]) {
    return handleLeave(db, userId, decodeURIComponent(groupParam[1]))
  }
  return json({ error: 'Not found' }, 404)
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const requestId = (() => {
      const incoming = request.headers.get('x-request-id') || ''
      return /^[A-Za-z0-9_-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID()
    })()

    if (!url.pathname.startsWith('/api')) {
      return new Response('ROYAL ISTIGHFAR API (Worker proof of concept)', {
        status: 404,
        headers: { 'x-request-id': requestId }
      })
    }

    const cors = corsHeaders(request.headers.get('origin'), env)
    const withCommon = (res) => {
      res.headers.set('x-request-id', requestId)
      if (cors) for (const [k, v] of Object.entries(cors)) res.headers.set(k, v)
      return res
    }

    if (request.method === 'OPTIONS') {
      return withCommon(new Response(null, { status: cors ? 204 : 403 }))
    }

    try {
      const parsed = await readBody(request)
      if (!parsed.ok) return withCommon(parsed.res)
      return withCommon(await route(request, env, url, parsed.body))
    } catch (err) {
      console.error(JSON.stringify({ level: 'error', requestId, msg: String(err?.message ?? err) }))
      return withCommon(json({ error: 'Internal server error' }, 500))
    }
  }
}
