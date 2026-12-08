#!/usr/bin/env node
// ROYAL ISTIGHFAR — API + static server.
// - Runs pending migrations automatically on boot (idempotent).
// - Serves the built PWA from dist/ behind the same origin as /api.
// - POST /api/increments is idempotent: client UUIDs are the keys.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import express from 'express'
import { getDb, tx, ROOT, MIGRATIONS_DIR } from './db.js'
import { runMigrations } from './lib/migrate.js'
import {
  userStats,
  communityStats,
  listGroupsFor,
  groupDetail,
  achievements,
  utcDay
} from './lib/queries.js'

const PORT = Number(process.env.PORT || 8787)
const app = express()
app.disable('x-powered-by')

// ── Security headers ──────────────────────────────────────────
// Same-origin app: no framing, no sniffing, strict CSP for the shell,
// and a maximally restrictive CSP on API responses (JSON only).
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader(
    'Permissions-Policy',
    'geolocation=(), camera=(), microphone=(), payment=(), usb=(), interest-cohort=()'
  )
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
    )
  } else {
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' data: https://fonts.gstatic.com",
        "img-src 'self' data: blob:",
        "connect-src 'self'",
        "manifest-src 'self'",
        "worker-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'"
      ].join('; ')
    )
  }
  next()
})

// ── CORS: minimal allowlist for the native app shells ─────────
// Web/PWA is same-origin (no CORS needed). The Android/iOS WebView loads
// bundled assets from its own scheme (capacitor://localhost or
// https://localhost) and must be allowed to call this API — but NO other
// web origin may, so a malicious site cannot drive JSON POSTs (those
// require a successful preflight, which we refuse for unknown origins).
const NATIVE_ORIGINS = new Set([
  'capacitor://localhost',
  'https://localhost',
  'http://localhost',
  'http://127.0.0.1',
  'null' // some WebView contexts send Origin: null
])
for (const o of (process.env.ALLOWED_APP_ORIGINS || '').split(',')) {
  const v = o.trim()
  if (v) NATIVE_ORIGINS.add(v)
}
app.use((req, res, next) => {
  const origin = req.headers.origin
  if (origin && NATIVE_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'content-type')
    res.setHeader('Access-Control-Max-Age', '600')
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204)
  return next()
})

app.use(express.json({ limit: '256kb' }))

// ── boot: migrate, then open ──────────────────────────────────
const db = getDb()
const migrationResult = runMigrations(db, MIGRATIONS_DIR)
if (migrationResult.applied.length) {
  console.log(`[migrate] applied: ${migrationResult.applied.join(', ')}`)
}

// ── validation helpers ────────────────────────────────────────
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ID_RE = /^[A-Za-z0-9_-]{8,64}$/
const CODE_RE = /^[A-Z0-9]{6}$/
const SOURCE_OK = new Set(['counter', 'sebha', 'import'])
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f]/g

function bad(res, msg, status = 400) {
  return res.status(status).json({ error: msg })
}

// Strip control characters and cap length — never trust client strings.
function cleanStr(v, max) {
  if (typeof v !== 'string') return ''
  return v.replace(CONTROL_RE, '').trim().slice(0, max)
}

