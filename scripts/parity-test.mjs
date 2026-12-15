// Functional parity: the SAME two-or-three account scenario, run against any target.
//
//   API_BASE=http://127.0.0.1:8787 node scripts/parity-test.mjs           (Express)
//   API_BASE=https://<worker>.workers.dev WORKER_TARGET=1 \
//     STAGING_BOOTSTRAP_SECRET=... node scripts/parity-test.mjs            (Worker)
//
// Every reference (opaque per-viewer token) is taken from an API response, never
// from a database, so the same assertions hold on both targets. Admin rights are
// granted with grantAdmin(): the owner script locally, the staging hook on Worker.
import { grantAdmin } from './lib/db-access.mjs'

const BASE = (process.env.API_BASE || 'http://127.0.0.1:8787').replace(/\/$/, '')
const RUN = Date.now().toString(36)
const PW = 'correct-horse-1'
const results = []
let failed = 0

function check(name, cond, detail = '') {
  results.push({ name, ok: Boolean(cond), detail })
  if (!cond) failed += 1
  console.log(`  ${cond ? '✓' : '✗'} ${name}${cond || !detail ? '' : `  [${detail}]`}`)
}

async function call(method, path, { token, body } = {}) {
  const headers = {}
  if (token) headers.authorization = `Bearer ${token}`
  if (body !== undefined) headers['content-type'] = 'application/json'
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20000)
  })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { /* non-JSON */ }
  return { status: res.status, json, text }
}

async function account(tag) {
  const email = `parity-${tag}-${RUN}@example.com`
  const userId = `parity-${tag}-${RUN}-${Math.random().toString(36).slice(2, 10)}`
  const r = await call('POST', '/api/auth/register', { body: { email, password: PW, userId } })
  if (r.status !== 201) throw new Error(`register ${tag}: ${r.status} ${r.text.slice(0, 120)}`)
  const social = await call('GET', '/api/social', { token: r.json.token })
  return { tag, email, claimedUserId: userId, userId: r.json.userId, token: r.json.token, friendCode: social.json.friendCode }
}

