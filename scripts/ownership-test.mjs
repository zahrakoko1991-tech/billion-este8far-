// Ownership and authorization tests against a RUNNING API server.
//   npm run test:ownership      (API_BASE defaults to http://127.0.0.1:8787)
//
// Proves that one account cannot read or change another account's personal
// data, that a device id alone is refused once an account exists for it, that
// expired and revoked sessions are refused, and that private group invite
// codes are not exposed to non-members or ordinary members.
import crypto from 'node:crypto'
import { localDb, REMOTE } from './lib/db-access.mjs'

const BASE = process.env.API_BASE || 'http://127.0.0.1:8787'
const RUN = Date.now().toString(36)
const PW = 'correct-horse-1'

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

async function call(method, path, { body, token, raw } = {}) {
  const headers = {}
  if (body) headers['content-type'] = 'application/json'
  if (token) headers.authorization = `Bearer ${token}`
  if (raw) headers.authorization = raw
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  })
  return { status: res.status, json: await res.json().catch(() => null) }
}

const newDevice = (tag) => `own-${tag}-${RUN}-${crypto.randomBytes(3).toString('hex')}`
const emailFor = (tag) => `${tag}.${RUN}@example.com`
const item = (amount = 1) => ({ id: crypto.randomUUID(), amount, source: 'counter', createdAt: Date.now() })

async function registerDevice(tag, dev) {
  const email = emailFor(tag)
  const r = await call('POST', '/api/auth/register', { body: { email, password: PW, userId: dev } })
  if (r.status !== 201) throw new Error(`register ${tag} failed: ${r.status} ${JSON.stringify(r.json)}`)
  return { email, token: r.json.token, userId: r.json.userId, claimedDeviceId: dev }
}

async function cleanup(devices, emails) {
  try {
    const db = (await localDb())
    for (const e of emails) {
      const acc = db.prepare('SELECT id FROM accounts WHERE email = ?').get(e)
      if (acc) {
        db.prepare('DELETE FROM sessions WHERE account_id = ?').run(acc.id)
        db.prepare('DELETE FROM accounts WHERE id = ?').run(acc.id)
      }
    }
    for (const g of db.prepare('SELECT id FROM groups WHERE created_by IN (' + devices.map(() => '?').join(',') + ')').all(...devices)) {
      db.prepare('DELETE FROM group_members WHERE group_id = ?').run(g.id)
      db.prepare('DELETE FROM transactions WHERE group_id = ?').run(g.id)
      db.prepare('DELETE FROM groups WHERE id = ?').run(g.id)
    }
    for (const u of devices) {
      db.prepare('DELETE FROM transactions WHERE user_id = ?').run(u)
      db.prepare('DELETE FROM settings WHERE user_id = ?').run(u)
      db.prepare('DELETE FROM users WHERE id = ?').run(u)
    }
    console.log('  (ownership test data cleaned up)')
  } catch (err) {
    console.error(`  ! cleanup failed (non-fatal): ${err.message}`)
  }
}

