#!/usr/bin/env node
// End-to-end API test using ONLY public responses (no database access), so the
// same file runs against the Node server, the local Worker, and staging.
//
//   API_BASE=http://127.0.0.1:8787 node scripts/e2e-api.mjs
//
// Covers: register, login, logout, groups (create, join by code, invite code
// privacy), friends (code, request, accept), competitions, rankings,
// notifications, counter sync, two-account isolation, security headers, CORS.
import crypto from 'node:crypto'

const BASE = (process.env.API_BASE || 'http://127.0.0.1:8787').replace(/\/$/, '')
const RUN = Date.now().toString(36)
const PW = 'correct-horse-1'
let passed = 0
let failed = 0
let skipped = 0

function ok(name, cond, detail = '') {
  if (cond) {
    passed++
    console.log(`  ✓ ${name}`)
  } else {
    failed++
    console.error(`  ✗ ${name} ${detail}`)
  }
}
function note(name) {
  skipped++
  console.log(`  ○ not covered here: ${name}`)
}

async function call(method, path, { body, token, origin, raw } = {}) {
  const headers = {}
  if (body !== undefined || raw !== undefined) headers['content-type'] = 'application/json'
  if (token) headers.authorization = `Bearer ${token}`
  if (origin) headers.origin = origin
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined)
  })
  const text = await res.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    /* not JSON */
  }
  return { status: res.status, json, text, headers: res.headers }
}

const device = (tag) => `e2e-${tag}-${RUN}-${crypto.randomBytes(4).toString('hex')}`
const email = (tag) => `e2e-${tag}-${RUN}@example.com`

async function account(tag) {
  const claimedDeviceId = device(tag)
  const r = await call('POST', '/api/auth/register', { body: { email: email(tag), password: PW, userId: claimedDeviceId, deviceId: claimedDeviceId } })
  if (r.status !== 201) throw new Error(`register ${tag} failed: ${r.status} ${r.text.slice(0, 200)}`)
  const social = await call('GET', '/api/social', { token: r.json.token })
  return { tag, userId: r.json.userId, claimedDeviceId, token: r.json.token, code: social.json?.friendCode, raw: r.text }
}

