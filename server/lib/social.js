// Friends and blocks. Every route here requires an account session: the
// acting user is ALWAYS the session's user, never a value from the request.
//
// Privacy rules enforced here:
//  - A friend code is the only way to find someone. There is no user search.
//  - A block is silent: the blocked person receives the same answer as for an
//    unknown code, so they cannot tell that they were blocked.
//  - Pending requests are visible only to the two people involved.

import crypto from 'node:crypto'
import { getDb } from '../db.js'
import { notify } from './notify.js'
import { refFor, resolveRef } from './refs.js'

export const FRIEND_CODE_RE = /^[A-HJ-NP-Z2-9]{10}$/ // no 0/O/1/I
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export function pairKey(a, b) {
  return a < b ? [a, b] : [b, a]
}

/** Label shown for a user, honouring that user's privacy mode (same rules as groups). */
export function publicLabel(row) {
  if (!row) return 'Anonymous'
  const mode = row.privacy_mode ?? 1
  if (mode === 0) return 'Anonymous'
  if (mode === 2) return row.display_name || 'Anonymous'
  return row.nickname || row.display_name || 'Anonymous'
}

export function areFriends(a, b) {
  const [x, y] = pairKey(a, b)
  const row = getDb()
    .prepare("SELECT 1 FROM friendships WHERE user_a = ? AND user_b = ? AND status = 'accepted'")
    .get(x, y)
  return Boolean(row)
}

/** True if either side has blocked the other. */
export function isBlockedEither(a, b) {
  const row = getDb()
    .prepare(
      `SELECT 1 FROM blocks
        WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)`
    )
    .get(a, b, b, a)
  return Boolean(row)
}

/** Creates a friend code for an account that has none. Returns the code. */
export function ensureFriendCode(userId) {
  const db = getDb()
  const existing = db.prepare('SELECT friend_code FROM users WHERE id = ?').get(userId)
  if (existing?.friend_code) return existing.friend_code
  for (let attempt = 0; attempt < 5; attempt++) {
    const bytes = crypto.randomBytes(10)
    let code = ''
    for (const b of bytes) code += CODE_ALPHABET[b % CODE_ALPHABET.length]
    try {
      db.prepare('UPDATE users SET friend_code = ?, updated_at = ? WHERE id = ? AND friend_code IS NULL').run(
        code,
        Date.now(),
        userId
      )
      const row = db.prepare('SELECT friend_code FROM users WHERE id = ?').get(userId)
      if (row?.friend_code) return row.friend_code
    } catch (err) {
      if (!String(err.message).includes('UNIQUE')) throw err
    }
  }
  throw new Error('could not allocate a friend code')
}