async function main() {
  console.log(`\nOwnership tests → ${BASE}\n`)
  const devA = newDevice('a')
  const devB = newDevice('b')
  const devLegacy = newDevice('legacy')
  const devices = [devA, devB, devLegacy]

  // The unsigned local identity cannot pre-populate cloud rows or claim data.
  const anonymousWrite = await call('POST', '/api/increments', { body: { userId: devA, items: [item(), item()] } })
  ok('anonymous contribution write is rejected (401)', anonymousWrite.status === 401)
  const A = await registerDevice('a', devA)
  const B = await registerDevice('b', devB)
  devices.push(A.userId, B.userId)
  const emails = [A.email, B.email]
  await call('POST', '/api/increments', { token: A.token, body: { items: [item(), item()] } })
  await call('POST', '/api/increments', { token: B.token, body: { items: [item(5)] } })

  // Device IDs are rejected whether or not they match a registered account.
  for (const [name, r] of [
    ['stats', await call('GET', `/api/stats?userId=${devA}`)],
    ['bootstrap', await call('GET', `/api/bootstrap?userId=${devA}`)],
    ['achievements', await call('GET', `/api/achievements?userId=${devA}`)],
    ['community', await call('GET', '/api/community')],
    ['export', await call('GET', `/api/export?userId=${devA}`)],
    ['increments', await call('POST', '/api/increments', { body: { userId: devA, items: [item()] } })],
    ['profile', await call('PUT', `/api/profile?userId=${devA}`, { body: { displayName: 'x' } })],
    ['settings', await call('PUT', `/api/settings?userId=${devA}`, { body: { prefs: {} } })],
    ['groups', await call('GET', `/api/groups?userId=${devA}`)],
    ['notifications', await call('GET', '/api/notifications')],
    ['social', await call('GET', '/api/social')],
    ['competitions', await call('GET', '/api/competitions')]
  ]) {
    ok(`no session → ${name} refused (401)`, r.status === 401, String(r.status))
  }

  // 2. The owner's session works; identity comes only from the session.
  let r = await call('GET', '/api/stats', { token: A.token })
  ok('session without userId → own stats', r.status === 200 && r.json?.lifetime === 2, JSON.stringify(r.json))
  r = await call('GET', `/api/stats?userId=${A.userId}`, { token: A.token })
  ok('session with matching userId → 200', r.status === 200)

  // 3. Cross-account access is refused, never silently answered.
  r = await call('GET', `/api/stats?userId=${B.userId}`, { token: A.token })
  ok('A cannot read B stats (403)', r.status === 403, String(r.status))
  r = await call('GET', `/api/export?userId=${B.userId}`, { token: A.token })
  ok('A cannot export B data (403)', r.status === 403, String(r.status))
  r = await call('POST', '/api/increments', { token: A.token, body: { userId: B.userId, items: [item()] } })
  ok('A cannot write contributions for B (403)', r.status === 403, String(r.status))
  r = await call('PUT', `/api/profile?userId=${B.userId}`, { token: A.token, body: { displayName: 'hacked' } })
  ok('A cannot change B profile (403)', r.status === 403, String(r.status))

  // 4. Writes with the own session land on the own account only.
  r = await call('POST', '/api/increments', { token: A.token, body: { items: [item(3)] } })
  ok('A writes contributions with its session', r.status === 200 && r.json?.lifetime === 5, JSON.stringify(r.json))
  r = await call('GET', '/api/stats', { token: B.token })
  ok('B totals unchanged by A writes', r.json?.lifetime === 5, JSON.stringify(r.json))

  // 5. Private group: a non-member gets 404 and no invite code, even with the id.
  r = await call('POST', '/api/groups', { token: A.token, body: { name: 'Private Circle ' + RUN, goal: 1000 } })
  const gid = r.json?.group?.id
  const code = r.json?.group?.inviteCode
  ok('owner creates a group and sees its invite code', r.status === 201 && !!gid && !!code, JSON.stringify(r.json))
  r = await call('GET', `/api/groups/${gid}`, { token: B.token })
  ok('non-member cannot read the group (404)', r.status === 404, String(r.status))
  ok('non-member response does not contain the invite code', !JSON.stringify(r.json || {}).includes(code))
  r = await call('POST', '/api/groups/join', { token: B.token, body: { code } })
  ok('non-member can join with the code (the only way in)', r.status === 200, String(r.status))
  r = await call('GET', `/api/groups/${gid}`, { token: B.token })
  ok('member sees the group', r.status === 200 && r.json?.isMember === true, String(r.status))
  ok('member (not owner) does NOT see the invite code', r.json?.group && !('inviteCode' in r.json.group))
  r = await call('GET', '/api/groups', { token: B.token })
  ok('member group list does NOT expose the invite code', r.status === 200 && !JSON.stringify(r.json).includes(code), String(r.status))
  r = await call('GET', '/api/groups', { token: A.token })
  ok('owner group list still shows its invite code', JSON.stringify(r.json).includes(code))
  r = await call('GET', `/api/groups/${gid}`, { token: A.token })
  ok('owner still sees the invite code', r.json?.group?.inviteCode === code, JSON.stringify(r.json))

  // 6. Sessions: revoked and expired tokens are refused.
  const C = await registerDevice('c', newDevice('c'))
  devices.push(C.userId)
  emails.push(C.email)
  r = await call('POST', '/api/auth/logout', { token: C.token })
  r = await call('GET', '/api/stats', { token: C.token })
  ok('revoked session → 401', r.status === 401, String(r.status))

  const D = await registerDevice('d', newDevice('d'))
  devices.push(D.userId)
  emails.push(D.email)
  const db = (await localDb())
  if (REMOTE) {
    console.log('  ○ skipped on Worker target (direct DB): expired session → 401 (covered on the Node gate)')
  } else {
    db.prepare('UPDATE sessions SET expires_at = ? WHERE account_id = (SELECT id FROM accounts WHERE email = ?)').run(
      Date.now() - 1000,
      D.email
    )
    r = await call('GET', '/api/stats', { token: D.token })
    ok('expired session → 401', r.status === 401, String(r.status))
  }

  // 7. Malformed/alternate credentials never authenticate a device ID.
  r = await call('GET', `/api/stats?userId=${devLegacy}`, { raw: 'Bearer not-a-real-token-but-long-enough-x' })
  ok('unknown bearer token → 401 even with a device ID', r.status === 401, String(r.status))
  r = await call('GET', `/api/stats?userId=${devLegacy}`, { raw: 'Basic abc' })
  ok('non-bearer authorization header → 401', r.status === 401, String(r.status))

  // 8. Re-registering with a legacy device ID cannot claim its cloud identity.
  const legacyAccount = await registerDevice('legacy-claim', devLegacy)
  devices.push(legacyAccount.userId)
  emails.push(legacyAccount.email)
  ok('registration issues a new identity, not the claimed device ID', legacyAccount.userId !== devLegacy)
  r = await call('GET', '/api/stats', { token: legacyAccount.token })
  ok('new identity starts with empty cloud contributions', r.status === 200 && r.json?.lifetime === 0, JSON.stringify(r.json))
  r = await call('POST', '/api/increments', { body: { userId: devLegacy, items: [item(7)] } })
  ok('anonymous write remains refused after registration (401)', r.status === 401, String(r.status))
  r = await call('GET', `/api/stats?userId=${devLegacy}`)
  ok('anonymous identity cannot read cloud totals (401)', r.status === 401, String(r.status))

  // 9. Export for the owner is complete and contains only the owner's data.
  r = await call('GET', '/api/export', { token: A.token })
  const exported = JSON.stringify(r.json || {})
  ok('owner export → 200', r.status === 200, String(r.status))
  ok('owner export contains no other account data', !exported.includes(devB) && !exported.includes(B.email))

  await cleanup(devices, emails)
}

try {
  const health = await fetch(`${BASE}/api/health`)
  if (!health.ok) throw new Error(`health check failed (${health.status})`)
  await main()
} catch (err) {
  console.error(`\n✗ ownership test crashed: ${err.message}`)
  failed++
}

console.log(`\n${passed} passed, ${failed} failed\n`)
process.exit(failed === 0 ? 0 : 1)