function clampInt(v, min, max, fallback) {
  const n = Number.parseInt(v, 10)
  if (Number.isNaN(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

// ── simple per-user rate limit (items / minute, per bucket) ───
// Buckets are pruned so an attacker cycling userIds cannot grow memory.
const rateBuckets = new Map()
function rateLimit(userId, n, bucket = 'inc', max = 3000) {
  const key = `${bucket}:${userId}`
  const now = Date.now()
  const b = rateBuckets.get(key) || { start: now, count: 0 }
  if (now - b.start > 60_000) {
    b.start = now
    b.count = 0
  }
  b.count += n
  rateBuckets.set(key, b)
  return b.count <= max
}
setInterval(() => {
  const now = Date.now()
  for (const [key, b] of rateBuckets) {
    if (now - b.start > 120_000) rateBuckets.delete(key)
  }
}, 60_000).unref?.()

// ── helpers ───────────────────────────────────────────────────
function requireUser(req, res) {
  const userId = String(req.query.userId ?? req.body?.userId ?? '')
  if (!ID_RE.test(userId)) {
    bad(res, 'Invalid or missing userId')
    return null
  }
  return userId
}

function ensureUser(userId) {
  const now = Date.now()
  db.prepare(
    `INSERT INTO users (id, display_name, nickname, privacy_mode, created_at, updated_at)
     VALUES (?, '', '', 1, ?, ?)
     ON CONFLICT(id) DO NOTHING`
  ).run(userId, now, now)
}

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

function getPrefs(userId) {
  const row = db
    .prepare(`SELECT value FROM settings WHERE user_id = ? AND key = 'prefs'`)
    .get(userId)
  if (row) {
    try {
      return JSON.parse(row.value)
    } catch {
      /* fall through to defaults */
    }
  }
  return null
}

function savePrefs(userId, prefs) {
  db.prepare(
    `INSERT INTO settings (user_id, key, value, updated_at) VALUES (?, 'prefs', ?, ?)
     ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(userId, JSON.stringify(prefs), Date.now())
}

// ══════════════════════════════════════════════════════════════
// ROUTES
// ══════════════════════════════════════════════════════════════

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, time: Date.now() })
})

// One round-trip bootstrap for the app shell.
app.get('/api/bootstrap', (req, res) => {
  const userId = requireUser(req, res)
  if (!userId) return
  ensureUser(userId)

  const profile = db
    .prepare('SELECT id, display_name, nickname, privacy_mode, created_at FROM users WHERE id = ?')
    .get(userId)
  const prefs = { ...DEFAULT_PREFS, ...(getPrefs(userId) || {}) }

  res.json({
    profile,
    prefs,
    stats: userStats(userId),
    community: communityStats(),
    groups: listGroupsFor(userId)
  })
})

// ── Idempotent increment ingestion ────────────────────────────
app.post('/api/increments', (req, res) => {
  const userId = requireUser(req, res)
  if (!userId) return

  const items = req.body?.items
  if (!Array.isArray(items) || items.length === 0) return bad(res, 'items must be a non-empty array')
  if (items.length > 1000) return bad(res, 'Batch too large (max 1000)', 413)
  // Two ceilings: total items/min (a week-long offline queue must be able
  // to drain: 12k items ≈ 12 full batches/min) and request/min (anti-flood).
  // These guard the server against overload; Sybil fraud is bounded by
  // authentication, which is a documented roadmap item — not by rate limits.
  if (!rateLimit(userId, items.length, 'inc', 12_000)) return bad(res, 'Rate limit exceeded', 429)
  if (!rateLimit(userId, 1, 'inc-req', 300)) return bad(res, 'Rate limit exceeded', 429)

  ensureUser(userId)

  // Validate everything BEFORE opening the write transaction.
  const normalized = []
  for (const raw of items) {
    const id = String(raw?.id ?? '')
    if (!UUID_RE.test(id)) return bad(res, 'Every item needs a UUID id (idempotency key)')
    const amount = Number.parseInt(raw?.amount, 10)
    if (!Number.isInteger(amount) || amount < 1 || amount > 500) {
      return bad(res, 'amount must be an integer between 1 and 500')
    }
    const source = String(raw?.source || 'counter')
    if (!SOURCE_OK.has(source)) return bad(res, 'Unknown source')
    const dhikr = cleanStr(raw?.dhikr || '', 120)
    const createdAt = Number.parseInt(raw?.createdAt, 10)
    if (
      !Number.isInteger(createdAt) ||
      createdAt < 1_600_000_000_000 ||
      createdAt > Date.now() + 300_000
    ) {
      return bad(res, 'createdAt out of range')
    }
    let groupId = raw?.groupId ? String(raw.groupId) : null
    if (groupId) {
      if (!ID_RE.test(groupId)) return bad(res, 'Invalid groupId')
      const member = db
        .prepare('SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?')
        .get(groupId, userId)
      if (!member) return bad(res, 'Not a member of that group', 403)
    }
    normalized.push({ id, amount, source, dhikr, groupId, createdAt })
  }

  // Idempotent write: ON CONFLICT DO NOTHING → duplicates are harmless.
  let applied = 0
  const now = Date.now()
  tx((d) => {
    const stmt = d.prepare(
      `INSERT INTO transactions (id, user_id, amount, source, dhikr, group_id, created_at, received_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO NOTHING`
    )
    for (const t of normalized) {
      const r = stmt.run(t.id, userId, t.amount, t.source, t.dhikr, t.groupId, t.createdAt, now)
      applied += Number(r.changes || 0)
    }
  })

  const stats = userStats(userId)
  res.json({
    applied,
    duplicates: normalized.length - applied,
    daily: stats.daily,
    lifetime: stats.lifetime
  })
})

// ── Stats / achievements ──────────────────────────────────────
app.get('/api/stats', (req, res) => {
  const userId = requireUser(req, res)
  if (!userId) return
  res.json(userStats(userId))
})

app.get('/api/achievements', (req, res) => {
  const userId = requireUser(req, res)
  if (!userId) return
  const prefs = { ...DEFAULT_PREFS, ...(getPrefs(userId) || {}) }
  res.json(achievements(userId, prefs.dailyGoal))
})

app.get('/api/community', (_req, res) => {
  res.json(communityStats())
})

// ── Profile & settings ────────────────────────────────────────
app.put('/api/profile', (req, res) => {
  const userId = requireUser(req, res)
  if (!userId) return
  ensureUser(userId)
  const displayName = cleanStr(req.body?.displayName ?? '', 60)
  const nickname = cleanStr(req.body?.nickname ?? '', 40)
  const privacyMode = clampInt(req.body?.privacyMode, 0, 2, 1)
  db.prepare(
    `UPDATE users SET display_name = ?, nickname = ?, privacy_mode = ?, updated_at = ?
     WHERE id = ?`
  ).run(displayName, nickname, privacyMode, Date.now(), userId)
  const profile = db
    .prepare('SELECT id, display_name, nickname, privacy_mode, created_at FROM users WHERE id = ?')
    .get(userId)
  res.json({ profile })
})

app.put('/api/settings', (req, res) => {
  const userId = requireUser(req, res)
  if (!userId) return
  ensureUser(userId)
  const incoming = req.body?.prefs
  if (!incoming || typeof incoming !== 'object') return bad(res, 'prefs object required')

  const prefs = { ...DEFAULT_PREFS, ...(getPrefs(userId) || {}) }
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
    const member = db
      .prepare('SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?')
      .get(prefs.activeGroup, userId)
    if (!member) return bad(res, 'Not a member of that group', 403)
  }

  savePrefs(userId, prefs)
  res.json({ prefs })
})

// ── Private groups ────────────────────────────────────────────
function makeInviteCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // no confusable 0/O/1/I
  let out = ''
  for (const b of crypto.randomBytes(6)) out += alphabet[b % alphabet.length]
  return out
}

app.post('/api/groups', (req, res) => {
  const userId = requireUser(req, res)
  if (!userId) return
  ensureUser(userId)
  const name = cleanStr(req.body?.name ?? '', 60)
  if (name.length < 2) return bad(res, 'Group name must be at least 2 characters')
  const goal = clampInt(req.body?.goal, 1, 1_000_000_000, 1_000_000)

  const id = crypto.randomUUID()
  let inviteCode = makeInviteCode()
  for (let i = 0; i < 5; i++) {
    try {
      tx((d) => {
        d.prepare(
          `INSERT INTO groups (id, name, goal, invite_code, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).run(id, name, goal, inviteCode, userId, Date.now())
        d.prepare(
          `INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)`
        ).run(id, userId, Date.now())
      })
      break
    } catch (err) {
      const msg = String(err.message)
      if (msg.includes('UNIQUE') && msg.includes('invite_code')) {
        if (i >= 4) return bad(res, 'Could not allocate invite code', 500)
        inviteCode = makeInviteCode()
      } else {
        throw err
      }
    }
  }
  res.status(201).json({ group: groupDetail(id, userId) })
})

