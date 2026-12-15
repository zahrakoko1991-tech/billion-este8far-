// Account and session tests against a RUNNING API server.
//   npm run test:accounts        (API_BASE defaults to http://127.0.0.1:8787)
//
// Run it once per server start: registration is limited to 20 per minute per IP,
// and the test makes 7 registrations.
// Checks: registration binds to a device id without changing its data; login
// is generic on failure; sessions are revocable; password change signs out the
// other sessions; secrets are stored only as hashes; rate limits apply.
import crypto from 'node:crypto'
import { localDb, skippedDbCalls } from './lib/db-access.mjs'

const BASE = process.env.API_BASE || 'http://127.0.0.1:8787'
const RUN = Date.now().toString(36)
const PW = 'correct-horse-1'
const NEW_PW = 'battery-staple-2'

let passed = 0
let failed = 0
function ok(name, cond, detail = '') {
  if (cond) {
    passed++
    console.log(`  ✓ ${name}`)
  } else {
    failed++
    console.error(`  ✗ ${name} ${detail}`)
  }
}

async function call(method, path, { body, token } = {}) {
  const headers = { 'content-type': 'application/json' }
  if (token) headers.authorization = `Bearer ${token}`
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  })
  return { status: res.status, json: await res.json().catch(() => null) }
}

const deviceId = () => `acct-device-${RUN}-${crypto.randomBytes(3).toString('hex')}`
const emailFor = (tag) => `${tag}.${RUN}@example.com`

async function cleanup(userIds, emails) {
  try {
    const db = (await localDb())
    for (const e of emails) {
      const acc = db.prepare('SELECT id FROM accounts WHERE email = ?').get(e)
      if (acc) {
        db.prepare('DELETE FROM sessions WHERE account_id = ?').run(acc.id)
        db.prepare('DELETE FROM accounts WHERE id = ?').run(acc.id)
      }
    }
    for (const u of userIds) {
      db.prepare('DELETE FROM transactions WHERE user_id = ?').run(u)
      db.prepare('DELETE FROM settings WHERE user_id = ?').run(u)
      db.prepare('DELETE FROM users WHERE id = ?').run(u)
    }
    console.log('  (account test data cleaned up)')
  } catch (err) {
    console.error(`  ! cleanup failed (non-fatal): ${err.message}`)
  }
}

