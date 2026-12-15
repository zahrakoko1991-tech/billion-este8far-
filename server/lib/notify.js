// In-app notifications. Payloads are restricted to an allowlist of keys and
// short values, so no invite code, email, or secret can be stored here.
import crypto from 'node:crypto'

export const KINDS = new Set([
  'friend.request',
  'friend.accepted',
  'group.invite',
  'group.request',
  'group.request_decided',
  'group.role',
  'group.removed',
  'group.owner',
  'competition.new'
])

const ALLOWED_KEYS = new Set(['label', 'groupName', 'title', 'role', 'approved'])
const ROLE_VALUES = new Set(['admin', 'member'])

function sanitize(data) {
  const out = {}
  for (const [k, v] of Object.entries(data || {})) {
    if (!ALLOWED_KEYS.has(k)) continue
    if (typeof v === 'string') out[k] = v.slice(0, 80)
    else if (typeof v === 'boolean') out[k] = v
    else continue
  }
  if (out.role && !ROLE_VALUES.has(out.role)) delete out.role
  return out
}

/** Writes one notification inside the caller's transaction (handle `d`). */
export function notify(d, userId, kind, data = {}) {
  if (!userId || !KINDS.has(kind)) return
  d.prepare(
    `INSERT INTO notifications (id, user_id, kind, data, created_at) VALUES (?, ?, ?, ?, ?)`
  ).run(crypto.randomUUID(), userId, kind, JSON.stringify(sanitize(data)), Date.now())
}

export function listNotifications(db, userId, limit = 50) {
  const rows = db
    .prepare(
      `SELECT id, kind, data, created_at, read_at FROM notifications
        WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`
    )
    .all(userId, limit)
  const unread = Number(
    db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND read_at IS NULL').get(userId).c
  )
  return {
    unread,
    items: rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      data: JSON.parse(r.data || '{}'),
      createdAt: r.created_at,
      readAt: r.read_at
    }))
  }
}

/** Routes: list and mark-as-read. Works for account sessions and device-mode users. */
export function registerNotificationRoutes(app, ctx) {
  const { requireUser, bad, getDb, tx } = ctx
  const db = getDb()

  app.get('/api/notifications', (req, res) => {
    const userId = requireUser(req, res)
    if (!userId) return
    res.json(listNotifications(db, userId))
  })

  // Body: { ids: [...] } to mark specific items, or { all: true }.
  app.post('/api/notifications/read', (req, res) => {
    const userId = requireUser(req, res)
    if (!userId) return
    const now = Date.now()
    if (req.body?.all === true) {
      db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL').run(now, userId)
    } else if (Array.isArray(req.body?.ids) && req.body.ids.length <= 100) {
      const ids = req.body.ids.map(String).filter((x) => /^[A-Za-z0-9-]{8,64}$/.test(x))
      tx((d) => {
        const stmt = d.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND id = ? AND read_at IS NULL')
        for (const id of ids) stmt.run(now, userId, id)
      })
    } else {
      return bad(res, 'Send {all: true} or {ids: [...]}')
    }
    res.json(listNotifications(db, userId))
  })
}
