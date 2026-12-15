// Admin dashboard API. Every route needs a valid account session AND is_admin = 1
// read from the database on each request. Nothing in the API can grant admin;
// use scripts/make-admin.mjs on the server.
//
// Admins can see flagged accounts and held users (user ids and display labels),
// review flags, set or clear ranking holds, and create or cancel GLOBAL
// competitions. Every change is written to audit_log with action 'admin.*'.

import crypto from 'node:crypto'
import { getDb } from '../db.js'
import { publicLabel } from './social.js'
import { competitionStatus, parseWindow, HttpError } from './competitions.js'

export function registerAdminRoutes(app, ctx) {
  const { requireSession, authLimit, bad, tx, invalidate } = ctx
  const db = getDb()
  const now = () => Date.now()
  const MAX_ACTIVE_GLOBAL = 20

  const route = (fn) => (req, res) => {
    try {
      fn(req, res)
    } catch (err) {
      if (err instanceof HttpError) return bad(res, err.message, err.status)
      throw err
    }
  }

  /** Session first (401 if missing), then the database admin flag (403 if not admin). */
  function requireAdmin(req, res) {
    const sess = requireSession(req, res)
    if (!sess) return null
    const acc = db.prepare('SELECT is_admin FROM accounts WHERE id = ?').get(sess.account_id)
    if (!acc || acc.is_admin !== 1) {
      bad(res, 'Admins only', 403)
      return null
    }
    return sess
  }

  function audit(d, actor, action, targetId, detail = {}) {
    d.prepare(
      `INSERT INTO audit_log (id, created_at, actor_id, action, group_id, target_id, detail)
       VALUES (?, ?, ?, ?, NULL, ?, ?)`
    ).run(crypto.randomUUID(), now(), actor, action, targetId, JSON.stringify(detail))
  }

  const labelOf = (userId) =>
    publicLabel(db.prepare('SELECT display_name, nickname, privacy_mode FROM users WHERE id = ?').get(userId))

  app.get('/api/admin/overview', route((req, res) => {
    const sess = requireAdmin(req, res)
    if (!sess) return
    const count = (sql, ...args) => Number(db.prepare(sql).get(...args).c)
    res.json({
      users: count('SELECT COUNT(*) AS c FROM users'),
      accounts: count('SELECT COUNT(*) AS c FROM accounts'),
      liveGroups: count('SELECT COUNT(*) AS c FROM groups WHERE deleted_at IS NULL'),
      activeCompetitions: count(
        "SELECT COUNT(*) AS c FROM competitions WHERE status = 'active' AND ends_at > ?",
        now()
      ),
      openFlags: count("SELECT COUNT(*) AS c FROM fraud_flags WHERE status = 'open'"),
      heldUsers: count('SELECT COUNT(*) AS c FROM users WHERE ranking_hold = 1')
    })
  }))

  app.get('/api/admin/flags', route((req, res) => {
    const sess = requireAdmin(req, res)
    if (!sess) return
    const status = String(req.query.status || 'open')
    if (!['open', 'dismissed', 'confirmed'].includes(status)) return bad(res, 'Unknown status')
    const rows = db
      .prepare(
        `SELECT f.id, f.user_id, f.kind, f.detail, f.created_at, f.status
           FROM fraud_flags f WHERE f.status = ? ORDER BY f.created_at DESC LIMIT 100`
      )
      .all(status)
    res.json({
      flags: rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        label: labelOf(r.user_id),
        kind: r.kind,
        detail: JSON.parse(r.detail || '{}'),
        createdAt: r.created_at,
        status: r.status
      }))
    })
  }))

  // Dismiss: a false alarm. Confirm: real misuse, which also sets a ranking hold.
  app.post('/api/admin/flags/:id', route((req, res) => {
    const sess = requireAdmin(req, res)
    if (!sess) return
    const decision = req.body?.status
    if (decision !== 'dismissed' && decision !== 'confirmed') return bad(res, 'Status must be dismissed or confirmed')
    tx((d) => {
      const f = d.prepare("SELECT id, user_id FROM fraud_flags WHERE id = ? AND status = 'open'").get(String(req.params.id))
      if (!f) throw new HttpError(404, 'Flag not found or already reviewed')
      d.prepare('UPDATE fraud_flags SET status = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?').run(
        decision,
        sess.account_id,
        now(),
        f.id
      )
      if (decision === 'confirmed') {
        d.prepare('UPDATE users SET ranking_hold = 1 WHERE id = ?').run(f.user_id)
      }
      audit(d, sess.account_id, `admin.flag.${decision}`, f.user_id, { flag: f.id })
    })
    invalidate?.()
    res.json({ ok: true })
  }))

  app.get('/api/admin/holds', route((req, res) => {
    const sess = requireAdmin(req, res)
    if (!sess) return
    const rows = db.prepare('SELECT id FROM users WHERE ranking_hold = 1 ORDER BY updated_at DESC LIMIT 100').all()
    res.json({ holds: rows.map((r) => ({ userId: r.id, label: labelOf(r.id) })) })
  }))

  // Set or clear a ranking hold. The user's contributions are never changed.
  app.post('/api/admin/users/:userId/hold', route((req, res) => {
    const sess = requireAdmin(req, res)
    if (!sess) return
    const target = String(req.params.userId)
    if (typeof req.body?.held !== 'boolean') return bad(res, 'held must be true or false')
    const self = db.prepare('SELECT user_id FROM accounts WHERE id = ?').get(sess.account_id)
    if (self?.user_id === target) return bad(res, 'Admins cannot hold their own account')
    tx((d) => {
      const u = d.prepare('SELECT id FROM users WHERE id = ?').get(target)
      if (!u) throw new HttpError(404, 'User not found')
      d.prepare('UPDATE users SET ranking_hold = ?, updated_at = ? WHERE id = ?').run(req.body.held ? 1 : 0, now(), target)
      audit(d, sess.account_id, req.body.held ? 'admin.hold' : 'admin.unhold', target)
    })
    res.json({ ok: true, held: req.body.held })
  }))

  // Global competitions: created by admins only.
  app.post('/api/admin/competitions', route((req, res) => {
    const sess = requireAdmin(req, res)
    if (!sess) return
    if (!authLimit('admin-comp', sess.account_id, 20)) return bad(res, 'Too many attempts. Try again later.', 429)
    const w = parseWindow(req.body, now())
    const active = Number(
      db.prepare("SELECT COUNT(*) AS c FROM competitions WHERE scope = 'global' AND status = 'active' AND ends_at > ?").get(now()).c
    )
    if (active >= MAX_ACTIVE_GLOBAL) return bad(res, 'The maximum number of global competitions is active', 409)
    const id = crypto.randomUUID()
    tx((d) => {
      d.prepare(
        `INSERT INTO competitions (id, scope, group_id, title, description, starts_at, ends_at, created_by, created_at)
         VALUES (?, 'global', NULL, ?, ?, ?, ?, ?, ?)`
      ).run(id, w.title, w.description, w.startsAt, w.endsAt, sess.account_id, now())
      audit(d, sess.account_id, 'admin.competition.create', null, { competition: id })
    })
    const c = db.prepare('SELECT * FROM competitions WHERE id = ?').get(id)
    res.status(201).json({ competition: { id, title: c.title, startsAt: c.starts_at, endsAt: c.ends_at, status: competitionStatus(c) } })
  }))

  app.post('/api/admin/competitions/:id/cancel', route((req, res) => {
    const sess = requireAdmin(req, res)
    if (!sess) return
    tx((d) => {
      const r = d.prepare(
        "UPDATE competitions SET status = 'cancelled' WHERE id = ? AND scope = 'global' AND status = 'active'"
      ).run(String(req.params.id))
      if (Number(r.changes) !== 1) throw new HttpError(404, 'Competition not found or already cancelled')
      audit(d, sess.account_id, 'admin.competition.cancel', null, { competition: String(req.params.id) })
    })
    res.json({ ok: true })
  }))

  app.get('/api/admin/audit', route((req, res) => {
    const sess = requireAdmin(req, res)
    if (!sess) return
    const rows = db
      .prepare(
        `SELECT created_at, actor_id, action, target_id FROM audit_log
          WHERE action LIKE 'admin.%' OR action LIKE 'antifraud.%'
          ORDER BY created_at DESC LIMIT 100`
      )
      .all()
    res.json({
      audit: rows.map((r) => ({
        at: r.created_at,
        action: r.action,
        actor: r.actor_id ? 'مشرف' : 'النظام',
        target: r.target_id ? labelOf(r.target_id) : null
      }))
    })
  }))
}
