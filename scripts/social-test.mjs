// Friends, blocks and groups: authorization, privacy, role escalation,
// invitation abuse, membership requests, and concurrent membership changes.
// Runs against a RUNNING API server (Express or the Worker PoC is NOT covered).
//   npm run test:social        (API_BASE defaults to http://127.0.0.1:8787)
// Needs a fresh server: the registration limit is 20 per IP per minute.
import crypto from 'node:crypto'
import { localDb, skippedDbCalls } from './lib/db-access.mjs'
import { refFor } from '../server/lib/refs.js'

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

async function call(method, path, { body, token } = {}) {
  const headers = {}
  if (body) headers['content-type'] = 'application/json'
  if (token) headers.authorization = `Bearer ${token}`
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  })
  return { status: res.status, json: await res.json().catch(() => null) }
}

const db = (await localDb())
const createdUserIds = []
// The token user `viewer` is shown for `target`. Mirrors the API's issuance exactly.
const ref = (viewer, target) => refFor(viewer.userId, target.userId)

async function account(tag) {
  const userId = `soc-${tag}-${RUN}-${crypto.randomBytes(3).toString('hex')}`
  const email = `social-${tag}-${RUN}@example.com`
  const r = await call('POST', '/api/auth/register', { body: { email, password: PW, userId } })
  if (r.status !== 201) throw new Error(`register ${tag}: ${r.status} ${JSON.stringify(r.json)}`)
  createdUserIds.push(r.json.userId)
  const social = await call('GET', '/api/social', { token: r.json.token })
  return { tag, userId: r.json.userId, claimedDeviceId: userId, token: r.json.token, code: social.json.friendCode }
}

// Friend helpers
async function befriend(from, to) {
  const r = await call('POST', '/api/friends/requests', { token: from.token, body: { code: to.code } })
  if (r.status !== 201) throw new Error(`request ${from.tag}->${to.tag}: ${r.status}`)
  const a = await call('POST', `/api/friends/requests/${ref(to, from)}/accept`, { token: to.token })
  if (a.status !== 200) throw new Error(`accept ${to.tag}: ${a.status}`)
}

