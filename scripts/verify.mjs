#!/usr/bin/env node
// Stage-5 verification: end-to-end API smoke tests against a RUNNING
// server (default http://127.0.0.1:8787), including idempotency,
// offline-replay safety, group flows, and privacy enforcement.
//
// Design notes:
//  - Uses run-scoped test identities so assertions are exact on every
//    run, and cleans up its own rows afterwards (direct DB access, no
//    destructive API) so repeated verification never bloats the DB.
//  - Never touches rows belonging to real (non-verify) users.
//
// Usage: npm run verify   (server must be running: npm start)
import { localDb, skippedDbCalls } from './lib/db-access.mjs'

const BASE = process.env.API_BASE || 'http://127.0.0.1:8787'
const RUN = Date.now().toString(36)
const USER_A = `verify-user-a-${RUN}` // 16-20 chars, matches ID_RE
const USER_B = `verify-user-b-${RUN}`
const USER_C = `verify-user-c-${RUN}` // the "stranger"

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

async function call(method, url, body) {
  const res = await fetch(BASE + url, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined
  })
  let json = null
  try {
    json = await res.json()
  } catch {
    /* non-json */
  }
  return { status: res.status, json }
}

const uuid = () => crypto.randomUUID()

/** Remove every row this verification run created. Best-effort, never throws. */
async function cleanup(created) {
  try {
    const db = (await localDb())
    const users = [USER_A, USER_B, USER_C]
    for (const u of users) {
      db.prepare('DELETE FROM transactions WHERE user_id = ?').run(u)
      db.prepare("DELETE FROM settings WHERE user_id = ?").run(u)
      db.prepare('DELETE FROM group_members WHERE user_id = ?').run(u)
      db.prepare('DELETE FROM users WHERE id = ?').run(u)
    }
    for (const gid of created) {
      db.prepare('DELETE FROM transactions WHERE group_id = ?').run(gid)
      db.prepare('DELETE FROM group_members WHERE group_id = ?').run(gid)
      db.prepare('DELETE FROM groups WHERE id = ?').run(gid)
    }
    console.log('  (verification data cleaned up)')
  } catch (err) {
    console.error(`  ! cleanup failed (non-fatal): ${err.message}`)
  }
}