export function registerSocialRoutes(app, ctx) {
  const { requireSession, authLimit, bad, tx, ensureUser } = ctx
  const db = getDb()
  const now = () => Date.now()

  function userRow(id) {
    return db
      .prepare('SELECT id, display_name, nickname, privacy_mode FROM users WHERE id = ?')
      .get(id)
  }

  // The social overview for the signed-in user. Everything here is theirs.
  app.get('/api/social', (req, res) => {
    const sess = requireSession(req, res)
    if (!sess) return
    const me = sess.user_id
    const friendCode = ensureFriendCode(me)

    const rows = db
      .prepare(
        `SELECT f.user_a, f.user_b, f.status, f.requested_by, f.created_at
           FROM friendships f
          WHERE f.user_a = ? OR f.user_b = ?`
      )
      .all(me, me)

    const friends = []
    const incoming = []
    const outgoing = []
    for (const r of rows) {
      const other = r.user_a === me ? r.user_b : r.user_a
      const u = userRow(other)
      const entry = { userId: refFor(me, other), label: publicLabel(u), since: r.created_at }
      if (r.status === 'accepted') friends.push(entry)
      else if (r.requested_by === me) outgoing.push(entry)
      else incoming.push(entry)
    }

    const blocked = db
      .prepare('SELECT blocked_id, created_at FROM blocks WHERE blocker_id = ? ORDER BY created_at DESC')
      .all(me)
      .map((b) => ({ userId: refFor(me, b.blocked_id), label: publicLabel(userRow(b.blocked_id)), since: b.created_at }))

    const byName = (a, b) => a.label.localeCompare(b.label)
    res.json({
      friendCode,
      friends: friends.sort(byName),
      incoming: incoming.sort((a, b) => b.since - a.since),
      outgoing: outgoing.sort((a, b) => b.since - a.since),
      blocked
    })
  })

  // Rotating the code invalidates the old one. Useful after it has been shared widely.
  app.post('/api/social/friend-code/rotate', (req, res) => {
    const sess = requireSession(req, res)
    if (!sess) return
    db.prepare('UPDATE users SET friend_code = NULL WHERE id = ?').run(sess.user_id)
    res.json({ friendCode: ensureFriendCode(sess.user_id) })
  })

  app.post('/api/friends/requests', (req, res) => {
    const sess = requireSession(req, res)
    if (!sess) return
    const me = sess.user_id
    if (!authLimit('friend-request', me, 10)) return bad(res, 'Too many requests. Try again later.', 429)
    const code = String(req.body?.code ?? '').trim().toUpperCase()
    if (!FRIEND_CODE_RE.test(code)) return bad(res, 'Enter a valid friend code (10 characters)')

    const target = db.prepare('SELECT id FROM users WHERE friend_code = ?').get(code)
    // Unknown code and "they blocked me" get the same answer: no block disclosure.
    if (!target || target.id === me) {
      if (target?.id === me) return bad(res, 'You cannot add yourself')
      return bad(res, 'No user found for that code', 404)
    }
    const other = target.id
    if (db.prepare('SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?').get(other, me)) {
      return bad(res, 'No user found for that code', 404)
    }
    if (db.prepare('SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?').get(me, other)) {
      return bad(res, 'You have blocked this user. Unblock them first.', 409)
    }

    const [a, b] = pairKey(me, other)
    const existing = db.prepare('SELECT status, requested_by FROM friendships WHERE user_a = ? AND user_b = ?').get(a, b)
    if (existing?.status === 'accepted') return bad(res, 'You are already friends', 409)
    if (existing?.status === 'pending') {
      if (existing.requested_by === me) return bad(res, 'Request already sent', 409)
      // They asked us first: asking back means accepting.
      const r = db
        .prepare(
          "UPDATE friendships SET status = 'accepted', updated_at = ? WHERE user_a = ? AND user_b = ? AND status = 'pending' AND requested_by = ?"
        )
        .run(now(), a, b, other)
      if (Number(r.changes) === 1) {
        notify(db, other, 'friend.accepted', { label: publicLabel(userRow(me)) })
        return res.json({ status: 'accepted', userId: refFor(me, other) })
      }
      return bad(res, 'Request already sent', 409)
    }
    ensureUser(me)
    try {
      tx((d) => {
        d.prepare(
          `INSERT INTO friendships (user_a, user_b, status, requested_by, created_at, updated_at)
           VALUES (?, ?, 'pending', ?, ?, ?)`
        ).run(a, b, me, now(), now())
        notify(d, other, 'friend.request', { label: publicLabel(userRow(me)) })
      })
    } catch (err) {
      if (String(err.message).includes('UNIQUE') || String(err.message).includes('PRIMARY')) {
        return bad(res, 'Request already sent', 409)
      }
      throw err
    }
    res.status(201).json({ status: 'pending', userId: refFor(me, other) })
  })

  app.post('/api/friends/requests/:userId/accept', (req, res) => {
    const sess = requireSession(req, res)
    if (!sess) return
    const me = sess.user_id
    const other = resolveRef(me, req.params.userId)
    if (!other) return bad(res, 'No pending request from that user', 404)
    const [a, b] = pairKey(me, other)
    // Conditional update: only the person who was asked can accept, and only once.
    const r = db
      .prepare(
        `UPDATE friendships SET status = 'accepted', updated_at = ?
          WHERE user_a = ? AND user_b = ? AND status = 'pending' AND requested_by = ?`
      )
      .run(now(), a, b, other)
    if (Number(r.changes) !== 1) return bad(res, 'No pending request from that user', 404)
    notify(db, other, 'friend.accepted', { label: publicLabel(userRow(me)) })
    res.json({ ok: true })
  })

  // Decline (incoming) and cancel (outgoing) both delete the pending row.
  app.post('/api/friends/requests/:userId/decline', (req, res) => {
    const sess = requireSession(req, res)
    if (!sess) return
    const other = resolveRef(sess.user_id, req.params.userId)
    if (!other) return bad(res, 'No pending request from that user', 404)
    const [a, b] = pairKey(sess.user_id, other)
    const r = db
      .prepare(
        "DELETE FROM friendships WHERE user_a = ? AND user_b = ? AND status = 'pending' AND requested_by = ?"
      )
      .run(a, b, other)
    if (Number(r.changes) !== 1) return bad(res, 'No pending request from that user', 404)
    res.json({ ok: true })
  })

  app.delete('/api/friends/requests/:userId', (req, res) => {
    const sess = requireSession(req, res)
    if (!sess) return
    const other = resolveRef(sess.user_id, req.params.userId)
    if (!other) return bad(res, 'No pending request from that user', 404)
    const [a, b] = pairKey(sess.user_id, other)
    const r = db
      .prepare(
        "DELETE FROM friendships WHERE user_a = ? AND user_b = ? AND status = 'pending' AND requested_by = ?"
      )
      .run(a, b, sess.user_id)
    if (Number(r.changes) !== 1) return bad(res, 'No outgoing request to that user', 404)
    res.json({ ok: true })
  })

  app.delete('/api/friends/:userId', (req, res) => {
    const sess = requireSession(req, res)
    if (!sess) return
    const other = resolveRef(sess.user_id, req.params.userId)
    if (!other) return bad(res, 'Not friends with that user', 404)
    const [a, b] = pairKey(sess.user_id, other)
    const r = db
      .prepare("DELETE FROM friendships WHERE user_a = ? AND user_b = ? AND status = 'accepted'")
      .run(a, b)
    if (Number(r.changes) !== 1) return bad(res, 'Not friends with that user', 404)
    res.json({ ok: true })
  })

  // Blocking removes the friendship and any pending request in both directions.
  app.post('/api/blocks', (req, res) => {
    const sess = requireSession(req, res)
    if (!sess) return
    const me = sess.user_id
    // Accepts only a token this viewer was shown; raw account ids are never accepted.
    const other = resolveRef(me, req.body?.userId)
    if (!other) return bad(res, 'Invalid user')
    if (other === me) return bad(res, 'You cannot block yourself')
    if (!userRow(other)) return bad(res, 'No user found', 404)
    ensureUser(me)
    tx((d) => {
      const [a, b] = pairKey(me, other)
      d.prepare('DELETE FROM friendships WHERE user_a = ? AND user_b = ?').run(a, b)
      d.prepare(
        `INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)
         ON CONFLICT(blocker_id, blocked_id) DO NOTHING`
      ).run(me, other, now())
      // Pending group invitations the blocked person sent to the blocker are revoked.
      d.prepare(
        `UPDATE group_invites SET status = 'revoked', decided_at = ?
          WHERE status = 'pending' AND invited_user_id = ? AND invited_by = ?`
      ).run(now(), me, other)
    })
    res.status(201).json({ ok: true })
  })

  app.delete('/api/blocks/:userId', (req, res) => {
    const sess = requireSession(req, res)
    if (!sess) return
    const r = db
      .prepare('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?')
      .run(sess.user_id, resolveRef(sess.user_id, req.params.userId) ?? '')
    if (Number(r.changes) !== 1) return bad(res, 'That user is not blocked', 404)
    res.json({ ok: true })
  })
}
