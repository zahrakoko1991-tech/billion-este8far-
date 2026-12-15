#!/usr/bin/env node
// HTTP authorization gate for every protected Express/Worker API route.
// Run against a fresh API server (the same script is used by worker-gate).
import crypto from 'node:crypto'
import { localDb, REMOTE } from './lib/db-access.mjs'

const BASE = (process.env.API_BASE || 'http://127.0.0.1:8787').replace(/\/$/, '')
const RUN = `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`
const PW = 'correct-horse-7'
let passed = 0
let failed = 0
let protectedRouteCount = 0
const fail = (label, detail = '') => { failed++; console.error(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`) }
const ok = (label, condition, detail = '') => condition ? (passed++, console.log(`  ✓ ${label}`)) : fail(label, detail)

const routes = [
  ['GET','/api/bootstrap'], ['POST','/api/increments'], ['GET','/api/stats'], ['GET','/api/achievements'],
  ['GET','/api/community'], ['PUT','/api/profile'], ['PUT','/api/settings'], ['GET','/api/export'],
  ['GET','/api/auth/me'], ['POST','/api/auth/logout'], ['POST','/api/auth/logout-all'], ['POST','/api/auth/change-password'],
  ['GET','/api/admin/overview'], ['GET','/api/admin/flags'], ['POST','/api/admin/flags/flag-test'],
  ['GET','/api/admin/holds'], ['POST','/api/admin/users/usr-target/hold'], ['POST','/api/admin/competitions'],
  ['POST','/api/admin/competitions/comp-test/cancel'], ['GET','/api/admin/audit'],
  ['GET','/api/competitions'], ['GET','/api/competitions/comp-test'], ['POST','/api/competitions/comp-test/join'],
  ['POST','/api/competitions/comp-test/leave'], ['POST','/api/groups/group-test/competitions'],
  ['GET','/api/rankings'], ['GET','/api/rankings/friends'],
  ['GET','/api/groups'], ['GET','/api/groups/discover'], ['POST','/api/groups'], ['PATCH','/api/groups/group-test'],
  ['DELETE','/api/groups/group-test'], ['GET','/api/groups/group-test'], ['GET','/api/groups/group-test/members'],
  ['GET','/api/groups/group-test/activity'], ['GET','/api/groups/group-test/stats'],
  ['POST','/api/groups/group-test/invite-code/rotate'], ['POST','/api/groups/join'], ['POST','/api/groups/group-test/join'],
  ['POST','/api/groups/group-test/leave'], ['PUT','/api/groups/group-test/members/usr-target/role'],
  ['POST','/api/groups/group-test/transfer'], ['DELETE','/api/groups/group-test/members/usr-target'],
  ['GET','/api/groups/group-test/requests'], ['POST','/api/groups/group-test/requests/request-test/decision'],
  ['DELETE','/api/groups/group-test/requests/mine'], ['POST','/api/groups/group-test/invitations'],
  ['GET','/api/groups/group-test/invitations'], ['POST','/api/groups/group-test/invitations/invite-test/revoke'],
  ['GET','/api/invitations'], ['POST','/api/invitations/invite-test/accept'],
  ['GET','/api/notifications'], ['POST','/api/notifications/read'], ['GET','/api/social'],
  ['POST','/api/social/friend-code/rotate'], ['POST','/api/friends/requests'],
  ['POST','/api/friends/requests/ref-test/accept'], ['POST','/api/friends/requests/ref-test/decline'],
  ['DELETE','/api/friends/requests/ref-test'], ['DELETE','/api/friends/ref-test'],
  ['POST','/api/blocks'], ['DELETE','/api/blocks/ref-test']
]

async function call(method, path, { token, identity = {}, body, headers = {} } = {}) {
  const url = new URL(path, BASE)
  if (identity.query) {
    url.searchParams.set('userId', identity.query.userId || '')
    url.searchParams.set('deviceId', identity.query.deviceId || '')
  }
  const h = { ...headers }
  if (token) h.authorization = `Bearer ${token}`
  let payload
  if (!['GET','HEAD'].includes(method) && (body !== undefined || identity.body)) {
    h['content-type'] = 'application/json'
    payload = JSON.stringify({ ...(body || {}), ...(identity.body || {}) })
  }
  if (identity.headers) {
    h['x-user-id'] = identity.headers.userId || ''
    h['x-device-id'] = identity.headers.deviceId || ''
  }
  const response = await fetch(url, { method, headers: h, body: payload })
  return { status: response.status, json: await response.json().catch(() => null) }
}

async function register(tag, claimedId) {
  const response = await call('POST', '/api/auth/register', {
    body: { email: `security-${tag}-${RUN}@example.com`, password: PW, userId: claimedId, deviceId: claimedId }
  })
  if (response.status !== 201 || !response.json?.token || !response.json?.userId) {
    throw new Error(`register ${tag} failed (${response.status})`)
  }
  return { ...response.json, claimedId }
}

async function main() {
  const health = await call('GET', '/api/health')
  if (health.status !== 200) throw new Error(`API unhealthy (${health.status})`)

  const ghostId = `legacy-${RUN}`
  let orphanTxId = crypto.randomUUID()
  if (!REMOTE) {
    // Model a historical anonymous row left by the old device mode. The test
    // verifies registration cannot claim it and it remains stored afterward.
    const db = await localDb()
    const now = Date.now()
    db.prepare(`INSERT INTO users (id, display_name, nickname, privacy_mode, created_at, updated_at)
                VALUES (?, '', '', 0, ?, ?)`).run(ghostId, now, now)
    db.prepare(`INSERT INTO transactions (id, user_id, amount, source, dhikr, group_id, created_at, received_at)
                VALUES (?, ?, 29, 'counter', 'legacy', NULL, ?, ?)`).run(orphanTxId, ghostId, now, now)
  }

  const anonWrite = await call('POST', '/api/increments', {
    body: { userId: ghostId, deviceId: ghostId, items: [{ id: crypto.randomUUID(), amount: 1, source: 'counter', createdAt: Date.now() }] }
  })
  ok('anonymous contribution write rejected (401)', anonWrite.status === 401, String(anonWrite.status))
  const anonRead = await call('GET', `/api/stats?userId=${ghostId}&deviceId=${ghostId}`, { headers: { 'x-user-id': ghostId, 'x-device-id': ghostId } })
  ok('anonymous statistics read rejected (401)', anonRead.status === 401, String(anonRead.status))

  const A = await register('a', ghostId)
  const B = await register('b', ghostId)
  ok('server issued account identity ignores a claimed userId/deviceId', A.userId !== ghostId && B.userId !== ghostId && A.userId !== B.userId)
  const fresh = await call('GET', '/api/stats', { token: A.token })
  ok('new account starts empty; no anonymous data inherited', fresh.status === 200 && fresh.json?.lifetime === 0, JSON.stringify(fresh.json))
  if (!REMOTE) {
    const db = await localDb()
    const orphan = db.prepare('SELECT user_id, amount FROM transactions WHERE id = ?').get(orphanTxId)
    const linked = db.prepare('SELECT user_id FROM accounts WHERE email = ?').get(`security-a-${RUN}@example.com`)
    ok('historical anonymous row remains orphaned and unchanged', orphan?.user_id === ghostId && orphan?.amount === 29 && linked?.user_id === A.userId)
  } else {
    console.log('  ○ Worker: no Durable Object SQL test hook; HTTP identity-isolation checked, legacy-row fixture checked on Express')
  }
  if (!REMOTE) {
    const rank = await call('GET', '/api/rankings', { token: A.token })
    ok('unlinked legacy contribution does not appear in global rankings',
      rank.status === 200 && !rank.json?.top?.some((row) => row.total === 29), JSON.stringify(rank.json?.top))
  }

  const identitySpoof = {
    query: { userId: A.userId, deviceId: A.userId },
    body: { userId: A.userId, deviceId: A.userId },
    headers: { userId: A.userId, deviceId: A.userId }
  }
  protectedRouteCount = routes.length
  for (const [method, route] of routes) {
    const path = route.replaceAll(':id', 'id-test').replaceAll(':userId', B.userId)
      .replaceAll(':requestId', 'request-test').replaceAll(':inviteId', 'invite-test')
    const body = ['POST','PUT','PATCH','DELETE'].includes(method) ? {} : undefined
    const anon = await call(method, path, { identity: identitySpoof, body })
    ok(`anonymous denied ${method} ${route}`, anon.status === 401, String(anon.status))
  }

  // Invalid, revoked, and (on Express, directly expired) credentials are all
  // rejected across the full protected route inventory.
  for (const [method, route] of routes) {
    const path = route.replaceAll(':id', 'id-test').replaceAll(':userId', B.userId)
      .replaceAll(':requestId', 'request-test').replaceAll(':inviteId', 'invite-test')
    const badToken = await call(method, path, { token: 'this-is-not-a-valid-session-token-1234567890' })
    ok(`unknown bearer denied ${method} ${route}`, badToken.status === 401, String(badToken.status))
  }

  const logout = await call('POST', '/api/auth/logout', { token: B.token })
  ok('revocation setup succeeds', logout.status === 200)
  for (const [method, route] of routes) {
    const path = route.replaceAll(':id', 'id-test').replaceAll(':userId', B.userId)
      .replaceAll(':requestId', 'request-test').replaceAll(':inviteId', 'invite-test')
    const revoked = await call(method, path, { token: B.token })
    ok(`revoked bearer denied ${method} ${route}`, revoked.status === 401, String(revoked.status))
  }

  // A valid A session cannot select B by query/body or device identity in any
  // protected route. This also checks that userId/deviceId headers are not a
  // principal source.
  for (const [method, route] of routes) {
    const path = route.replaceAll(':id', 'id-test').replaceAll(':userId', B.userId)
      .replaceAll(':requestId', 'request-test').replaceAll(':inviteId', 'invite-test')
    const body = ['POST','PUT','PATCH','DELETE'].includes(method) ? {} : undefined
    const foreign = await call(method, path, {
      token: REMOTE ? A.token : A.token,
      identity: {
        query: { userId: B.userId, deviceId: B.userId },
        body: { userId: B.userId, deviceId: B.userId },
        headers: { userId: B.userId, deviceId: B.userId }
      },
      body
    })
    ok(`A cannot assert B identity ${method} ${route}`, foreign.status === 403, String(foreign.status))
  }

  // Keep the two identity dimensions independent: the earlier combined case
  // would still pass if one of userId/deviceId stopped being checked.
  for (const [method, route] of routes) {
    const path = route.replaceAll(':id', 'id-test').replaceAll(':userId', B.userId)
      .replaceAll(':requestId', 'request-test').replaceAll(':inviteId', 'invite-test')
    const userSpoof = await call(method, path, { token: A.token, identity: { query: { userId: B.userId } } })
    ok(`A cannot select B through userId alone ${method} ${route}`, userSpoof.status === 403, String(userSpoof.status))
    const deviceSpoof = await call(method, path, { token: A.token, identity: { query: { deviceId: B.userId } } })
    ok(`A cannot select B through deviceId alone ${method} ${route}`, deviceSpoof.status === 403, String(deviceSpoof.status))
  }
  const bodyUserSpoof = await call('POST', '/api/increments', {
    token: A.token, body: { userId: B.userId, items: [{ id: crypto.randomUUID(), amount: 1, source: 'counter', createdAt: Date.now() }] }
  })
  ok('body userId alone cannot redirect A contribution to B (403)', bodyUserSpoof.status === 403, String(bodyUserSpoof.status))
  const bodyDeviceSpoof = await call('POST', '/api/increments', {
    token: A.token, body: { deviceId: B.userId, items: [{ id: crypto.randomUUID(), amount: 1, source: 'counter', createdAt: Date.now() }] }
  })
  ok('body deviceId alone cannot redirect A contribution to B (403)', bodyDeviceSpoof.status === 403, String(bodyDeviceSpoof.status))
  const headerUserSpoof = await call('GET', '/api/stats', { token: A.token, headers: { 'x-user-id': B.userId } })
  ok('x-user-id alone cannot select B stats (403)', headerUserSpoof.status === 403, String(headerUserSpoof.status))
  const headerDeviceSpoof = await call('GET', '/api/stats', { token: A.token, headers: { 'x-device-id': B.userId } })
  ok('x-device-id alone cannot select B stats (403)', headerDeviceSpoof.status === 403, String(headerDeviceSpoof.status))

  const targetStats = await call('GET', '/api/stats', { token: A.token })
  const targetExport = await call('GET', '/api/export', { token: A.token })
  ok('A still reads only its own empty statistics', targetStats.status === 200 && targetStats.json?.lifetime === 0)
  ok('A export does not expose anonymous orphan or B data', targetExport.status === 200 && !targetExport.json?.transactions?.some((t) => t.id === orphanTxId))

  if (!REMOTE) {
    const db = await localDb()
    const accountRow = db.prepare('SELECT id FROM accounts WHERE email = ?').get(`security-a-${RUN}@example.com`)
    db.prepare('UPDATE sessions SET expires_at = ? WHERE account_id = ?').run(Date.now() - 1, accountRow.id)
    for (const [method, route] of routes) {
      const path = route.replaceAll(':id', 'id-test').replaceAll(':userId', B.userId)
        .replaceAll(':requestId', 'request-test').replaceAll(':inviteId', 'invite-test')
      const expired = await call(method, path, { token: A.token })
      ok(`expired bearer denied ${method} ${route}`, expired.status === 401, String(expired.status))
    }
  } else {
    console.log('  ○ Worker expired-session injection unavailable: Durable Object SQL has no external test accessor; revoked-session HTTP coverage ran for every route')
  }

  console.log(`\nAuthorization audit: ${protectedRouteCount} protected routes; ${passed} passed; ${failed} failed.\n`)
  if (failed) process.exitCode = 1
}

main().catch((err) => {
  console.error(`Authorization audit crashed: ${err.message}`)
  process.exitCode = 1
})