async function main() {
  console.log(`\nAccount tests → ${BASE}\n`)
  const email = emailFor('owner')
  const uid = deviceId()

  // Anonymous cloud writes are refused; a client ID is not a principal.
  const pre = [1, 2, 3].map(() => ({ id: crypto.randomUUID(), amount: 1, source: 'counter', createdAt: Date.now() }))
  let r = await call('POST', '/api/increments', { body: { userId: uid, deviceId: uid, items: pre } })
  ok('anonymous device contributions rejected (401)', r.status === 401, JSON.stringify(r.json))

  // 1. Registration always creates a new, server-issued identity.
  r = await call('POST', '/api/auth/register', { body: { email, password: PW, userId: uid, deviceId: uid } })
  ok('register → 201 with a server-issued identity and token', r.status === 201 && typeof r.json?.token === 'string' && r.json.userId !== uid, JSON.stringify(r.json))
  const token1 = r.json?.token
  const accountUserId = r.json?.userId

  r = await call('GET', '/api/stats', { token: token1 })
  ok('new account starts with no anonymous contributions', r.status === 200 && r.json?.lifetime === 0, JSON.stringify(r.json))
  r = await call('GET', `/api/stats?userId=${uid}`)
  ok('anonymous identity cannot read cloud stats after registration (401)', r.status === 401, String(r.status))

  // 2. Validation
  r = await call('POST', '/api/auth/register', { body: { email: 'not-an-email', password: PW, userId: deviceId() } })
  ok('invalid email rejected', r.status === 400, String(r.status))
  r = await call('POST', '/api/auth/register', { body: { email: emailFor('weak'), password: 'short1', userId: deviceId() } })
  ok('short password rejected', r.status === 400 && /at least/.test(r.json?.error), JSON.stringify(r.json))
  r = await call('POST', '/api/auth/register', { body: { email: emailFor('nodigit'), password: 'onlyletters', userId: deviceId() } })
  ok('password without a digit rejected', r.status === 400, String(r.status))

  // 3. Duplicates
  r = await call('POST', '/api/auth/register', { body: { email: email.toUpperCase(), password: PW, userId: deviceId() } })
  ok('same email (any case) → 409', r.status === 409, String(r.status))
  r = await call('POST', '/api/auth/register', { body: { email: emailFor('second'), password: PW, userId: uid, deviceId: uid } })
  ok('reusing an untrusted device id creates a distinct server identity', r.status === 201 && r.json?.userId !== uid && r.json?.userId !== accountUserId, String(r.status))
  const secondIdentityId = r.json?.userId

  // 4. Login failures are generic
  r = await call('POST', '/api/auth/login', { body: { email, password: 'wrong-password-9' } })
  const wrongPw = r
  r = await call('POST', '/api/auth/login', { body: { email: emailFor('nobody'), password: PW } })
  const noAccount = r
  ok('wrong password → 401', wrongPw.status === 401, String(wrongPw.status))
  ok(
    'unknown email gives the SAME 401 message (no account enumeration)',
    noAccount.status === 401 && noAccount.json?.error === wrongPw.json?.error,
    JSON.stringify({ wrongPw: wrongPw.json, noAccount: noAccount.json })
  )

  // 5. Login success, session, me
  r = await call('POST', '/api/auth/login', { body: { email, password: PW } })
  ok('correct login → 200 with a token', r.status === 200 && typeof r.json?.token === 'string', JSON.stringify(r.json))
  const token2 = r.json?.token
  ok('second session token differs from the first', token2 && token2 !== token1)

  r = await call('GET', '/api/auth/me', { token: token1 })
  ok('me with a valid token → account info', r.status === 200 && r.json?.userId === accountUserId && r.json?.email === email, JSON.stringify(r.json))
  r = await call('GET', '/api/auth/me')
  ok('me without a token → 401', r.status === 401, String(r.status))
  r = await call('GET', '/api/auth/me', { token: 'bogus-token-that-is-long-enough-0000' })
  ok('me with an unknown token → 401', r.status === 401, String(r.status))

  // 6. Secrets are never stored in plaintext
  const db = (await localDb())
  const acc = db.prepare('SELECT password_hash FROM accounts WHERE email = ?').get(email)
  if (process.env.WORKER_TARGET === '1') {
    console.log('  ○ skipped on Worker target (direct DB): password stored as scrypt hash')
    console.log('  ○ skipped on Worker target (direct DB): session tokens stored as sha256 hashes')
  } else {
    ok('password stored as scrypt hash, not plaintext', acc?.password_hash?.startsWith('scrypt$') && !acc.password_hash.includes(PW))
    const tokenRows = db.prepare('SELECT token_hash FROM sessions').all()
    ok(
      'session tokens stored only as sha256 hashes',
      tokenRows.length > 0 &&
        tokenRows.every((t) => /^[0-9a-f]{64}$/.test(t.token_hash)) &&
        !tokenRows.some((t) => t.token_hash === token1 || t.token_hash === token2)
    )
  }

  // 7. Logout revokes only this session
  r = await call('POST', '/api/auth/logout', { token: token1 })
  ok('logout → ok', r.status === 200)
  r = await call('GET', '/api/auth/me', { token: token1 })
  ok('revoked session is rejected', r.status === 401, String(r.status))
  r = await call('GET', '/api/auth/me', { token: token2 })
  ok('other session still works after logout', r.status === 200, String(r.status))

  // 8. Password change: wrong current rejected; success revokes other sessions
  const token3 = (await call('POST', '/api/auth/login', { body: { email, password: PW } })).json?.token
  r = await call('POST', '/api/auth/change-password', { token: token2, body: { currentPassword: 'nope-nope-1', newPassword: NEW_PW } })
  ok('change password with wrong current → 401', r.status === 401, String(r.status))
  r = await call('POST', '/api/auth/change-password', { token: token2, body: { currentPassword: PW, newPassword: NEW_PW } })
  ok('change password → ok; reports other sessions revoked', r.status === 200 && r.json?.otherSessionsRevoked >= 1, JSON.stringify(r.json))
  r = await call('GET', '/api/auth/me', { token: token3 })
  ok('session from before the change is signed out', r.status === 401, String(r.status))
  r = await call('GET', '/api/auth/me', { token: token2 })
  ok('the session that changed the password stays signed in', r.status === 200, String(r.status))
  r = await call('POST', '/api/auth/login', { body: { email, password: PW } })
  ok('old password no longer works', r.status === 401, String(r.status))
  r = await call('POST', '/api/auth/login', { body: { email, password: NEW_PW } })
  ok('new password works', r.status === 200, String(r.status))
  const token4 = r.json?.token

  // 9. Logout everywhere
  r = await call('POST', '/api/auth/logout-all', { token: token4 })
  ok('logout-all → ok', r.status === 200 && r.json?.revoked >= 1, JSON.stringify(r.json))
  r = await call('GET', '/api/auth/me', { token: token2 })
  ok('every session signed out after logout-all', r.status === 401, String(r.status))

  // 10. Login rate limit per email (10 per minute). Use a fresh email.
  const rlEmail = emailFor('ratelimit')
  await call('POST', '/api/auth/register', { body: { email: rlEmail, password: PW, userId: deviceId() } })
  let last = null
  for (let i = 0; i < 11; i++) {
    last = await call('POST', '/api/auth/login', { body: { email: rlEmail, password: 'wrong-password-' + i } })
  }
  ok('11th failed login for one email → 429', last?.status === 429, String(last?.status))

  await cleanup([uid, accountUserId, secondIdentityId], [email, emailFor('second'), rlEmail])
}

try {
  const health = await fetch(`${BASE}/api/health`)
  if (!health.ok) throw new Error(`health check failed (${health.status})`)
  await main()
} catch (err) {
  console.error(`\n✗ account test crashed: ${err.message}`)
  failed++
}

console.log(`\n${passed} passed, ${failed} failed\n`)
process.exit(failed === 0 ? 0 : 1)
