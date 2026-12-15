// Account authentication: scrypt password hashing, opaque session tokens.
//
// - Passwords: scrypt (Node built-in, no native dependency), random 16-byte
//   salt, 64-byte key, compared in constant time.
// - Sessions: 32 random bytes, base64url. Only sha256(token) is stored.
//   A session expires after SESSION_TTL_MS of life and can be revoked.
// - Errors that reveal account existence are generic by design.

import crypto from 'node:crypto'

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000 // 30 days
export const MIN_PASSWORD = 10
export const MAX_PASSWORD = 200 // bounds scrypt work per request

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 }

export function normalizeEmail(raw) {
  const e = String(raw ?? '').trim().toLowerCase()
  // Practical check, not RFC 5322: one @, a dot in the domain, no spaces,
  // length-bounded. Deliverability is verified separately (not implemented yet).
  if (e.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return null
  return e
}

export function passwordProblem(pw) {
  if (typeof pw !== 'string') return 'Password is required'
  if (pw.length < MIN_PASSWORD) return `Password must be at least ${MIN_PASSWORD} characters`
  if (pw.length > MAX_PASSWORD) return `Password must be at most ${MAX_PASSWORD} characters`
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return 'Password must contain a letter and a digit'
  return null
}

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16)
  const key = crypto.scryptSync(pw, salt, SCRYPT.keylen, {
    N: SCRYPT.N,
    r: SCRYPT.r,
    p: SCRYPT.p,
    maxmem: 64 * 1024 * 1024
  })
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`
}

export function verifyPassword(pw, stored) {
  const parts = String(stored || '').split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false
  const [, N, r, p, saltB64, keyB64] = parts
  const expected = Buffer.from(keyB64, 'base64')
  const actual = crypto.scryptSync(pw, Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(N),
    r: Number(r),
    p: Number(p),
    maxmem: 64 * 1024 * 1024
  })
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected)
}

export function newToken() {
  return crypto.randomBytes(32).toString('base64url')
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex')
}

export function newId(prefix) {
  return `${prefix}-${crypto.randomUUID()}`
}