const main = async () => {
  console.log('\n== Accounts')
  const A = await account('a')
  const B = await account('b')
  const C = await account('c')
  const D = await account('d')
  const E = await account('e')
  ok('five accounts registered with friend codes', [A, B, C, D, E].every((x) => /^[A-HJ-NP-Z2-9]{10}$/.test(x.code || '')))

  console.log('\n== Opaque references: no raw account ids on the wire')
  const F = await account('f')
  const G = await account('g')
  let r = await call('POST', '/api/blocks', { token: F.token, body: { userId: G.userId } })
  ok('raw account id is rejected as a block target', r.status === 400, `got ${r.status}`)
  r = await call('POST', '/api/friends/requests', { token: F.token, body: { code: G.code } })
  const fgTok = r.json?.userId
  ok('friend request reply carries a token, not the account id', r.status === 201 && fgTok !== G.userId && !JSON.stringify(r.json).includes(G.userId), JSON.stringify(r.json))
  ok('the token is the one F is shown for G', fgTok === ref(F, G))
  r = await call('GET', '/api/social', { token: G.token })
  ok('G sees F as incoming under G’s own token', r.json?.incoming?.some((x) => x.userId === ref(G, F)))
  ok('G’s social view has no raw id of F', !JSON.stringify(r.json).includes(F.userId))
  ok('the two viewers hold different tokens for the same person', ref(F, G) !== ref(G, F))
  r = await call('POST', `/api/friends/requests/${ref(F, G)}/accept`, { token: C.token })
  ok('a token issued to F does not work for C', r.status === 404, `got ${r.status}`)
  r = await call('POST', `/api/friends/requests/${G.userId}/accept`, { token: F.token })
  ok('a raw account id does not work as a route token', r.status === 404, `got ${r.status}`)
  r = await call('POST', `/api/friends/requests/${ref(G, F)}/accept`, { token: G.token })
  ok('G accepts with the token G was shown', r.status === 200, `got ${r.status}`)
  r = await call('POST', '/api/groups', { token: F.token, body: { name: 'Opaque circle', goal: 100 } })
  const GO = r.json?.group
  r = await call('POST', '/api/groups/join', { token: G.token, body: { code: GO?.inviteCode } })
  ok('G joins the group by code (immediate, open mode)', r.status === 200 || r.status === 201, `got ${r.status}`)
  r = await call('GET', `/api/groups/${GO.id}`, { token: F.token })
  const detailJson = JSON.stringify(r.json)
  ok('owner’s group view has no raw member ids', !detailJson.includes(F.userId) && !detailJson.includes(G.userId), 'raw id leaked')
  ok('owner’s member list uses the owner’s token for G', detailJson.includes(ref(F, G)))
  r = await call('PUT', `/api/groups/${GO.id}/members/${G.userId}/role`, { token: F.token, body: { role: 'admin' } })
  ok('raw member id is not accepted for role changes', r.status === 404, `got ${r.status}`)
  r = await call('PUT', `/api/groups/${GO.id}/members/${ref(F, G)}/role`, { token: F.token, body: { role: 'admin' } })
  ok('member role change works with the viewer’s token', r.status === 200, `got ${r.status}`)
  r = await call('GET', `/api/groups/${GO.id}`, { token: G.token })
  ok('G’s own view of the group leaks no raw ids', !JSON.stringify(r.json).includes(F.userId) && !JSON.stringify(r.json).includes(G.userId))

  console.log('\n== Friends: authorization and basic flow')
  r = await call('GET', '/api/social')
  ok('social overview without a session → 401', r.status === 401, `got ${r.status}`)
  r = await call('POST', '/api/friends/requests', { body: { code: B.code } })
  ok('friend request without a session → 401', r.status === 401, `got ${r.status}`)
  r = await call('POST', '/api/blocks', { body: { userId: 'not-a-token-at-all' } })
  ok('block without a session → 401', r.status === 401, `got ${r.status}`)
  r = await call('POST', '/api/groups', { body: { userId: A.userId, name: 'No session' } })
  ok('group create with a device id of an existing account → 401', r.status === 401, `got ${r.status}`)

  r = await call('POST', '/api/friends/requests', { token: A.token, body: { code: 'BADCODE' } })
  ok('malformed friend code → 400', r.status === 400, `got ${r.status}`)
  r = await call('POST', '/api/friends/requests', { token: A.token, body: { code: 'ZZZZZZZZZZ' } })
  ok('unknown friend code → 404', r.status === 404, `got ${r.status}`)
  r = await call('POST', '/api/friends/requests', { token: A.token, body: { code: A.code } })
  ok('cannot befriend yourself → 400', r.status === 400, `got ${r.status}`)

  r = await call('POST', '/api/friends/requests', { token: A.token, body: { code: B.code } })
  ok('A sends a request to B → 201 pending', r.status === 201 && r.json?.status === 'pending', JSON.stringify(r.json))
  r = await call('POST', '/api/friends/requests', { token: A.token, body: { code: B.code } })
  ok('duplicate request → 409', r.status === 409, `got ${r.status}`)
  r = await call('GET', '/api/social', { token: B.token })
  ok('B sees A as incoming', r.json?.incoming?.some((x) => x.userId === ref(B, A)))
  ok('B does not see A as friend yet', !r.json?.friends?.some((x) => x.userId === ref(B, A)))
  r = await call('GET', '/api/social', { token: C.token })
  ok('unrelated C sees no pending requests', !r.json?.incoming?.length && !r.json?.outgoing?.length)

  r = await call('POST', `/api/friends/requests/${ref(C, A)}/accept`, { token: C.token })
  ok('cross-account: C cannot accept a request between A and B → 404', r.status === 404, `got ${r.status}`)
  r = await call('POST', `/api/friends/requests/${ref(A, B)}/decline`, { token: A.token })
  ok('the sender cannot decline their own outgoing request → 404', r.status === 404, `got ${r.status}`)
  r = await call('POST', `/api/friends/requests/${ref(A, B)}/accept`, { token: A.token })
  ok('sender cannot accept their own request → 404', r.status === 404, `got ${r.status}`)

  r = await call('POST', `/api/friends/requests/${ref(B, A)}/accept`, { token: B.token })
  ok('B accepts A → 200', r.status === 200, `got ${r.status}`)
  r = await call('POST', `/api/friends/requests/${ref(B, A)}/accept`, { token: B.token })
  ok('accepting twice → 404', r.status === 404, `got ${r.status}`)
  r = await call('GET', '/api/social', { token: A.token })
  ok('A now lists B as friend', r.json?.friends?.some((x) => x.userId === ref(A, B)))

  // A sends to C, C declines; A cancels a second outgoing request.
  await call('POST', '/api/friends/requests', { token: A.token, body: { code: C.code } })
  r = await call('POST', `/api/friends/requests/${ref(C, A)}/decline`, { token: C.token })
  ok('C declines A → 200', r.status === 200, `got ${r.status}`)
  r = await call('GET', '/api/social', { token: C.token })
  ok('declined request disappears for C', !r.json?.incoming?.length)
  await call('POST', '/api/friends/requests', { token: A.token, body: { code: C.code } })
  r = await call('DELETE', `/api/friends/requests/${ref(A, C)}`, { token: A.token })
  ok('A cancels an outgoing request to C → 200', r.status === 200, `got ${r.status}`)
  r = await call('DELETE', `/api/friends/requests/${ref(B, C)}`, { token: B.token })
  ok('B cannot cancel a request that A sent to C → 404', r.status === 404, `got ${r.status}`)

  await befriend(A, D)
  r = await call('DELETE', `/api/friends/${ref(C, D)}`, { token: C.token })
  ok('C cannot unfriend D (not friends) → 404', r.status === 404, `got ${r.status}`)
  r = await call('DELETE', `/api/friends/${ref(A, D)}`, { token: A.token })
  ok('A removes D → 200', r.status === 200, `got ${r.status}`)
  await befriend(A, D)
  r = await call('GET', '/api/social', { token: A.token })
  ok('A and D are friends again (real list check)', r.json?.friends?.some((f) => f.userId === ref(A, D)))
  r = await call('GET', '/api/social', { token: D.token })
  ok('D sees A in the friends list after re-friending', r.json?.friends?.some((f) => f.userId === ref(D, A)))
  r = await call('POST', '/api/friends/requests', { token: D.token, body: { code: A.code } })
  ok('re-requesting an existing friend is refused, not duplicated', r.status !== 201, `got ${r.status}`)
  r = await call('GET', '/api/social', { token: A.token })
  ok('still exactly one friendship with D', r.json?.friends?.filter((f) => f.userId === ref(A, D)).length === 1)

  console.log('\n== Groups: create, privacy, codes')
  r = await call('POST', '/api/groups', { token: A.token, body: { name: 'x', goal: 10 } })
  ok('group name too short → 400', r.status === 400, `got ${r.status}`)
  r = await call('POST', '/api/groups', { token: A.token, body: { name: 'Bad mode', joinMode: 'anyone' } })
  ok('invalid join mode → 400', r.status === 400, `got ${r.status}`)
  r = await call('POST', '/api/groups', { token: A.token, body: { name: 'Bad vis', visibility: 'secret' } })
  ok('invalid visibility → 400', r.status === 400, `got ${r.status}`)

  r = await call('POST', '/api/groups', { token: A.token, body: { name: 'Circle One', goal: 5000, description: 'Private circle' } })
  const G1 = r.json?.group
  ok('owner creates private group → 201 with invite code', r.status === 201 && /^[A-Z0-9]{6}$/.test(G1?.inviteCode || '') && G1?.myRole === 'owner', JSON.stringify(r.json))
  ok('new group is private and open-join by default', G1?.visibility === 'private' && G1?.joinMode === 'open')
  let code1 = G1.inviteCode

  r = await call('GET', `/api/groups/${G1.id}`, { token: C.token })
  ok('non-member GET group → 404 (existence hidden)', r.status === 404, `got ${r.status}`)
  ok('non-member 404 body reveals no members', !JSON.stringify(r.json).includes(A.userId))
  r = await call('GET', `/api/groups/${G1.id}/members`, { token: C.token })
  ok('non-member cannot read member list → 404', r.status === 404, `got ${r.status}`)
  r = await call('GET', `/api/groups/${G1.id}/activity`, { token: C.token })
  ok('non-member cannot read activity → 404', r.status === 404, `got ${r.status}`)
  r = await call('GET', `/api/groups/${G1.id}/stats`, { token: C.token })
  ok('non-member cannot read stats → 404', r.status === 404, `got ${r.status}`)
  r = await call('POST', `/api/groups/${G1.id}/join`, { token: C.token })
  ok('private group cannot be joined by id → 404', r.status === 404, `got ${r.status}`)
  r = await call('GET', '/api/groups/discover', { token: C.token })
  ok('private group is not in discovery', !r.json?.groups?.some((g) => g.id === G1.id))
  r = await call('GET', '/api/groups', { token: C.token })
  ok('private group is not in C’s list', !r.json?.groups?.some((g) => g.id === G1.id))

  r = await call('POST', '/api/groups/join', { token: B.token, body: { code: code1 } })
  ok('B joins with the code (open group) → 200', r.status === 200 && r.json?.status === 'member', JSON.stringify(r.json))
  r = await call('GET', `/api/groups/${G1.id}`, { token: B.token })
  ok('member B sees the group', r.status === 200 && r.json?.group?.myRole === 'member')
  ok('member B does NOT see the invite code', r.json?.group?.inviteCode === undefined && !JSON.stringify(r.json).includes(code1))
  r = await call('GET', '/api/groups', { token: B.token })
  const bGroup = r.json?.groups?.find((g) => g.id === G1.id)
  ok('member B list entry has no invite code', bGroup && bGroup.invite_code === undefined && bGroup.inviteCode === undefined)
  r = await call('GET', '/api/groups', { token: A.token })
  ok('owner A list entry shows the invite code', r.json?.groups?.find((g) => g.id === G1.id)?.invite_code === code1)

  r = await call('POST', '/api/groups/join', { token: C.token, body: { code: 'NOPE99' } })
  ok('unknown code → 404', r.status === 404, `got ${r.status}`)
  r = await call('POST', '/api/groups/join', { token: C.token, body: { code: 'bad' } })
  ok('malformed code → 400', r.status === 400, `got ${r.status}`)

  console.log('\n== Role escalation (must be refused on the server)')
  r = await call('PUT', `/api/groups/${G1.id}/members/${ref(B, B)}/role`, { token: B.token, body: { role: 'admin' } })
  ok('member B cannot promote themself → 400 (own role)', r.status === 400, `got ${r.status}`)
  r = await call('PUT', `/api/groups/${G1.id}/members/${ref(B, A)}/role`, { token: B.token, body: { role: 'member' } })
  ok('member B cannot demote the owner → 403', r.status === 403, `got ${r.status}`)
  r = await call('PATCH', `/api/groups/${G1.id}`, { token: B.token, body: { name: 'Hijacked' } })
  ok('member B cannot rename → 403', r.status === 403, `got ${r.status}`)
  r = await call('PATCH', `/api/groups/${G1.id}`, { token: B.token, body: { visibility: 'public' } })
  ok('member B cannot make the group public → 403', r.status === 403, `got ${r.status}`)
  r = await call('POST', `/api/groups/${G1.id}/invite-code/rotate`, { token: B.token })
  ok('member B cannot rotate the invite code → 403', r.status === 403, `got ${r.status}`)
  r = await call('POST', `/api/groups/${G1.id}/transfer`, { token: B.token, body: { targetUserId: ref(B, B) } })
  ok('member B cannot transfer ownership → 400/403', r.status === 400 || r.status === 403, `got ${r.status}`)
  r = await call('POST', `/api/groups/${G1.id}/transfer`, { token: B.token, body: { targetUserId: ref(B, A) } })
  ok('member B cannot transfer ownership to the owner → 403', r.status === 403, `got ${r.status}`)
  r = await call('DELETE', `/api/groups/${G1.id}`, { token: B.token })
  ok('member B cannot delete the group → 403', r.status === 403, `got ${r.status}`)
  r = await call('DELETE', `/api/groups/${G1.id}/members/${ref(B, A)}`, { token: B.token })
  ok('member B cannot remove the owner → 403', r.status === 403, `got ${r.status}`)
  r = await call('GET', `/api/groups/${G1.id}/requests`, { token: B.token })
  ok('member B cannot list membership requests → 403', r.status === 403, `got ${r.status}`)
  r = await call('GET', `/api/groups/${G1.id}/invitations`, { token: B.token })
  ok('member B cannot list invitations → 403', r.status === 403, `got ${r.status}`)

  r = await call('PUT', `/api/groups/${G1.id}/members/${ref(A, B)}/role`, { token: A.token, body: { role: 'owner' } })
  ok('owner cannot assign owner via role change → 400', r.status === 400, `got ${r.status}`)
  r = await call('PUT', `/api/groups/${G1.id}/members/${ref(A, B)}/role`, { token: A.token, body: { role: 'superuser' } })
  ok('owner assigning an unknown role → 400', r.status === 400, `got ${r.status}`)
  r = await call('PUT', `/api/groups/${G1.id}/members/${ref(A, B)}/role`, { token: A.token, body: { role: 'admin' } })
  ok('owner promotes B to admin → 200', r.status === 200, `got ${r.status}`)

  r = await call('PATCH', `/api/groups/${G1.id}`, { token: B.token, body: { name: 'Circle Renamed' } })
  ok('admin B can rename → 200', r.status === 200 && r.json?.group?.name === 'Circle Renamed', `got ${r.status}`)
  r = await call('PATCH', `/api/groups/${G1.id}`, { token: B.token, body: { joinMode: 'approval' } })
  ok('admin B cannot change join mode → 403', r.status === 403, `got ${r.status}`)
  r = await call('POST', `/api/groups/${G1.id}/invite-code/rotate`, { token: B.token })
  ok('admin B cannot rotate the code → 403', r.status === 403, `got ${r.status}`)
  r = await call('PUT', `/api/groups/${G1.id}/members/${ref(B, A)}/role`, { token: B.token, body: { role: 'member' } })
  ok('admin B cannot demote the owner → 403', r.status === 403, `got ${r.status}`)
  r = await call('DELETE', `/api/groups/${G1.id}/members/${ref(B, A)}`, { token: B.token })
  ok('admin B cannot remove the owner → 403', r.status === 403, `got ${r.status}`)

  r = await call('POST', '/api/groups/join', { token: C.token, body: { code: code1 } })
  ok('C joins as member → 200', r.status === 200, `got ${r.status}`)
  r = await call('PUT', `/api/groups/${G1.id}/members/${ref(B, C)}/role`, { token: B.token, body: { role: 'admin' } })
  ok('admin B cannot promote C to admin → 403', r.status === 403, `got ${r.status}`)
  r = await call('DELETE', `/api/groups/${G1.id}/members/${ref(B, C)}`, { token: B.token })
  ok('admin B removes member C → 200', r.status === 200, `got ${r.status}`)
  r = await call('POST', '/api/groups/join', { token: C.token, body: { code: code1 } })
  ok('C rejoins with the code → 200', r.status === 200, `got ${r.status}`)
  r = await call('DELETE', `/api/groups/${G1.id}/members/${ref(C, B)}`, { token: C.token })
  ok('member C cannot remove admin B → 403', r.status === 403, `got ${r.status}`)

  r = await call('POST', `/api/groups/${G1.id}/invite-code/rotate`, { token: A.token })
  ok('owner rotates the invite code → 200', r.status === 200 && /^[A-Z0-9]{6}$/.test(r.json?.inviteCode || ''), `got ${r.status}`)
  const oldCode = code1
  code1 = r.json.inviteCode
  r = await call('POST', '/api/groups/join', { token: E.token, body: { code: oldCode } })
  ok('old invite code no longer works → 404', r.status === 404, `got ${r.status}`)

  console.log('\n== Invitations: friends only, no abuse, no code leak')
  await befriend(B, E)
  r = await call('POST', `/api/groups/${G1.id}/invitations`, { token: A.token, body: { targetUserId: ref(A, C) } })
  ok('owner cannot invite a non-friend → 403', r.status === 403, `got ${r.status}`)
  r = await call('POST', `/api/groups/${G1.id}/invitations`, { token: A.token, body: { targetUserId: ref(A, D) } })
  ok('owner invites a friend → 201', r.status === 201, `got ${r.status} ${JSON.stringify(r.json)}`)
  r = await call('POST', `/api/groups/${G1.id}/invitations`, { token: A.token, body: { targetUserId: ref(A, D) } })
  ok('duplicate pending invite → 409', r.status === 409, `got ${r.status}`)
  r = await call('POST', `/api/groups/${G1.id}/invitations`, { token: A.token, body: { targetUserId: ref(A, B) } })
  ok('inviting an existing admin member → 409', r.status === 409, `got ${r.status}`)
  r = await call('POST', `/api/groups/${G1.id}/invitations`, { token: C.token, body: { targetUserId: ref(C, E) } })
  ok('plain member cannot send invitations → 403', r.status === 403, `got ${r.status}`)
  r = await call('POST', `/api/groups/${G1.id}/invitations`, { token: B.token, body: { targetUserId: ref(B, D) } })
  ok('admin B cannot invite D (not B’s friend) → 403', r.status === 403, `got ${r.status}`)

  r = await call('GET', '/api/invitations', { token: D.token })
  const dInv = r.json?.invitations?.find((i) => i.groupId === G1.id)
  ok('D sees the invitation with name only', dInv && dInv.groupName === 'Circle Renamed')
  ok('invitation payload contains no invite code', !JSON.stringify(r.json).includes(code1))
  r = await call('GET', '/api/invitations', { token: C.token })
  ok('C does not see D’s invitation', !r.json?.invitations?.some((i) => i.groupId === G1.id))
  r = await call('POST', `/api/invitations/${dInv.id}/accept`, { token: C.token })
  ok('C cannot accept an invitation addressed to D → 404', r.status === 404, `got ${r.status}`)
  r = await call('POST', `/api/invitations/${dInv.id}/accept`, { token: D.token })
  ok('D accepts the invitation → 200', r.status === 200, `got ${r.status}`)
  r = await call('POST', `/api/invitations/${dInv.id}/accept`, { token: D.token })
  ok('accepting twice → 404', r.status === 404, `got ${r.status}`)
  r = await call('GET', `/api/groups/${G1.id}`, { token: D.token })
  ok('D is now a member (not owner, no code)', r.status === 200 && r.json?.group?.myRole === 'member' && r.json.group.inviteCode === undefined)

  // Block cancels pending invitations the blocked person sent. E blocks B after B invites E.
  r = await call('POST', `/api/groups/${G1.id}/invitations`, { token: B.token, body: { targetUserId: ref(B, E) } })
  ok('admin B invites friend E → 201', r.status === 201, `got ${r.status}`)
  r = await call('GET', `/api/groups/${G1.id}/invitations`, { token: A.token })
  const eInv = r.json?.invitations?.find((i) => i.userId === ref(A, E))
  ok('owner sees the pending invitation for E', Boolean(eInv))
  r = await call('POST', `/api/groups/${G1.id}/invitations/${eInv.id}/revoke`, { token: C.token })
  ok('member C cannot revoke invitations → 403', r.status === 403, `got ${r.status}`)
  r = await call('POST', `/api/groups/${G1.id}/invitations/${eInv.id}/revoke`, { token: A.token })
  ok('owner revokes the invitation → 200', r.status === 200, `got ${r.status}`)
  r = await call('POST', `/api/groups/${G1.id}/invitations`, { token: B.token, body: { targetUserId: ref(B, E) } })
  ok('re-invite after revoke → 201', r.status === 201, `got ${r.status}`)
  r = await call('GET', '/api/invitations', { token: E.token })
  const eList = r.json?.invitations?.find((i) => i.groupId === G1.id)
  ok('E sees the new invitation', Boolean(eList))
  r = await call('POST', `/api/invitations/${eList.id}/decline`, { token: E.token })
  ok('E declines → 200', r.status === 200, `got ${r.status}`)
  r = await call('POST', `/api/groups/${G1.id}/invitations`, { token: B.token, body: { targetUserId: ref(B, E) } })
  ok('re-invite E after decline → 201', r.status === 201, `got ${r.status}`)
  r = await call('POST', '/api/blocks', { token: E.token, body: { userId: ref(E, B) } })
  ok('E blocks B → 201', r.status === 201, `got ${r.status}`)
  r = await call('GET', '/api/invitations', { token: E.token })
  ok('pending invitation from the blocked B is revoked silently', !r.json?.invitations?.some((i) => i.groupId === G1.id))
  r = await call('POST', `/api/groups/${G1.id}/invitations`, { token: B.token, body: { targetUserId: ref(B, E) } })
  ok('after a block, B cannot invite E → 403', r.status === 403, `got ${r.status}`)
  r = await call('POST', '/api/friends/requests', { token: B.token, body: { code: E.code } })
  ok('blocked B gets 404 for E’s code (no disclosure)', r.status === 404, `got ${r.status}`)
  r = await call('GET', '/api/social', { token: B.token })
  ok('blocker E is not visible to B in any list', !JSON.stringify(r.json).includes(E.userId))
  r = await call('POST', '/api/friends/requests', { token: E.token, body: { code: B.code } })
  ok('E cannot re-friend B while blocking → 409', r.status === 409, `got ${r.status}`)
  r = await call('DELETE', `/api/blocks/${ref(E, B)}`, { token: E.token })
  ok('E unblocks B → 200', r.status === 200, `got ${r.status}`)

  console.log('\n== Membership requests (approval mode)')
  r = await call('POST', '/api/groups', { token: A.token, body: { name: 'Gated Circle', visibility: 'private', joinMode: 'approval' } })
  const G2 = r.json?.group
  ok('approval-mode group created', r.status === 201 && G2?.joinMode === 'approval', `got ${r.status}`)
  r = await call('POST', '/api/groups/join', { token: C.token, body: { code: G2.inviteCode } })
  ok('joining an approval group by code → 202 requested', r.status === 202 && r.json?.status === 'requested', `got ${r.status}`)
  r = await call('GET', `/api/groups/${G2.id}`, { token: C.token })
  ok('requester still cannot see the group → 404', r.status === 404, `got ${r.status}`)
  r = await call('POST', '/api/groups/join', { token: C.token, body: { code: G2.inviteCode } })
  ok('duplicate request → 409', r.status === 409, `got ${r.status}`)

  // Three simultaneous requests from D must produce exactly one pending row.
  const burst = await Promise.all(
    [1, 2, 3].map(() => call('POST', '/api/groups/join', { token: D.token, body: { code: G2.inviteCode } }))
  )
  const accepted = burst.filter((x) => x.status === 202).length
  ok('3 concurrent requests from D → exactly one accepted', accepted === 1, JSON.stringify(burst.map((x) => x.status)))
  const pendingD = db
    .prepare("SELECT COUNT(*) AS c FROM group_requests WHERE group_id = ? AND user_id = ? AND status = 'pending'")
    .get(G2.id, D.userId).c
  ok('exactly one pending request row for D in the database', Number(pendingD) === 1, `rows=${pendingD}`)

  r = await call('GET', `/api/groups/${G2.id}/requests`, { token: A.token })
  const reqs = r.json?.requests || []
  ok('owner lists both pending requests', reqs.length === 2, `got ${reqs.length}`)
  const reqC = reqs.find((x) => x.userId === ref(A, C))
  const reqD = reqs.find((x) => x.userId === ref(A, D))
  r = await call('GET', `/api/groups/${G2.id}/requests`, { token: C.token })
  ok('requester C cannot list requests → 404 (not a member)', r.status === 404, `got ${r.status}`)

  // Two admins/owners deciding the same request concurrently: one wins.
  await call('PUT', `/api/groups/${G2.id}/members/${ref(A, B)}/role`, { token: A.token, body: { role: 'admin' } })
  const race = await Promise.all([
    call('POST', `/api/groups/${G2.id}/requests/${reqD.id}/decision`, { token: A.token, body: { approve: true } }),
    call('POST', `/api/groups/${G2.id}/requests/${reqD.id}/decision`, { token: B.token, body: { approve: true } })
  ])
  const wins = race.filter((x) => x.status === 200).length
  ok('concurrent approvals → exactly one succeeds', wins === 1, JSON.stringify(race.map((x) => x.status)))
  const dRows = db.prepare('SELECT COUNT(*) AS c FROM group_members WHERE group_id = ? AND user_id = ?').get(G2.id, D.userId).c
  ok('D is in the group exactly once', Number(dRows) === 1, `rows=${dRows}`)
  r = await call('GET', `/api/groups/${G2.id}`, { token: D.token })
  ok('approved D can now see the group', r.status === 200)

  r = await call('POST', `/api/groups/${G2.id}/requests/${reqD.id}/decision`, { token: A.token, body: { approve: true } })
  ok('deciding an already-decided request → 404', r.status === 404, `got ${r.status}`)
  r = await call('POST', `/api/groups/${G2.id}/requests/${reqC.id}/decision`, { token: C.token, body: { approve: true } })
  ok('a non-member cannot decide a request (sees nothing) → 404', r.status === 404, `got ${r.status}`)
  r = await call('POST', `/api/groups/${G2.id}/requests/${reqC.id}/decision`, { token: A.token, body: { approve: 'yes' } })
  ok('non-boolean decision → 400', r.status === 400, `got ${r.status}`)
  r = await call('POST', `/api/groups/${G2.id}/requests/${reqC.id}/decision`, { token: A.token, body: { approve: false } })
  ok('owner rejects C → 200', r.status === 200, `got ${r.status}`)
  r = await call('GET', `/api/groups/${G2.id}`, { token: C.token })
  ok('rejected C stays outside', r.status === 404)
  r = await call('POST', '/api/groups/join', { token: C.token, body: { code: G2.inviteCode } })
  ok('C re-requests after rejection → 202', r.status === 202, `got ${r.status}`)
  r = await call('DELETE', `/api/groups/${G2.id}/requests/mine`, { token: C.token })
  ok('C withdraws their own request → 200', r.status === 200, `got ${r.status}`)
  r = await call('DELETE', `/api/groups/${G2.id}/requests/mine`, { token: C.token })
  ok('withdrawing again → 404', r.status === 404, `got ${r.status}`)

  console.log('\n== Concurrent membership changes')
  const joins = await Promise.all(
    [1, 2, 3, 4, 5].map(() => call('POST', '/api/groups/join', { token: E.token, body: { code: code1 } }))
  )
  ok('5 concurrent joins by E → all 200 (idempotent)', joins.every((x) => x.status === 200), JSON.stringify(joins.map((x) => x.status)))
  const eRows = db.prepare('SELECT COUNT(*) AS c FROM group_members WHERE group_id = ? AND user_id = ?').get(G1.id, E.userId).c
  ok('E appears in G1 exactly once', Number(eRows) === 1, `rows=${eRows}`)
  r = await call('POST', `/api/groups/${G1.id}/leave`, { token: E.token })
  ok('E leaves G1 → 200', r.status === 200, `got ${r.status}`)

  console.log('\n== Private groups: code-based joining is immediate; codes are owner-only')
  r = await call('POST', '/api/groups', { token: A.token, body: { name: 'Quiet Circle' } })
  const H = r.json?.group
  ok('private group defaults to open join mode', H?.visibility === 'private' && H?.joinMode === 'open')
  r = await call('POST', '/api/groups/join', { token: E.token, body: { code: H.inviteCode } })
  ok('valid private-group code joins immediately (200, no approval)', r.status === 200 && r.json?.status === 'member', `got ${r.status} ${JSON.stringify(r.json)}`)
  r = await call('GET', '/api/groups/discover', { token: C.token })
  ok('private open group is not in discovery', !r.json?.groups?.some((g) => g.id === H.id))
  r = await call('GET', '/api/community', { token: C.token })
  ok('community response contains no invite codes', !JSON.stringify(r.json).includes(H.inviteCode))
  r = await call('GET', '/api/groups', { token: E.token })
  const eEntry = r.json?.groups?.find((g) => g.id === H.id)
  ok('member E list entry has no invite code', eEntry && eEntry.invite_code === undefined && eEntry.inviteCode === undefined)
  r = await call('GET', `/api/groups/${H.id}/members`, { token: E.token })
  ok('member list contains no invite code', r.status === 200 && !JSON.stringify(r.json).includes(H.inviteCode))
  r = await call('GET', `/api/groups/${H.id}/activity`, { token: E.token })
  ok('activity contains no invite code', !JSON.stringify(r.json).includes(H.inviteCode))
  r = await call('GET', `/api/groups/${H.id}/stats`, { token: E.token })
  ok('stats contain no invite code', !JSON.stringify(r.json).includes(H.inviteCode))
  r = await call('GET', `/api/groups/${H.id}`, { token: E.token })
  ok('member view has no invite code', r.status === 200 && r.json?.group?.inviteCode === undefined)
  r = await call('GET', `/api/groups/${H.id}`, { token: A.token })
  ok('owner view shows the invite code', r.json?.group?.inviteCode === H.inviteCode)
  r = await call('POST', `/api/groups/${H.id}/invite-code/rotate`, { token: E.token })
  ok('member cannot rotate the code → 403', r.status === 403, `got ${r.status}`)
  r = await call('POST', `/api/groups/${H.id}/invite-code/rotate`, { token: A.token })
  const newH = r.json?.inviteCode
  ok('owner rotates the code', r.status === 200 && newH && newH !== H.inviteCode)
  r = await call('POST', `/api/groups/${H.id}/leave`, { token: E.token })
  r = await call('POST', '/api/groups/join', { token: E.token, body: { code: H.inviteCode } })
  ok('rotated-out code no longer joins → 404', r.status === 404, `got ${r.status}`)
  r = await call('POST', '/api/groups/join', { token: E.token, body: { code: newH } })
  ok('new code joins immediately → 200', r.status === 200 && r.json?.status === 'member', `got ${r.status}`)
  r = await call('PATCH', `/api/groups/${H.id}`, { token: A.token, body: { joinMode: 'approval' } })
  ok('owner may optionally switch to approval → 200', r.status === 200 && r.json?.group?.joinMode === 'approval', `got ${r.status}`)
  r = await call('PATCH', `/api/groups/${H.id}`, { token: A.token, body: { joinMode: 'open' } })
  ok('owner switches back to open → 200', r.status === 200 && r.json?.group?.joinMode === 'open', `got ${r.status}`)

  console.log('\n== Public groups and discovery')
  r = await call('POST', '/api/groups', { token: A.token, body: { name: 'Open Public', visibility: 'public', joinMode: 'open', description: 'Anyone can join' } })
  const P1 = r.json?.group
  r = await call('POST', '/api/groups', { token: A.token, body: { name: 'Gated Public', visibility: 'public', joinMode: 'approval' } })
  const P2 = r.json?.group
  r = await call('GET', '/api/groups/discover', { token: C.token })
  ok('C discovers public groups', r.json?.groups?.some((g) => g.id === P1.id) && r.json?.groups?.some((g) => g.id === P2.id))
  ok('discovery shows no invite codes', !JSON.stringify(r.json).includes('inviteCode') && !JSON.stringify(r.json).includes(code1))
  r = await call('POST', `/api/groups/${P1.id}/join`, { token: C.token })
  ok('C joins open public group by id → 200', r.status === 200 && r.json?.status === 'member', `got ${r.status}`)
  r = await call('POST', `/api/groups/${P2.id}/join`, { token: E.token })
  ok('E requests an approval public group → 202', r.status === 202, `got ${r.status}`)
  r = await call('GET', '/api/groups/discover', { token: C.token })
  ok('joined group leaves C’s discovery list', !r.json?.groups?.some((g) => g.id === P1.id))

  console.log('\n== Activity, statistics, contributions')
  const inc = (token, userId, amount, groupId) =>
    call('POST', '/api/increments', {
      token,
      body: {
        userId,
        items: [{ id: crypto.randomUUID(), amount, source: 'counter', createdAt: Date.now(), groupId }]
      }
    })
  r = await inc(A.token, A.userId, 7, G1.id)
  ok('owner contributes to G1 → 200', r.status === 200, `got ${r.status}`)
  r = await inc(B.token, B.userId, 5, G1.id)
  ok('admin contributes to G1 → 200', r.status === 200, `got ${r.status}`)
  r = await inc(E.token, E.userId, 3, G1.id)
  ok('a non-member cannot contribute to G1 → 403', r.status === 403, `got ${r.status}`)
  r = await call('GET', `/api/groups/${G1.id}/stats`, { token: B.token })
  ok('stats: total equals the sum of member contributions', r.status === 200 && r.json?.stats?.total === 12, JSON.stringify(r.json))
  ok('stats: my total is my own contribution', r.json?.stats?.mine === 5)
  r = await call('GET', `/api/groups/${G1.id}/activity`, { token: B.token })
  const acts = r.json?.activity || []
  ok('activity lists membership and role events', acts.some((a) => a.action === 'member.join') && acts.some((a) => a.action === 'role.change'))
  ok('activity leaks no invite code', !JSON.stringify(r.json).includes(code1))
  r = await call('GET', `/api/groups/${G1.id}/members`, { token: C.token })
  ok('member C can read the member list', r.status === 200 && Array.isArray(r.json?.members) && r.json.members.length >= 3)

  console.log('\n== Owner transfer race, leave, delete')
  r = await call('POST', `/api/groups/${G1.id}/leave`, { token: A.token })
  ok('owner cannot leave while others remain → 409', r.status === 409, `got ${r.status}`)

  const G3 = (await call('POST', '/api/groups', { token: A.token, body: { name: 'Transfer Race' } })).json.group
  await call('POST', '/api/groups/join', { token: B.token, body: { code: G3.inviteCode } })
  await call('POST', '/api/groups/join', { token: C.token, body: { code: G3.inviteCode } })
  const xfer = await Promise.all([
    call('POST', `/api/groups/${G3.id}/transfer`, { token: A.token, body: { targetUserId: ref(A, B) } }),
    call('POST', `/api/groups/${G3.id}/transfer`, { token: A.token, body: { targetUserId: ref(A, C) } })
  ])
  ok('two concurrent transfers → exactly one succeeds', xfer.filter((x) => x.status === 200).length === 1, JSON.stringify(xfer.map((x) => x.status)))
  const owners = db.prepare("SELECT COUNT(*) AS c FROM group_members WHERE group_id = ? AND role = 'owner'").get(G3.id).c
  ok('exactly one owner row after the race', Number(owners) === 1, `owners=${owners}`)

  // G4: delete only by owner; contributions survive; new contributions refused.
  const G4 = (await call('POST', '/api/groups', { token: A.token, body: { name: 'Doomed Circle' } })).json.group
  await call('POST', '/api/groups/join', { token: B.token, body: { code: G4.inviteCode } })
  await inc(A.token, A.userId, 9, G4.id)
  r = await call('DELETE', `/api/groups/${G4.id}`, { token: B.token })
  ok('member B cannot delete → 403', r.status === 403, `got ${r.status}`)
  r = await call('DELETE', `/api/groups/${G4.id}`, { token: A.token })
  ok('owner deletes the group → 200', r.status === 200, `got ${r.status}`)
  r = await call('GET', `/api/groups/${G4.id}`, { token: B.token })
  ok('deleted group → 404 for former members', r.status === 404)
  r = await inc(B.token, B.userId, 4, G4.id)
  ok('contributing to a deleted group → 403', r.status === 403, `got ${r.status}`)
  const kept = db.prepare('SELECT COUNT(*) AS c FROM transactions WHERE group_id = ?').get(G4.id).c
  ok('history survives deletion (contribution row kept)', Number(kept) === 1, `rows=${kept}`)
  r = await call('GET', '/api/groups', { token: A.token })
  ok('deleted group is gone from the list', !r.json?.groups?.some((g) => g.id === G4.id))

  // Sole owner leaving retires the group.
  const G5 = (await call('POST', '/api/groups', { token: E.token, body: { name: 'Solo Circle' } })).json.group
  r = await call('POST', `/api/groups/${G5.id}/leave`, { token: E.token })
  ok('sole owner leaves → 200 and the group is retired', r.status === 200)
  r = await call('GET', `/api/groups/${G5.id}`, { token: E.token })
  ok('retired group is hidden', r.status === 404)

  console.log('\n== Audit trail')
  const auditRows = db.prepare('SELECT action FROM audit_log WHERE group_id = ?').all(G1.id).map((x) => x.action)
  const wanted = ['role.change', 'member.remove', 'invite.create', 'invite.revoke', 'member.join']
  const missing = wanted.filter((k) => !auditRows.includes(k))
  ok('audit log records joins, requests, invites, role changes and removals for G1', missing.length === 0, `missing=${missing.join(',')}`)
  const auditText = db.prepare('SELECT detail FROM audit_log WHERE group_id = ?').all(G1.id).map((x) => x.detail).join(' ')
  ok('audit detail never stores an invite code', !auditText.includes(code1))

  console.log('\n== Block removes friendship; blocked person sees nothing')
  r = await call('POST', '/api/blocks', { token: B.token, body: { userId: ref(B, A) } })
  ok('B blocks A → 201', r.status === 201, `got ${r.status}`)
  r = await call('GET', '/api/social', { token: A.token })
  ok('blocked A no longer lists B as friend', !r.json?.friends?.some((f) => f.userId === ref(A, B)))
  ok('blocked A’s view has no trace of the block', !JSON.stringify(r.json).includes(B.userId))
  r = await call('POST', '/api/friends/requests', { token: A.token, body: { code: B.code } })
  ok('blocked A gets 404 for B’s code (silent)', r.status === 404, `got ${r.status}`)
  r = await call('POST', `/api/groups/${G1.id}/invitations`, { token: B.token, body: { targetUserId: ref(B, A) } })
  ok('admin B cannot invite blocked A → 403', r.status === 403, `got ${r.status}`)
  r = await call('POST', '/api/blocks', { token: B.token, body: { userId: ref(B, B) } })
  ok('cannot block yourself → 400', r.status === 400, `got ${r.status}`)
  r = await call('GET', '/api/social', { token: B.token })
  ok('B’s block list shows A', r.json?.blocked?.some((x) => x.userId === ref(B, A)))
  r = await call('DELETE', `/api/blocks/${ref(B, A)}`, { token: B.token })
  ok('B unblocks A → 200', r.status === 200, `got ${r.status}`)
  r = await call('DELETE', `/api/blocks/${ref(B, A)}`, { token: B.token })
  ok('unblocking twice → 404', r.status === 404, `got ${r.status}`)
  // A has already sent more than 10 friend requests this minute, so the per-minute
  // limit must engage. That is the rate limit working, not a failure of the block logic.
  r = await call('POST', '/api/friends/requests', { token: A.token, body: { code: B.code } })
  ok('friend-request rate limit engages for a burst from one account → 429', r.status === 429, `got ${r.status}`)
  r = await call('POST', '/api/friends/requests', { token: E.token, body: { code: B.code } })
  ok('after unblock, E can send B a request → 201', r.status === 201, `got ${r.status}`)

  // Cleanup: remove this run's rows so repeated runs do not accumulate.
  const ids = createdUserIds
  if (ids.length) {
    const q = (sql) => db.prepare(sql)
    const ph = ids.map(() => '?').join(',')
    const gids = q(`SELECT DISTINCT group_id FROM group_members WHERE user_id IN (${ph})`).all(...ids).map((x) => x.group_id)
    for (const gid of gids) {
      q('DELETE FROM audit_log WHERE group_id = ?').run(gid)
      q('DELETE FROM group_invites WHERE group_id = ?').run(gid)
      q('DELETE FROM group_requests WHERE group_id = ?').run(gid)
      q('DELETE FROM group_members WHERE group_id = ?').run(gid)
      q('DELETE FROM transactions WHERE group_id = ?').run(gid)
      q('DELETE FROM groups WHERE id = ?').run(gid)
    }
    q(`DELETE FROM friendships WHERE user_a IN (${ph}) OR user_b IN (${ph})`).run(...ids, ...ids)
    q(`DELETE FROM blocks WHERE blocker_id IN (${ph}) OR blocked_id IN (${ph})`).run(...ids, ...ids)
    q(`DELETE FROM sessions WHERE account_id IN (SELECT id FROM accounts WHERE user_id IN (${ph}))`).run(...ids)
    q(`DELETE FROM accounts WHERE user_id IN (${ph})`).run(...ids)
    q(`DELETE FROM transactions WHERE user_id IN (${ph})`).run(...ids)
    q(`DELETE FROM settings WHERE user_id IN (${ph})`).run(...ids)
    q(`DELETE FROM users WHERE id IN (${ph})`).run(...ids)
    console.log('  (social test data cleaned up)')
  }

  console.log(`\n${passed} passed, ${failed} failed`)
  if (failed) process.exit(1)
}

main().catch((err) => {
  console.error('social test crashed:', err)
  process.exit(1)
})