app.post('/api/groups/join', (req, res) => {
  const userId = requireUser(req, res)
  if (!userId) return
  ensureUser(userId)
  const code = cleanStr(req.body?.code ?? '', 6).toUpperCase()
  if (!CODE_RE.test(code)) return bad(res, 'Invite code must be 6 characters')

  const group = db.prepare('SELECT id FROM groups WHERE invite_code = ?').get(code)
  if (!group) return bad(res, 'No group found for that code', 404)

  db.prepare(
    `INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)
     ON CONFLICT(group_id, user_id) DO NOTHING`
  ).run(group.id, userId, Date.now())

  res.json({ group: groupDetail(group.id, userId) })
})

app.get('/api/groups', (req, res) => {
  const userId = requireUser(req, res)
  if (!userId) return
  res.json({ groups: listGroupsFor(userId) })
})

app.get('/api/groups/:id', (req, res) => {
  const userId = requireUser(req, res)
  if (!userId) return
  const detail = groupDetail(req.params.id, userId)
  if (!detail) return bad(res, 'Group not found', 404)
  const isMember = detail.members.some((m) => m.isViewer)
  res.json({ group: detail, isMember })
})

app.post('/api/groups/:id/leave', (req, res) => {
  const userId = requireUser(req, res)
  if (!userId) return
  const detail = groupDetail(req.params.id, userId)
  if (!detail) return bad(res, 'Group not found', 404)
  const me = detail.members.find((m) => m.isViewer)
  if (!me) return bad(res, 'Not a member', 403)
  if (me.role === 'owner' && detail.members.length > 1) {
    return bad(res, 'Owners cannot leave a group they created while others remain', 409)
  }
  tx((d) => {
    if (me.role === 'owner' && detail.members.length === 1) {
      // Last member (owner) leaves → remove the now-empty group entirely.
      d.prepare('DELETE FROM groups WHERE id = ?').run(req.params.id)
    } else {
      d.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').run(
        req.params.id,
        userId
      )
    }
    d.prepare(
      `UPDATE settings SET value = json_remove(value, '$.activeGroup')
       WHERE user_id = ? AND key = 'prefs' AND json_valid(value)`
    ).run(userId)
  })
  res.json({ ok: true })
})