async function run() {
  console.log(`Parity scenario against ${BASE}${process.env.WORKER_TARGET === '1' ? ' (Worker)' : ' (Express)'}`)
  const A = await account('a')
  const B = await account('b')
  const C = await account('c')

  console.log('\n1. Accounts')
  let r = await call('POST', '/api/auth/register', { body: { email: A.email, password: PW, userId: `${A.userId}-dup` } })
  check('duplicate email is refused (409)', r.status === 409, `status ${r.status}`)
  r = await call('POST', '/api/auth/login', { body: { email: A.email, password: 'wrong-password-1' } })
  check('wrong password is refused (401)', r.status === 401, `status ${r.status}`)
  r = await call('POST', '/api/auth/login', { body: { email: A.email, password: PW } })
  check('correct login returns a token', r.status === 200 && typeof r.json?.token === 'string', `status ${r.status}`)
  const A2 = r.json?.token ? { ...A, token: r.json.token } : A
  r = await call('GET', '/api/auth/me', { token: A2.token })
  check('/auth/me: not admin by default', r.json?.isAdmin === false)
  r = await call('GET', '/api/bootstrap', { token: B.token })
  check('new account defaults to privacy_mode 0 (hidden)', r.json?.profile?.privacy_mode === 0, `value ${r.json?.profile?.privacy_mode}`)
  r = await call('GET', '/api/auth/me')
  check('/auth/me without a token is refused (401)', r.status === 401, `status ${r.status}`)

  console.log('\n2. Friends and blocks (two accounts, real references)')
  r = await call('POST', '/api/friends/requests', { token: A.token, body: { code: B.friendCode } })
  check('A sends a friend request with B\'s code', r.status === 201, `status ${r.status}`)
  r = await call('POST', '/api/friends/requests', { token: A.token, body: { code: 'ZZZZZZZZZZ' } })
  check('unknown friend code gives a generic 404', r.status === 404, `status ${r.status}`)
  r = await call('GET', '/api/social', { token: B.token })
  check('B sees exactly one incoming request', r.json?.incoming?.length === 1, `count ${r.json?.incoming?.length}`)
  const refAtoB_inB = r.json?.incoming?.[0]?.userId
  check('B\'s view of A is an opaque token, not A\'s account id', typeof refAtoB_inB === 'string' && !refAtoB_inB.includes(A.userId))
  r = await call('POST', `/api/friends/requests/${refAtoB_inB}/accept`, { token: B.token })
  check('B accepts with the reference B was shown', r.status === 200, `status ${r.status}`)
  r = await call('GET', '/api/social', { token: A.token })
  check('A now has B as a friend', r.json?.friends?.length === 1, `count ${r.json?.friends?.length}`)
  const refBtoA_inA = r.json?.friends?.[0]?.userId
  check('A\'s view of B does not expose B\'s account id', typeof refBtoA_inA === 'string' && !refBtoA_inA.includes(B.userId))

  r = await call('POST', '/api/blocks', { token: A.token, body: { userId: refBtoA_inA } })
  check('A blocks B by reference', r.status === 200 || r.status === 201, `status ${r.status}`)
  r = await call('GET', '/api/social', { token: A.token })
  check('blocking removes the friendship for A', r.json?.friends?.length === 0)
  check('A lists B under blocked', r.json?.blocked?.length === 1, `count ${r.json?.blocked?.length}`)
  r = await call('GET', '/api/social', { token: B.token })
  check('blocking also removes the friendship for B', r.json?.friends?.length === 0)
  r = await call('POST', '/api/friends/requests', { token: B.token, body: { code: A.friendCode } })
  check('B cannot re-add A while blocked (no disclosure)', r.status >= 400, `status ${r.status}`)
  r = await call('POST', '/api/blocks', { token: A.token, body: { userId: A.userId } })
  check('a raw account id is never accepted as a block reference', r.status >= 400, `status ${r.status}`)
  r = await call('DELETE', `/api/blocks/${refBtoA_inA}`, { token: A.token })
  check('A unblocks B', r.status === 200, `status ${r.status}`)

  console.log('\n3. Groups, invitation codes and member privacy')
  r = await call('POST', '/api/groups', { token: A.token, body: { name: `Parity ${RUN}`, visibility: 'private', joinMode: 'open' } })
  check('A creates a private group', r.status === 201, `status ${r.status}`)
  const gid = r.json?.group?.id
  r = await call('GET', `/api/groups/${gid}`, { token: A.token })
  const code = r.json?.group?.inviteCode
  check('owner can see the invite code', typeof code === 'string' && code.length >= 4, `value ${typeof code}`)
  r = await call('GET', '/api/groups/discover', { token: C.token })
  check('private group is hidden from discovery', !JSON.stringify(r.json || {}).includes(gid))
  r = await call('GET', `/api/groups/${gid}`, { token: C.token })
  check('non-member cannot read the private group', r.status === 403 || r.status === 404, `status ${r.status}`)
  r = await call('POST', '/api/groups/join', { token: B.token, body: { code } })
  check('B joins with the invite code (open join mode)', r.status === 200 || r.status === 201, `status ${r.status}`)
  r = await call('GET', `/api/groups/${gid}`, { token: B.token })
  check('member view does not show the invite code', !JSON.stringify(r.json || {}).includes(code))
  r = await call('GET', `/api/groups/${gid}/members`, { token: B.token })
  const members = r.json?.members || []
  check('member list has two members', members.length === 2, `count ${members.length}`)
  check('member list leaks no invite code or raw account ids', !JSON.stringify(members).includes(code) && !JSON.stringify(members).includes(A.userId) && !JSON.stringify(members).includes(B.userId))
  r = await call('GET', `/api/groups/${gid}/members`, { token: A.token })
  check('A can read the member list (owner view)', Array.isArray(r.json?.members))
  r = await call('POST', `/api/groups/${gid}/invite-code/rotate`, { token: A.token })
  check('owner rotates the invite code', r.status === 200, `status ${r.status}`)
  r = await call('POST', '/api/groups/join', { token: C.token, body: { code } })
  check('old invite code stops working after rotation', r.status >= 400, `status ${r.status}`)
  r = await call('POST', `/api/groups/${gid}/leave`, { token: B.token })
  check('B leaves the group', r.status === 200, `status ${r.status}`)

  const approval = await call('POST', '/api/groups', { token: A.token, body: { name: `Approval ${RUN}`, visibility: 'public', joinMode: 'approval' } })
  const approvalId = approval.json?.group?.id
  check('approval group created', approval.status === 201 && Boolean(approvalId), `status ${approval.status}`)
  r = await call('POST', `/api/groups/${approvalId}/join`, { token: C.token })
  check('public approval join creates pending request', r.status === 202 && r.json?.status === 'requested', `status ${r.status}`)
  const requests = await call('GET', `/api/groups/${approvalId}/requests`, { token: A.token })
  const pendingRequest = requests.json?.requests?.[0]
  check('owner sees the pending membership request', requests.status === 200 && Boolean(pendingRequest?.id))
  r = await call('POST', `/api/groups/${approvalId}/requests/${pendingRequest?.id}/decision`, { token: A.token, body: { approve: true } })
  check('owner approves the request', r.status === 200, `status ${r.status}`)
  r = await call('GET', `/api/groups/${approvalId}`, { token: C.token })
  check('approved requester becomes a member', r.status === 200 && r.json?.isMember === true)
  const cNotes = await call('GET', '/api/notifications', { token: C.token })
  check('requester receives an isolated decision notification', cNotes.status === 200 && cNotes.json?.items?.some((n) => n.kind === 'group.request_decided'))

  console.log('\n4. Competitions and rankings')
  const now = Date.now()
  r = await call('POST', `/api/groups/${gid}/competitions`, { token: A.token, body: { title: 'Parity contest', startsAt: now, endsAt: now + 3 * 3600_000 } })
  check('owner creates a group competition', r.status === 201, `status ${r.status} ${r.text.slice(0, 120)}`)
  const cid = r.json?.competition?.id || r.json?.id
  await call('PUT', '/api/profile', { token: A.token, body: { nickname: 'Parity A', privacyMode: 1 } })
  await call('PUT', '/api/profile', { token: B.token, body: { nickname: 'Parity B', privacyMode: 1 } })
  r = await call('POST', '/api/groups/join', { token: B.token, body: { code: (await call('POST', `/api/groups/${gid}/invite-code/rotate`, { token: A.token })).json?.inviteCode } })
  r = await call('GET', '/api/competitions', { token: B.token })
  check('competition list responds with a list', Array.isArray(r.json?.competitions), `status ${r.status}`)
  r = await call('POST', `/api/competitions/${cid}/join`, { token: A.token })
  check('A enters the competition', r.status === 200 || r.status === 201, `status ${r.status}`)
  r = await call('POST', `/api/competitions/${cid}/join`, { token: B.token })
  check('B joins the competition', r.status === 200 || r.status === 201, `status ${r.status}`)
  const scoreA = await call('POST', '/api/increments', { token: A.token, body: { items: [{ id: crypto.randomUUID(), amount: 10, source: 'counter', createdAt: Date.now(), groupId: gid }] } })
  const scoreB = await call('POST', '/api/increments', { token: B.token, body: { items: [{ id: crypto.randomUUID(), amount: 5, source: 'counter', createdAt: Date.now(), groupId: gid }] } })
  check('both competition entrants write group-attributed contributions', scoreA.status === 200 && scoreB.status === 200)
  const results = await call('GET', `/api/competitions/${cid}`, { token: B.token })
  check('competition results are persisted and ranked (A 10, B 5)', results.status === 200 && results.json?.competition?.mine?.total === 5 && results.json?.competition?.mine?.rank === 2 && results.json?.competition?.ranking?.some((row) => row.isYou && row.total === 5))
  r = await call('POST', `/api/competitions/${cid}/leave`, { token: B.token })
  check('B leaves the competition', r.status === 200, `status ${r.status}`)
  r = await call('GET', '/api/rankings?period=week', { token: A.token })
  check('ranking responds for the week period', r.status === 200 && r.json?.period === 'week', `status ${r.status}`)
  r = await call('GET', '/api/rankings/friends', { token: A.token })
  check('friends ranking responds', r.status === 200, `status ${r.status}`)

  console.log('\n5. Admin (granted only by the owner tooling)')
  r = await call('GET', '/api/admin/overview', { token: B.token })
  check('normal account is refused the admin overview', r.status === 403, `status ${r.status}`)
  await grantAdmin(A.email, { base: BASE })
  r = await call('GET', '/api/admin/overview', { token: A2.token })
  check('granted admin reads the overview (200)', r.status === 200, `status ${r.status}`)
  r = await call('GET', '/api/admin/audit', { token: A2.token })
  check('admin audit log responds', r.status === 200, `status ${r.status}`)
  r = await call('GET', '/api/admin/overview', { token: B.token })
  check('B is still refused after A was granted', r.status === 403, `status ${r.status}`)
  const ng = Date.now() + 3600_000
  r = await call('POST', '/api/admin/competitions', { token: A2.token, body: { title: 'Global parity', startsAt: ng, endsAt: ng + 3 * 3600_000 } })
  check('admin creates a global competition', r.status === 201 || r.status === 409, `status ${r.status} ${r.text.slice(0, 100)}`)
  r = await call('POST', '/api/admin/users/' + encodeURIComponent('x'.repeat(20)) + '/hold', { token: A2.token, body: { held: true } })
  check('hold on an unknown user is a clean error', r.status >= 400 && r.status < 500, `status ${r.status}`)

  console.log('\n6. Notifications')
  r = await call('GET', '/api/notifications', { token: B.token })
  check('B has unread notifications from the friend request', (r.json?.unread || 0) >= 1, `unread ${r.json?.unread}`)
  r = await call('POST', '/api/notifications/read', { token: B.token, body: { all: true } })
  check('B marks all notifications read', r.status === 200, `status ${r.status}`)
  r = await call('GET', '/api/notifications', { token: B.token })
  check('unread count returns to 0', r.json?.unread === 0, `unread ${r.json?.unread}`)
  r = await call('GET', '/api/notifications', { token: C.token })
  const cKinds = (r.json?.items || []).map((item) => item.kind)
  check('C sees their own group decision but no friend notifications belonging to A/B', cKinds.includes('group.request_decided') && !cKinds.includes('friend.request') && !cKinds.includes('friend.accepted'))

  console.log('\n7. Isolation and profile privacy')
  r = await call('GET', '/api/social', { token: C.token })
  check('C has no friends, requests or blocks', r.json?.friends?.length === 0 && r.json?.incoming?.length === 0 && r.json?.blocked?.length === 0)
  r = await call('PUT', '/api/profile', { token: C.token, body: { displayName: 'C parity', privacyMode: 2 } })
  check('profile update accepted', r.status === 200, `status ${r.status}`)
  r = await call('GET', '/api/bootstrap', { token: C.token })
  check('profile update is stored for C only', r.json?.profile?.privacy_mode === 2)
  r = await call('GET', '/api/bootstrap', { token: B.token })
  check('B\'s profile is unaffected by C\'s update', r.json?.profile?.privacy_mode === 1)
  r = await call('GET', '/api/export', { token: A.token })
  check('export responds for the account owner', r.status === 200, `status ${r.status}`)
  r = await call('POST', '/api/auth/logout', { token: A2.token })
  check('logout ends the session', r.status === 200, `status ${r.status}`)
  r = await call('GET', '/api/auth/me', { token: A2.token })
  check('the logged-out token is refused (401)', r.status === 401, `status ${r.status}`)

  console.log('\n8. Remaining API surface (routes not exercised above)')
  r = await call('POST', '/api/auth/login', { body: { email: A.email, password: PW } })
  const adm = r.json?.token
  r = await call('GET', '/api/admin/flags?status=open', { token: adm })
  check('admin fraud-flag queue responds (200)', r.status === 200, `status ${r.status}`)
  r = await call('POST', '/api/admin/flags/parityprobeidxxxxxxxxxx', { token: adm, body: { status: 'dismissed' } })
  check('deciding an unknown flag is a clean 4xx', r.status >= 400 && r.status < 500, `status ${r.status}`)
  r = await call('GET', '/api/admin/holds', { token: adm })
  check('admin ranking-hold list responds (200)', r.status === 200, `status ${r.status}`)
  r = await call('GET', '/api/community', { token: B.token })
  check('community summary responds (200)', r.status === 200, `status ${r.status}`)
  r = await call('GET', '/api/health')
  check('health endpoint reports ok and a database check', r.status === 200 && r.json?.ok === true && r.json?.db === 'ok', `status ${r.status}`)
  r = await call('GET', '/api/stats', { token: B.token })
  check('stats responds with daily and lifetime totals', typeof r.json?.lifetime === 'number' && typeof r.json?.daily === 'number', `status ${r.status}`)
  r = await call('GET', '/api/achievements', { token: B.token })
  check('achievements respond for a signed-in account', r.status === 200, `status ${r.status}`)
  r = await call('PUT', '/api/settings', { token: B.token, body: { prefs: { dailyGoal: 2000 } } })
  check('settings update accepted', r.status === 200, `status ${r.status}`)
  r = await call('GET', '/api/bootstrap', { token: B.token })
  check('settings update is stored', r.json?.prefs?.dailyGoal === 2000, `value ${r.json?.prefs?.dailyGoal}`)
  r = await call('GET', '/api/invitations', { token: B.token })
  check('invitations list responds (200)', r.status === 200, `status ${r.status}`)
  r = await call('POST', '/api/invitations/parityprobeidxxxxxxxxxx/decline', { token: B.token })
  check('declining an unknown invitation is a clean 4xx', r.status >= 400 && r.status < 500, `status ${r.status}`)
  const oldCode = A.friendCode
  r = await call('POST', '/api/social/friend-code/rotate', { token: A.token })
  check('friend code rotates to a new value', r.status === 200 && typeof r.json?.friendCode === 'string' && r.json.friendCode !== oldCode, `status ${r.status}`)
  r = await call('POST', '/api/increments', { token: B.token, body: { items: [{ id: crypto.randomUUID(), amount: 7, source: 'counter', createdAt: Date.now() }] } })
  check('increment batch applies once', r.status === 200 && r.json?.applied === 1, `status ${r.status} ${r.text.slice(0, 100)}`)

  const D = await account('d')
  r = await call('POST', '/api/auth/change-password', { token: D.token, body: { currentPassword: PW, newPassword: 'new-correct-horse-2' } })
  check('password change accepted', r.status === 200, `status ${r.status} ${r.text.slice(0, 100)}`)
  r = await call('POST', '/api/auth/login', { body: { email: D.email, password: PW } })
  check('old password no longer works', r.status === 401, `status ${r.status}`)
  r = await call('POST', '/api/auth/login', { body: { email: D.email, password: 'new-correct-horse-2' } })
  const T2 = r.json?.token
  check('new password logs in', r.status === 200 && typeof T2 === 'string', `status ${r.status}`)
  r = await call('POST', '/api/auth/logout-all', { token: T2 })
  check('logout-all accepted', r.status === 200, `status ${r.status}`)
  r = await call('GET', '/api/auth/me', { token: T2 })
  check('every session is ended by logout-all', r.status === 401, `status ${r.status}`)
}

await run()
const passed = results.length - failed
console.log(`\nparity-test: ${passed} passed, ${failed} failed`)
process.exit(failed === 0 ? 0 : 1)
