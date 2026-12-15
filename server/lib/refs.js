// Opaque, viewer-scoped references to other accounts.
// Internal user ids never leave the server in lists or accepted as route input.
import crypto from 'node:crypto'
import { getDb } from '../db.js'

const TOKEN_RE = /^[A-Za-z0-9_-]{20,40}$/

/** Returns the token that `viewerId` uses for `targetId`, creating it on first use. */
export function refFor(viewerId, targetId) {
  const db = getDb()
  const hit = db
    .prepare('SELECT token FROM opaque_refs WHERE viewer_id = ? AND target_id = ?')
    .get(viewerId, targetId)
  if (hit) return hit.token
  db.prepare(
    `INSERT INTO opaque_refs (token, viewer_id, target_id, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(viewer_id, target_id) DO NOTHING`
  ).run(crypto.randomBytes(18).toString('base64url'), viewerId, targetId, Date.now())
  return db
    .prepare('SELECT token FROM opaque_refs WHERE viewer_id = ? AND target_id = ?')
    .get(viewerId, targetId).token
}

/** Resolves a token that `viewerId` was shown. Returns the target id or null. */
export function resolveRef(viewerId, token) {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null
  const row = getDb()
    .prepare('SELECT target_id FROM opaque_refs WHERE token = ? AND viewer_id = ?')
    .get(token, viewerId)
  return row ? row.target_id : null
}