// ── Data export (the user owns their data) ────────────────────
app.get('/api/export', (req, res) => {
  const userId = requireUser(req, res)
  if (!userId) return
  if (!rateLimit(userId, 6, 'exp', 12)) return bad(res, 'Rate limit exceeded', 429)
  const profile = db
    .prepare('SELECT id, display_name, nickname, privacy_mode, created_at FROM users WHERE id = ?')
    .get(userId)
  const transactions = db
    .prepare(
      'SELECT id, amount, source, dhikr, group_id, created_at, received_at FROM transactions WHERE user_id = ? ORDER BY created_at'
    )
    .all(userId)
  const prefs = getPrefs(userId)
  res.setHeader('Content-Disposition', `attachment; filename="royal-istighfar-export-${userId}.json"`)
  res.json({ exportedAt: new Date().toISOString(), profile, prefs, transactions })
})

// ── Static PWA (production) ───────────────────────────────────
const distDir = path.join(ROOT, 'dist')
if (fs.existsSync(path.join(distDir, 'index.html'))) {
  // The service worker and manifest must always revalidate, otherwise
  // browsers keep a stale SW for up to the static max-age (updates break).
  const revalidate = (file, type) => (req, res, next) => {
    if (req.method !== 'GET') return next()
    res.setHeader('Cache-Control', 'no-cache, must-revalidate')
    res.setHeader('Content-Type', type)
    return res.sendFile(path.join(distDir, file))
  }
  app.get('/sw.js', revalidate('sw.js', 'application/javascript; charset=utf-8'))
  app.get(
    '/manifest.webmanifest',
    revalidate('manifest.webmanifest', 'application/manifest+json; charset=utf-8')
  )

  app.use(
    express.static(distDir, {
      maxAge: '1h',
      index: 'index.html',
      setHeaders(res, filePath) {
        // The HTML shell must always revalidate — hashed assets can be
        // cached, but a stale index.html pointing at removed hashes
        // breaks the app for up to max-age.
        if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache')
      }
    })
  )
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) return next()
    res.setHeader('Cache-Control', 'no-cache')
    return res.sendFile(path.join(distDir, 'index.html'))
  })
} else {
  app.get('/', (_req, res) => {
    res
      .status(200)
      .send('ROYAL ISTIGHFAR API running. No dist/ built yet — run: npm run build')
  })
}

// ── error handling (never leak stack traces) ──────────────────
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  if (err?.type === 'entity.parse.failed') return bad(res, 'Invalid JSON body')
  console.error('[error]', err)
  res.status(500).json({ error: 'Internal server error' })
})

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[royal-istighfar] listening on http://0.0.0.0:${PORT}`)
  console.log(`[royal-istighfar] today(UTC)=${utcDay()} migrations=${migrationResult.total}`)
})