async function main() {
  console.log(`\nROYAL ISTIGHFAR verification → ${BASE}\n`)
  const createdGroups = []

  try {
  // 1. Health
  const health = await call('GET', '/api/health')
  ok('health endpoint responds', health.status === 200 && health.json?.ok === true)

  // 1b. CORS: native app shells may call the API; foreign web origins may not
  const preNative = await fetch(`${BASE}/api/health`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'capacitor://localhost',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type'
    }
  })
  ok(
    'CORS preflight from Android WebView origin allowed (204 + ACAO)',
    preNative.status === 204 && preNative.headers.get('access-control-allow-origin') === 'capacitor://localhost',
    `status=${preNative.status} acao=${preNative.headers.get('access-control-allow-origin')}`
  )
  const preHttpsLocal = await fetch(`${BASE}/api/health`, {
    method: 'OPTIONS',
    headers: { Origin: 'https://localhost', 'Access-Control-Request-Method': 'GET' }
  })
  ok(
    'CORS preflight from https://localhost (Capacitor androidScheme) allowed',
    preHttpsLocal.status === 204 && preHttpsLocal.headers.get('access-control-allow-origin') === 'https://localhost'
  )
  const preEvil = await fetch(`${BASE}/api/health`, {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' }
  })
  ok(
    'CORS preflight from a foreign origin gets NO allow-origin header',
    preEvil.headers.get('access-control-allow-origin') === null,
    `acao=${preEvil.headers.get('access-control-allow-origin')}`
  )

    // 2. Bootstrap
    const boot = await call('GET', `/api/bootstrap?userId=${USER_A}`)
    ok(
      'bootstrap returns profile/prefs/stats/community/groups',
      boot.status === 200 &&
        boot.json?.profile?.id === USER_A &&
        typeof boot.json?.prefs?.step === 'number' &&
        typeof boot.json?.stats?.lifetime === 'number' &&
        typeof boot.json?.community?.goal === 'number' &&
        Array.isArray(boot.json?.groups)
    )

    // 3. Increment — first send applies, exact replay is a duplicate (idempotency)
    const txId = uuid()
    const item = { id: txId, amount: 7, source: 'counter', createdAt: Date.now() }
    const first = await call('POST', '/api/increments', { userId: USER_A, items: [item] })
    ok(
      'increment applies (applied=1)',
      first.status === 200 && first.json?.applied === 1 && first.json?.duplicates === 0,
      JSON.stringify(first.json)
    )
    const before = first.json.lifetime

    const replay = await call('POST', '/api/increments', { userId: USER_A, items: [item] })
    ok(
      'replayed increment is a no-op (duplicates=1, lifetime unchanged)',
      replay.status === 200 &&
        replay.json?.applied === 0 &&
        replay.json?.duplicates === 1 &&
        replay.json.lifetime === before,
      JSON.stringify(replay.json)
    )

    // 4. Batch with mixed new + already-sent ids (offline-flush scenario)
    const batch = await call('POST', '/api/increments', {
      userId: USER_A,
      items: [
        { id: uuid(), amount: 3, source: 'sebha', createdAt: Date.now(), dhikr: 'Astaghfirullah' },
        item, // duplicate again
        { id: uuid(), amount: 5, source: 'counter', createdAt: Date.now() }
      ]
    })
    ok(
      'mixed batch applies only new items (applied=2, duplicates=1)',
      batch.status === 200 && batch.json?.applied === 2 && batch.json?.duplicates === 1,
      JSON.stringify(batch.json)
    )

    // 5. Validation: bad amounts, bad ids rejected without partial writes
    const badAmount = await call('POST', '/api/increments', {
      userId: USER_A,
      items: [{ id: uuid(), amount: 99999, createdAt: Date.now() }]
    })
    ok('amount > 500 rejected (400)', badAmount.status === 400)
    const badId = await call('POST', '/api/increments', {
      userId: USER_A,
      items: [{ id: 'not-a-uuid', amount: 5, createdAt: Date.now() }]
    })
    ok('non-UUID id rejected (400)', badId.status === 400)
    const badUser = await call('POST', '/api/increments', {
      userId: '../etc/passwd',
      items: [{ id: uuid(), amount: 5, createdAt: Date.now() }]
    })
    ok('malicious userId rejected (400)', badUser.status === 400)

  // 6. Stats consistency: USER_A = 7 + 3 + 5 = 15 (group tx comes later)
  const stats = await call('GET', `/api/stats?userId=${USER_A}`)
  ok(
    'lifetime equals sum of applied increments (15)',
    stats.json?.lifetime === 15 && stats.json?.daily === 15,
    JSON.stringify({ daily: stats.json?.daily, lifetime: stats.json?.lifetime })
  )
  ok(
    'invariant: daily <= lifetime (no phantom daily counts)',
    stats.json?.daily <= stats.json?.lifetime
  )

    // 7. Group flow: create → invite code → other user joins → contributions
    const g = await call('POST', '/api/groups', {
      userId: USER_A,
      name: 'Verification Circle',
      goal: 5000
    })
    const code = g.json?.group?.inviteCode
    ok('group created with 6-char invite code', g.status === 201 && /^[A-Z0-9]{6}$/.test(code || ''))
    if (g.json?.group?.id) createdGroups.push(g.json.group.id)

    const join = await call('POST', '/api/groups/join', { userId: USER_B, code })
    ok('second user joins via code', join.status === 200 && join.json?.group?.id === g.json.group.id)

    const gWithTx = await call('POST', '/api/increments', {
      userId: USER_A,
      items: [
        { id: uuid(), amount: 11, source: 'counter', createdAt: Date.now(), groupId: g.json.group.id }
      ]
    })
    ok('increment attributed to group accepted', gWithTx.status === 200 && gWithTx.json?.applied === 1)

    const outsider = await call('POST', '/api/increments', {
      userId: USER_B,
      items: [
        { id: uuid(), amount: 11, source: 'counter', createdAt: Date.now(), groupId: g.json.group.id }
      ]
    })
    ok('increment to group by member accepted', outsider.status === 200)

    const stranger = await call('POST', '/api/increments', {
      userId: USER_C,
      items: [
        { id: uuid(), amount: 11, source: 'counter', createdAt: Date.now(), groupId: g.json.group.id }
      ]
    })
    ok('increment to group by NON-member rejected (403)', stranger.status === 403)

    const detail = await call('GET', `/api/groups/${g.json.group.id}?userId=${USER_B}`)
    ok(
      'group totals include member contributions (22)',
      detail.json?.group?.total === 22,
      JSON.stringify(detail.json?.group?.total)
    )
    ok(
      'member list present with labels',
      Array.isArray(detail.json?.group?.members) && detail.json.group.members.length === 2
    )

    // 8. Privacy: anonymous profile shows "Anonymous" label in group
    await call('PUT', '/api/profile', {
      userId: USER_B,
      displayName: 'Secret Person',
      nickname: 'Secret',
      privacyMode: 0
    })
    const detail2 = await call('GET', `/api/groups/${g.json.group.id}?userId=${USER_A}`)
    // Member ids are opaque tokens now, so the anonymous member is found by its label.
    const bMember = detail2.json?.group?.members?.find((m) => m.label === 'Anonymous')
    ok('privacy_mode=0 renders label "Anonymous"', bMember?.label === 'Anonymous', JSON.stringify(bMember))
    ok('group view exposes no raw account id', !JSON.stringify(detail2.json).includes(USER_B))

    // 8b. Invite codes are secrets for private groups: the PUBLIC community
    //     endpoint must never reveal them (anyone can read it).
    const publicView = await call('GET', '/api/community')
    ok(
      'public community endpoint does not expose invite codes',
      publicView.status === 200 && !JSON.stringify(publicView.json).includes(code),
    )

    // 9. Settings round-trip
    const set = await call('PUT', '/api/settings', {
      userId: USER_A,
      prefs: { step: 5, dailyGoal: 2500, sound: true, haptic: false, sebhaTarget: 100 }
    })
    ok(
      'settings persist and clamp',
      set.status === 200 && set.json?.prefs?.step === 5 && set.json?.prefs?.dailyGoal === 2500
    )
    const boot2 = await call('GET', `/api/bootstrap?userId=${USER_A}`)
    ok(
      'settings visible on next bootstrap',
      boot2.json?.prefs?.step === 5 && boot2.json?.prefs?.sound === true
    )

    // 10. Achievements derived from real history: USER_A = 15 + 11 = 26
    const ach = await call('GET', `/api/achievements?userId=${USER_A}`)
    ok(
      'achievements reflect real totals + milestones',
      ach.status === 200 &&
        ach.json?.lifetime === 26 &&
        Array.isArray(ach.json?.milestones) &&
        ach.json.milestones.find((m) => m.threshold === 100)?.achieved === false,
      JSON.stringify({ lifetime: ach.json?.lifetime })
    )

    // 11. Community aggregates real data: USER_A 26 + USER_B 11 = 37 (this run)
    const comm = await call('GET', '/api/community')
    ok(
      'community totals are real sums (>= 37)',
      comm.json?.total >= 37 && comm.json?.goal === 1_000_000_000,
      JSON.stringify(comm.json?.total)
    )
    ok(
      'invariant: community total >= this user\'s lifetime (individual ⊆ global)',
      comm.json?.total >= stats.json?.lifetime,
      JSON.stringify({ community: comm.json?.total, user: stats.json?.lifetime })
    )

    // 12. Export: USER_A has 7, 3, 5, 11 → 4 transactions
    const exp = await call('GET', `/api/export?userId=${USER_A}`)
    ok(
      'data export contains all transactions',
      exp.status === 200 && Array.isArray(exp.json?.transactions) && exp.json.transactions.length === 4,
      JSON.stringify(exp.json?.transactions?.length)
    )
  } finally {
    await cleanup(createdGroups)
  }

  console.log(`\n${passed} passed, ${failed} failed\n`)
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((err) => {
  console.error('✗ Verification could not run:', err.message)
  console.error('  Is the server running? Start it with: npm start')
  process.exit(1)
})
