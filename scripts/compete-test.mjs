// Competitions, rankings, anti-fraud, admin, and notifications, against a RUNNING
// API server with a FRESH database (the registration limit is 20/min per IP).
//   npm run test:compete          (API_BASE defaults to http://127.0.0.1:8787)
import crypto from 'node:crypto'
import { localDb, dbOnly, grantAdmin } from './lib/db-access.mjs'
import { rankToken } from '../server/lib/competitions.js'
import { refFor } from '../server/lib/refs.js'

const BASE = process.env.API_BASE || 'http://127.0.0.1:8787'
const RUN = Date.now().toString(36)
const PW = 'correct-horse-1'
const DAY = 86_400_000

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
  const res = await fetch(`${BASE}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined })
  return { status: res.status, json: await res.json().catch(() => null) }
}

const db = (await localDb())
const users = []

async function account(tag, optIn = true) {
  const userId = `cmp-${tag}-${RUN}-${crypto.randomBytes(3).toString('hex')}`
  const email = `compete-${tag}-${RUN}@example.com`
  const r = await call('POST', '/api/auth/register', { body: { email, password: PW, userId } })
  if (r.status !== 201) throw new Error(`register ${tag}: ${r.status} ${JSON.stringify(r.json)}`)
  users.push(r.json.userId)
  // New accounts default to hidden (privacy_mode 0). Ranked accounts must opt in explicitly.
  if (optIn) {
    const p = await call('PUT', '/api/profile', {
      token: r.json.token,
      body: { displayName: `Person ${tag}`, nickname: `Nick ${tag}`, privacyMode: 1 }
    })
    if (p.status !== 200) throw new Error(`opt in ${tag}: ${p.status} ${JSON.stringify(p.json)}`)
  }
  const social = await call('GET', '/api/social', { token: r.json.token })
  return { tag, userId: r.json.userId, claimedDeviceId: userId, email, token: r.json.token, code: social.json.friendCode }
}

async function befriend(from, to) {
  await call('POST', '/api/friends/requests', { token: from.token, body: { code: to.code } })
  const a = await call('POST', `/api/friends/requests/${refFor(to.userId, from.userId)}/accept`, { token: to.token })
  if (a.status !== 200) throw new Error(`befriend ${from.tag}-${to.tag}: ${a.status}`)
}

const item = (amount, groupId, createdAt = Date.now()) => ({
  id: crypto.randomUUID(),
  amount,
  source: 'counter',
  createdAt,
  ...(groupId ? { groupId } : {})
})
const contribute = (u, items) => call('POST', '/api/increments', { token: u.token, body: { userId: u.userId, items } })

const main = async () => {
  console.log('\n== Setup')
  const A = await account('a') // circle owner
  const B = await account('b') // plain member
  const C = await account('c') // admin of circle later
  const E = await account('e') // non-member, later held
  const F = await account('f', false) // never opted in: default must be hidden
  dbOnly(ok, 'new account defaults to privacy_mode 0 (hidden)', () => db.prepare('SELECT privacy_mode AS m FROM users WHERE id = ?').get(F.userId).m === 0)
  const Z = await account('z') // becomes admin via the owner's script
  await befriend(A, B)
  await befriend(A, C)

  // Make Z an admin with the real script (same path the owner would use).
  await grantAdmin(Z.email, { base: BASE })
  dbOnly(ok, 'F privacy_mode set to 0 (hidden) before ranking checks', () => {
    db.prepare('UPDATE users SET privacy_mode = 0 WHERE id = ?').run(F.userId)
    return true
  })

  let r = await call('GET', '/api/auth/me', { token: Z.token })
  ok('admin flag via script → isAdmin true in /api/auth/me', r.json?.isAdmin === true)
  r = await call('GET', '/api/auth/me', { token: B.token })
  ok('non-admin → isAdmin false', r.json?.isAdmin === false)

  console.log('\n== Notifications')
  r = await call('GET', `/api/notifications?userId=${A.userId}`)
  ok('notifications without a session for an account → 401', r.status === 401, `got ${r.status}`)
  // E sends A a fresh request (B and A are already friends from setup).
  r = await call('POST', '/api/friends/requests', { token: E.token, body: { code: A.code } })
  r = await call('GET', '/api/notifications', { token: A.token })
  const reqN = r.json?.items?.find((n) => n.kind === 'friend.request')
  ok('recipient gets friend.request with unread count', Boolean(reqN) && r.json.unread >= 1)
  ok('friend.request payload carries no user id', reqN && !JSON.stringify(reqN.data).includes(E.userId))
  r = await call('POST', `/api/friends/requests/${refFor(A.userId, E.userId)}/accept`, { token: A.token })
  r = await call('GET', '/api/notifications', { token: E.token })
  ok('requester gets friend.accepted', r.json?.items?.some((n) => n.kind === 'friend.accepted'))

  r = await call('POST', '/api/notifications/read', { token: E.token, body: { ids: [reqN.id] } })
  r = await call('GET', '/api/notifications', { token: A.token })
  const stillUnread = r.json.unread
  r = await call('POST', '/api/notifications/read', { token: B.token, body: { ids: r.json.items.map((n) => n.id) } })
  r = await call('GET', '/api/notifications', { token: A.token })
  ok('cross-account: B cannot mark A’s notifications read', r.json.unread === stillUnread && stillUnread >= 1)
  r = await call('POST', '/api/notifications/read', { token: A.token, body: {} })
  ok('marking read without a valid body → 400', r.status === 400, `got ${r.status}`)
  r = await call('POST', '/api/notifications/read', { token: A.token, body: { all: true } })
  ok('mark all read → unread 0', r.status === 200 && r.json.unread === 0)

  console.log('\n== Group competitions, visibility, scoring')
  r = await call('POST', '/api/groups', { token: A.token, body: { name: 'Competing Circle' } })
  const G = r.json.group
  await call('POST', '/api/groups/join', { token: B.token, body: { code: G.inviteCode } })
  await call('POST', '/api/groups/join', { token: C.token, body: { code: G.inviteCode } })
  r = await call('PUT', `/api/groups/${G.id}/members/${refFor(A.userId, C.userId)}/role`, { token: A.token, body: { role: 'admin' } })
  ok('owner made C an admin', r.status === 200)
  r = await call('GET', '/api/notifications', { token: C.token })
  ok('role change notifies the target', r.json?.items?.some((n) => n.kind === 'group.role' && n.data.role === 'admin'))

  const startsAt = Date.now() - 1000
  const cg = { title: 'Circle sprint', description: 'Friendly week', startsAt, endsAt: startsAt + 3 * DAY }
  r = await call('POST', `/api/groups/${G.id}/competitions`, { token: E.token, body: cg })
  ok('non-member cannot create a group competition → 404', r.status === 404, `got ${r.status}`)
  r = await call('POST', `/api/groups/${G.id}/competitions`, { token: B.token, body: cg })
  ok('plain member cannot create a group competition → 403', r.status === 403, `got ${r.status}`)
  r = await call('POST', `/api/groups/${G.id}/competitions`, { token: A.token, body: { ...cg, title: 'ab' } })
  ok('title too short → 400', r.status === 400, `got ${r.status}`)
  r = await call('POST', `/api/groups/${G.id}/competitions`, { token: A.token, body: { ...cg, endsAt: startsAt } })
  ok('end not after start → 400', r.status === 400, `got ${r.status}`)
  r = await call('POST', `/api/groups/${G.id}/competitions`, { token: A.token, body: { ...cg, endsAt: startsAt + 100 * DAY } })
  ok('longer than 90 days → 400', r.status === 400, `got ${r.status}`)
  r = await call('POST', `/api/groups/${G.id}/competitions`, { token: A.token, body: { ...cg, endsAt: startsAt + 1000 } })
  ok('shorter than one hour → 400', r.status === 400, `got ${r.status}`)
  r = await call('POST', `/api/groups/${G.id}/competitions`, { token: A.token, body: cg })
  const CG = r.json?.competition
  ok('owner creates a group competition → 201', r.status === 201 && CG?.scope === 'group', `got ${r.status} ${JSON.stringify(r.json)}`)
  r = await call('GET', '/api/notifications', { token: B.token })
  ok('members are notified of a new competition', r.json?.items?.some((n) => n.kind === 'competition.new' && n.data.title === 'Circle sprint'))
  r = await call('GET', `/api/competitions/${CG.id}`, { token: E.token })
  ok('non-member cannot see a group competition → 404', r.status === 404, `got ${r.status}`)
  r = await call('GET', '/api/competitions', { token: E.token })
  ok('non-member list excludes the group competition', !r.json?.competitions?.some((c) => c.id === CG.id))
  r = await call('POST', `/api/competitions/${CG.id}/join`, { token: E.token })
  ok('non-member cannot join → 404', r.status === 404, `got ${r.status}`)
  r = await call('POST', `/api/competitions/${CG.id}/join`, { token: B.token })
  ok('member joins → joined', r.status === 200 && r.json?.competition?.mine?.joined === true)
  await call('POST', `/api/competitions/${CG.id}/join`, { token: C.token })
  await call('POST', `/api/competitions/${CG.id}/join`, { token: A.token })

  r = await contribute(B, [item(40, G.id)])
  ok('B contributes 40 to the group', r.status === 200, `got ${r.status}`)
  r = await contribute(B, [item(100)]) // personal contribution, no group id
  r = await contribute(C, [item(40, G.id)])
  r = await contribute(A, [item(70, G.id)])
  r = await call('GET', `/api/competitions/${CG.id}`, { token: B.token })
  const rank = r.json?.competition?.ranking || []
  ok('ranking: A first with 70', rank[0]?.token === rankToken(CG.id, A.userId) && rank[0]?.total === 70, JSON.stringify(rank))
  ok('ranking: B is second with 40 (personal 100 not counted)', rank[1]?.token === rankToken(CG.id, B.userId) && rank[1]?.total === 40, JSON.stringify(rank))
  ok('ranking rows carry a label and an opaque token', rank.every((x) => x.label && x.token && !('userId' in x)))
  ok('no internal user id appears anywhere in the competition response', ![A, B, C].some((u) => JSON.stringify(r.json).includes(u.userId)))
  ok('viewer B is flagged isYou on their own row only', rank.filter((x) => x.isYou).length === 1 && rank.find((x) => x.isYou)?.token === rankToken(CG.id, B.userId))
  ok('B’s own rank is 2', r.json?.competition?.mine?.rank === 2, JSON.stringify(r.json?.competition?.mine))
  ok('ranking contains no invite code', !JSON.stringify(r.json).includes(G.inviteCode))

  console.log('\n== Global competitions and admin rules')
  const gStart = Date.now() - 1000
  const gc = { title: 'Community week', description: 'Open to all', startsAt: gStart, endsAt: gStart + 3 * DAY }
  r = await call('POST', '/api/admin/competitions', { token: B.token, body: gc })
  ok('non-admin cannot create global competitions → 403', r.status === 403, `got ${r.status}`)
  r = await call('POST', '/api/admin/competitions', { body: gc })
  ok('anonymous cannot reach admin → 401', r.status === 401, `got ${r.status}`)
  r = await call('POST', '/api/admin/competitions', { token: Z.token, body: { ...gc, endsAt: gStart + 91 * DAY } })
  ok('admin: global competition longer than 90 days → 400', r.status === 400, `got ${r.status}`)
  r = await call('POST', '/api/admin/competitions', { token: Z.token, body: gc })
  const GC = r.json?.competition
  ok('admin creates a global competition → 201', r.status === 201 && GC?.id, `got ${r.status}`)
  r = await call('GET', '/api/competitions', { token: E.token })
  ok('global competition is visible to any account', r.json?.competitions?.some((c) => c.id === GC.id))
  await call('POST', `/api/competitions/${GC.id}/join`, { token: E.token })
  await call('POST', `/api/competitions/${GC.id}/join`, { token: B.token })
  await call('POST', `/api/competitions/${GC.id}/join`, { token: F.token })
  await contribute(E, [item(25)])
  await contribute(F, [item(300)])
  r = await call('GET', `/api/competitions/${GC.id}`, { token: F.token })
  ok('anonymous user is never listed in rankings', !r.json?.competition?.ranking?.some((x) => x.token === rankToken(GC.id, F.userId)))
  ok('anonymous user still sees their own total, unranked', r.json?.competition?.mine?.total === 300 && r.json?.competition?.mine?.rank === null)
  r = await call('GET', `/api/competitions/${GC.id}`, { token: E.token })
  ok('global ranking lists E with 25', r.json?.competition?.ranking?.some((x) => x.token === rankToken(GC.id, E.userId) && x.total === 25))

  r = await call('POST', `/api/admin/users/${E.userId}/hold`, { token: B.token, body: { held: true } })
  ok('non-admin cannot hold → 403', r.status === 403, `got ${r.status}`)
  r = await call('POST', `/api/admin/users/${Z.userId}/hold`, { token: Z.token, body: { held: true } })
  ok('admin cannot hold their own account → 400', r.status === 400, `got ${r.status}`)
  r = await call('POST', `/api/admin/users/${E.userId}/hold`, { token: Z.token, body: { held: true } })
  ok('admin holds E → 200', r.status === 200 && r.json?.held === true)
  r = await call('GET', `/api/competitions/${GC.id}`, { token: E.token })
  ok('held E is removed from the ranking', !r.json?.competition?.ranking?.some((x) => x.token === rankToken(GC.id, E.userId)))
  ok('held E still sees their own total (contributions kept)', r.json?.competition?.mine?.total === 25)
  const eRows = db.prepare('SELECT COALESCE(SUM(amount),0) AS s FROM transactions WHERE user_id = ?').get(E.userId).s
  ok('held E’s contributions are not deleted', Number(eRows) === 25, `sum=${eRows}`)
  r = await call('POST', `/api/admin/users/${E.userId}/hold`, { token: Z.token, body: { held: false } })
  r = await call('GET', `/api/competitions/${GC.id}`, { token: E.token })
  ok('unhold restores E to the ranking', r.json?.competition?.ranking?.some((x) => x.token === rankToken(GC.id, E.userId)))

  console.log('\n== Rankings and friend rankings')
  r = await call('GET', '/api/rankings?period=week', { token: B.token })
  const top = r.json?.top || []
  ok('global ranking is sorted by total', top.every((x, i) => i === 0 || top[i - 1].total >= x.total))
  ok('global ranking excludes anonymous users', !top.some((x) => x.token === rankToken('global', F.userId)))
  ok('global ranking includes the viewer’s total', r.json?.you?.total >= 100)
  ok('global ranking has no raw user ids', !JSON.stringify(r.json).includes(B.userId) && !JSON.stringify(r.json).includes(A.userId))
  const myRow = (r.json?.top || []).find((x) => x.token === rankToken('global', B.userId))
  ok('viewer B is listed and flagged isYou', myRow?.isYou === true)
  ok('no other row is flagged isYou', (r.json?.top || []).filter((x) => x.isYou).length === 1)
  r = await call('GET', '/api/rankings?period=year', { token: B.token })
  ok('unknown period → 400', r.status === 400, `got ${r.status}`)
  r = await call('GET', '/api/rankings/friends?period=week')
  ok('friend ranking without a session → 401', r.status === 401, `got ${r.status}`)
  r = await call('GET', '/api/rankings/friends?period=all', { token: B.token })
  const friendIds = (r.json?.top || []).map((x) => x.token)
  const T = (u) => rankToken('global', u.userId)
  ok('friend ranking includes the viewer and their friend A', friendIds.includes(T(A)) && friendIds.includes(T(B)))
  ok('friend ranking excludes a non-friend (C) who has contributions', !friendIds.includes(T(C)))
  ok('friend ranking excludes a non-friend (E) with contributions', !friendIds.includes(T(E)))

  console.log('\n== Anti-fraud (signals, holds, review)')
  r = await contribute(E, [item(1, null, Date.now() + 200_000)])
  ok('future-dated contribution is accepted (signal only)', r.status === 200 && r.json?.applied === 1, `got ${r.status}`)
  r = await call('GET', '/api/admin/flags?status=open', { token: Z.token })
  const fut = r.json?.flags?.find((f) => f.userId === E.userId && f.kind === 'future_timestamp')
  ok('future timestamp is flagged for review', Boolean(fut))
  r = await contribute(E, Array.from({ length: 8 }, () => item(450)))
  ok('burst batch is accepted (signal only)', r.status === 200 && r.json?.applied === 8, `got ${r.status}`)
  r = await call('GET', '/api/admin/flags?status=open', { token: Z.token })
  ok('burst is flagged', r.json?.flags?.some((f) => f.userId === E.userId && f.kind === 'burst_per_minute'))
  r = await contribute(E, Array.from({ length: 201 }, () => item(500)))
  ok('daily volume batch is accepted (signal only)', r.status === 200 && r.json?.applied === 201, `got ${r.status}`)
  r = await call('GET', '/api/admin/flags?status=open', { token: Z.token })
  ok('daily volume is flagged', r.json?.flags?.some((f) => f.userId === E.userId && f.kind === 'daily_volume'))
  const eHold = db.prepare('SELECT ranking_hold AS h FROM users WHERE id = ?').get(E.userId).h
  ok('three open flags place an automatic ranking hold', Number(eHold) === 1)
  const eTotal = db.prepare('SELECT COALESCE(SUM(amount),0) AS s FROM transactions WHERE user_id = ?').get(E.userId).s
  ok('auto-hold keeps every contribution (sum 25 + 1 + 3600 + 100500)', Number(eTotal) === 104126, `sum=${eTotal}`)
  r = await call('GET', '/api/admin/audit', { token: Z.token })
  ok('auto-hold is written to the audit log', r.json?.audit?.some((a) => a.action === 'antifraud.hold'))
  r = await call('GET', '/api/rankings?period=all', { token: B.token })
  ok('auto-held E is not in the global ranking', !r.json?.top?.some((x) => x.token === rankToken('global', E.userId)))

  const openNow = await call('GET', '/api/admin/flags?status=open', { token: Z.token })
  const flagToDismiss = openNow.json.flags.find((f) => f.userId === E.userId && f.kind === 'future_timestamp')
  r = await call('POST', `/api/admin/flags/${flagToDismiss.id}`, { token: B.token, body: { status: 'dismissed' } })
  ok('non-admin cannot review flags → 403', r.status === 403, `got ${r.status}`)
  r = await call('POST', `/api/admin/flags/${flagToDismiss.id}`, { token: Z.token, body: { status: 'dismissed' } })
  ok('admin dismisses a flag → 200', r.status === 200, `got ${r.status}`)
  r = await call('POST', `/api/admin/flags/${flagToDismiss.id}`, { token: Z.token, body: { status: 'dismissed' } })
  ok('reviewing a flag twice → 404', r.status === 404, `got ${r.status}`)
  r = await call('POST', '/api/admin/users/' + E.userId + '/hold', { token: Z.token, body: { held: false } })
  r = await call('GET', '/api/admin/holds', { token: Z.token })
  ok('admin clears the hold and the hold list reflects it', !r.json?.holds?.some((h) => h.userId === E.userId))
  r = await call('GET', '/api/admin/overview', { token: B.token })
  ok('admin overview is admin-only → 403', r.status === 403, `got ${r.status}`)
  r = await call('GET', '/api/admin/overview', { token: Z.token })
  ok('admin overview returns counts', r.status === 200 && typeof r.json?.openFlags === 'number')

  console.log('\n== Cancellation and leave rules')
  r = await call('POST', `/api/admin/competitions/${GC.id}/cancel`, { token: B.token })
  ok('non-admin cannot cancel → 403', r.status === 403, `got ${r.status}`)
  r = await call('POST', `/api/admin/competitions/${GC.id}/cancel`, { token: Z.token })
  ok('admin cancels the global competition → 200', r.status === 200, `got ${r.status}`)
  r = await call('POST', `/api/competitions/${GC.id}/join`, { token: C.token })
  ok('joining a cancelled competition → 409', r.status === 409, `got ${r.status}`)
  r = await call('GET', '/api/competitions', { token: E.token })
  ok('cancelled competition leaves the list', !r.json?.competitions?.some((c) => c.id === GC.id))
  r = await call('POST', `/api/competitions/${CG.id}/leave`, { token: C.token })
  ok('member can leave a running competition → 200', r.status === 200, `got ${r.status}`)

  console.log('\n== No secrets in notifications or competitions')
  for (const u of [A, B, C]) {
    const n = await call('GET', '/api/notifications', { token: u.token })
    ok(`notifications for ${u.tag} contain no invite code`, !JSON.stringify(n.json).includes(G.inviteCode))
  }
  const forbidden = db.prepare("SELECT COUNT(*) AS c FROM notifications WHERE data LIKE '%' || ? || '%'").get(G.inviteCode).c
  ok('no notification row anywhere stores the invite code', Number(forbidden) === 0)

  // Cleanup: remove this run's rows.
  const ids = users
  const ph = ids.map(() => '?').join(',')
  db.prepare(`DELETE FROM notifications WHERE user_id IN (${ph})`).run(...ids)
  db.prepare(`DELETE FROM fraud_flags WHERE user_id IN (${ph})`).run(...ids)
  db.prepare(`DELETE FROM competition_entries WHERE user_id IN (${ph})`).run(...ids)
  db.prepare(`DELETE FROM competitions WHERE created_by IN (SELECT id FROM accounts WHERE user_id IN (${ph})) OR group_id IN (SELECT id FROM groups WHERE created_by IN (${ph}))`).run(...ids, ...ids)
  console.log('  (compete test data cleaned up)')

  console.log(`\n${passed} passed, ${failed} failed`)
  if (failed) process.exit(1)
}

main().catch((err) => {
  console.error('compete test crashed:', err)
  process.exit(1)
})