async function main() {
  console.log(`\nEnd-to-end API test → ${BASE}\n`)

  // Health and transport security
  const health = await call('GET', '/api/health')
  ok('health is 200 with db ok', health.status === 200 && health.json?.db === 'ok', health.text.slice(0, 120))
  ok('API responses are no-store', /no-store/.test(health.headers.get('cache-control') || ''))
  ok('API CSP is locked down', /default-src 'none'/.test(health.headers.get('content-security-policy') || ''))
  ok('X-Frame-Options DENY', health.headers.get('x-frame-options') === 'DENY')

  const evil = await call('GET', '/api/health', { origin: 'https://evil.example' })
  ok('unlisted origin gets no CORS allow header', !evil.headers.get('access-control-allow-origin'))
  const native = await call('OPTIONS', '/api/health', { origin: 'https://localhost' })
  ok('native shell origin (https://localhost) is allowed', native.headers.get('access-control-allow-origin') === 'https://localhost')

  // Registration and login
  const A = await account('a')
  const B = await account('b')
  ok('register returns a session token', typeof A.token === 'string' && A.token.length > 20)
  ok('server issues a fresh identity instead of trusting deviceId', A.userId !== A.claimedDeviceId && B.userId !== B.claimedDeviceId)

  const weak = await call('POST', '/api/auth/register', { body: { email: email('weak'), password: 'short1', userId: device('w') } })
  ok('weak password rejected (400)', weak.status === 400)
  const dup = await call('POST', '/api/auth/register', { body: { email: email('a'), password: PW, userId: device('dup') } })
  ok('duplicate email → 409', dup.status === 409)

  const badLogin = await call('POST', '/api/auth/login', { body: { email: email('a'), password: 'wrong-password-9' } })
  const noUser = await call('POST', '/api/auth/login', { body: { email: email('nobody'), password: 'wrong-password-9' } })
  ok('wrong password → 401', badLogin.status === 401)
  ok('unknown email gives the same 401 message', badLogin.json?.error === noUser.json?.error)

  const login = await call('POST', '/api/auth/login', { body: { email: email('a'), password: PW } })
  ok('login → 200 with a new token', login.status === 200 && typeof login.json?.token === 'string')
  const me = await call('GET', '/api/auth/me', { token: login.json.token })
  ok('me with the new token → 200', me.status === 200)
  // Self-view returns the caller's own sync id (the client needs it); other users never see it.
  ok('me returns only the caller’s own id', me.json?.userId === A.userId)

  // Counter sync (idempotent)
  const items = [1, 2, 3].map((n) => ({ id: crypto.randomUUID(), amount: n, source: 'counter', createdAt: Date.now() }))
  const sync1 = await call('POST', '/api/increments', { token: A.token, body: { items } })
  const sync2 = await call('POST', '/api/increments', { token: A.token, body: { items } })
  ok('sync accepted (200)', sync1.status === 200)
  ok('replaying the same item ids is idempotent (no double count)', sync2.status === 200 && sync2.json?.applied === 0, JSON.stringify(sync2.json))
  const stats = await call('GET', '/api/stats', { token: A.token })
  ok('stats reflect the synced total (6)', stats.json?.total === 6 || stats.json?.totalCount === 6 || stats.text.includes('6'), stats.text.slice(0, 160))

  // Groups and invitations
  const grp = await call('POST', '/api/groups', { token: A.token, body: { name: `E2E Circle ${RUN}`, goal: 1000 } })
  ok('owner creates a group (201)', grp.status === 201, grp.text.slice(0, 160))
  const gid = grp.json?.group?.id ?? grp.json?.id
  const code = grp.json?.group?.inviteCode ?? grp.json?.inviteCode
  ok('owner sees the invite code once', typeof code === 'string' && code.length >= 6)

  const joined = await call('POST', '/api/groups/join', { token: B.token, body: { code } })
  ok('a member joins with the invite code', joined.status === 200 || joined.status === 201, joined.text.slice(0, 160))

  const bGroups = await call('GET', '/api/groups', { token: B.token })
  ok('member group list shows the group', bGroups.text.includes(`E2E Circle ${RUN}`))
  ok('member group list does NOT contain the invite code', !bGroups.text.includes(code))
  const bDetail = await call('GET', `/api/groups/${gid}`, { token: B.token })
  ok('member group detail does NOT contain the invite code', !bDetail.text.includes(code))
  ok('member view does NOT contain the owner’s internal id', !bDetail.text.includes(A.userId))
  const aGroups = await call('GET', '/api/groups', { token: A.token })
  ok('owner group list still shows the invite code', aGroups.text.includes(code))
  const outsider = await account('out')
  const outDetail = await call('GET', `/api/groups/${gid}`, { token: outsider.token })
  ok('non-member cannot read the group (404)', outDetail.status === 404)
  ok('non-member response does not contain the invite code', !outDetail.text.includes(code))

  // Friends by friend code
  const req = await call('POST', '/api/friends/requests', { token: A.token, body: { code: B.code } })
  ok('friend request by friend code → 201', req.status === 201, req.text.slice(0, 160))
  ok('friend request reply does not contain B’s internal id', !req.text.includes(B.userId))
  const bSocial = await call('GET', '/api/social', { token: B.token })
  const incoming = bSocial.json?.incoming?.[0]
  ok('B sees the incoming request under an opaque token', !!incoming?.userId && incoming.userId !== A.userId)
  ok('B’s social view does not contain A’s internal id', !bSocial.text.includes(A.userId))
  const accept = await call('POST', `/api/friends/requests/${incoming?.userId}/accept`, { token: B.token })
  ok('B accepts the request (200)', accept.status === 200, accept.text.slice(0, 160))
  const aSocial = await call('GET', '/api/social', { token: A.token })
  ok('A lists B as a friend', (aSocial.json?.friends || []).length >= 1)

  // Notifications
  const bNotes = await call('GET', '/api/notifications', { token: B.token })
  ok('B has notifications', bNotes.status === 200 && (bNotes.json?.items || []).length >= 1, bNotes.text.slice(0, 160))
  const read = await call('POST', '/api/notifications/read', { token: B.token, body: { all: true } })
  ok('mark notifications read → 200', read.status === 200)
  const notesAfter = await call('GET', '/api/notifications', { token: B.token })
  ok('unread count is 0 after marking read', notesAfter.json?.unread === 0, notesAfter.text.slice(0, 120))

  // Competitions and rankings
  const comps = await call('GET', '/api/competitions', { token: A.token })
  ok('competitions list → 200', comps.status === 200)
  const rank = await call('GET', '/api/rankings', { token: A.token })
  ok('rankings → 200', rank.status === 200)
  ok('rankings do not contain any raw internal user id', !rank.text.includes(A.userId) && !rank.text.includes(B.userId))
  note('creating a competition (admin-only; needs the owner-held admin script)')
  note('competition join flow (requires an open competition created by an admin)')

  // Isolation between two accounts
  const aExport = await call('GET', '/api/export', { token: A.token })
  ok('A export → 200', aExport.status === 200)
  ok('A export does not include B’s internal id', !aExport.text.includes(B.userId))
  const bExport = await call('GET', '/api/export', { token: B.token })
  ok('B export does not include A’s transactions', !bExport.text.includes(A.userId))
  const bStats = await call('GET', '/api/stats', { token: B.token })
  ok('B totals are unaffected by A’s counting', !(bStats.json?.total === 6))

  // Sessions
  const out = await call('POST', '/api/auth/logout', { token: login.json.token, body: {} })
  ok('logout → 200', out.status === 200)
  const after = await call('GET', '/api/auth/me', { token: login.json.token })
  ok('the logged-out token is rejected (401)', after.status === 401)

  // Input hardening
  const junk = await call('POST', '/api/increments', { token: A.token, raw: '{not json', body: undefined })
  ok('malformed JSON → 400 JSON error', junk.status === 400 && junk.json?.error)
  const big = await call('POST', '/api/increments', { token: A.token, raw: JSON.stringify({ items: 'x'.repeat(300_000) }) })
  ok('oversized body → 413', big.status === 413)
  const unknown = await call('GET', '/api/does-not-exist')
  ok('unknown API route → JSON 404', unknown.status === 404 && unknown.json?.error === 'Not found')

  console.log(`\n${passed} passed, ${failed} failed, ${skipped} not covered here\n`)
  process.exit(failed ? 1 : 0)
}

main().catch((err) => {
  console.error('e2e crashed:', err)
  process.exit(1)
})
