#!/usr/bin/env node
// API contract test: runs the SAME scenario against two servers and compares
// every response (status, error text, and normalized body).
//
//   node contract-test.mjs --a http://127.0.0.1:8787 --b http://127.0.0.1:8788
//
// Each server must start with an EMPTY database. Random values (generated IDs,
// invite codes, timestamps) are normalized before comparison. Anything else
// that differs is a contract failure.
//
// Exit code 1 on any mismatch or unexpected status, so CI can gate on it.

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, cur, i, arr) => {
  if (cur.startsWith('--')) acc.push([cur.slice(2), arr[i + 1]])
  return acc
}, []))
const A = args.a || 'http://127.0.0.1:8787'
const B = args.b || 'http://127.0.0.1:8788'

const TS_KEYS = new Set([
  'time', 'uptimeSec', 'exportedAt', 'received_at', 'receivedAt',
  'joined_at', 'joinedAt', 'created_at', 'createdAt', 'updated_at'
])
const CODE_KEYS = new Set(['inviteCode', 'invite_code'])
// Member and request ids are viewer-scoped random tokens: they differ between the two
// servers by design, so only their presence and shape are compared, never their value.
const REF_KEYS = new Set(['userId'])
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Every run uses fresh user IDs and transaction IDs, so the same servers can be
// tested repeatedly without colliding with earlier runs (the rate limiter and
// the database both persist between runs). Both servers in one run share RUN.
const RUN = Date.now().toString(36).slice(-6) + Math.floor(Math.random() * 1e6).toString(36)
const RUN_HEX8 = Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, '0')
const RUN_HEX4 = Math.floor(Math.random() * 0xffff).toString(16).padStart(4, '0')
const txId = (n) => `${RUN_HEX8}-${RUN_HEX4}-4000-8000-${String(n).padStart(12, '0')}`
const NOW = Date.now() - 60_000

async function call(base, method, path, { body, raw, headers = {} } = {}) {
  const init = { method, headers: { ...headers } }
  if (raw !== undefined) {
    init.body = raw
    init.headers['content-type'] = 'application/json'
  } else if (body !== undefined) {
    init.body = JSON.stringify(body)
    init.headers['content-type'] = 'application/json'
  }
  const res = await fetch(base + path, init)
  const text = await res.text()
  let json
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = { _nonJson: text.slice(0, 80) }
  }
  return { status: res.status, body: json, headers: res.headers }
}

function normalize(value, ctx) {
  if (Array.isArray(value)) return value.map((v) => normalize(v, ctx))
  if (value && typeof value === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(value)) {
      if (TS_KEYS.has(k)) out[k] = '<ts>'
      else if (CODE_KEYS.has(k) && typeof v === 'string') out[k] = '<code>'
      else if (REF_KEYS.has(k) && typeof v === 'string') out[k] = '<ref>'
      else out[k] = normalize(v, ctx)
    }
    return out
  }
  if (typeof value === 'string' && UUID_RE.test(value) && !value.startsWith(RUN_HEX8 + '-')) {
    if (!ctx.uuids.has(value)) ctx.uuids.set(value, `<uuid#${ctx.uuids.size + 1}>`)
    return ctx.uuids.get(value)
  }
  return value
}

/** Scenario steps. Each returns a labelled record; `expect` documents intent. */
async function scenario(base) {
  const rec = []
  const ctx = { uuids: new Map() }
  const step = async (name, method, path, opts, expectStatus) => {
    const r = await call(base, method, path, opts)
    rec.push({ name, status: r.status, body: normalize(r.body, ctx), expectStatus, headers: r.headers })
    return r
  }
  const alice = `ct-alice-${RUN}`
  const bob = `ct-bob-${RUN}`
  const carol = `ct-carol-${RUN}` // dedicated to the rate-limit check

  // ── health & routing ──────────────────────────────────────
  await step('health', 'GET', '/api/health', {}, 200)
  await step('unknown api route', 'GET', '/api/nope', {}, 404)
  await step('unknown api route, POST', 'POST', '/api/health', {}, 404)
  await step('options without allowed origin', 'OPTIONS', '/api/health', {}, 403)
  await step('invalid JSON body', 'POST', '/api/increments?userId=' + alice, { raw: '{bad json' }, 400)
  await step('non-object JSON body', 'POST', '/api/increments?userId=' + alice, { raw: '"text"' }, 400)
  await step('body over 256 KB', 'POST', '/api/increments?userId=' + alice, {
    raw: JSON.stringify({ items: [], pad: 'x'.repeat(300 * 1024) })
  }, 413)

  // ── identity ──────────────────────────────────────────────
  await step('bootstrap: missing userId', 'GET', '/api/bootstrap', {}, 400)
  await step('bootstrap: short userId', 'GET', '/api/bootstrap?userId=x', {}, 400)
  await step('bootstrap: new user', 'GET', `/api/bootstrap?userId=${alice}`, {}, 200)

  // ── increments: validation ────────────────────────────────
  const good = (n, extra = {}) => ({
    id: txId(n), amount: 3, source: 'counter', dhikr: 'Astaghfirullah', createdAt: NOW + n, ...extra
  })
  await step('increments: no items', 'POST', '/api/increments', { body: { userId: alice } }, 400)
  await step('increments: items not array', 'POST', '/api/increments', { body: { userId: alice, items: 'x' } }, 400)
  await step('increments: bad uuid', 'POST', '/api/increments', { body: { userId: alice, items: [good(1, { id: 'nope' })] } }, 400)
  await step('increments: amount 0', 'POST', '/api/increments', { body: { userId: alice, items: [good(1, { amount: 0 })] } }, 400)
  await step('increments: amount 501', 'POST', '/api/increments', { body: { userId: alice, items: [good(1, { amount: 501 })] } }, 400)
  await step('increments: unknown source', 'POST', '/api/increments', { body: { userId: alice, items: [good(1, { source: 'cheat' })] } }, 400)
  await step('increments: createdAt too old', 'POST', '/api/increments', { body: { userId: alice, items: [good(1, { createdAt: 5 })] } }, 400)
  await step('increments: createdAt in future', 'POST', '/api/increments', { body: { userId: alice, items: [good(1, { createdAt: Date.now() + 3_600_000 })] } }, 400)
  await step('increments: non-member group', 'POST', '/api/increments', { body: { userId: alice, items: [good(1, { groupId: 'g-not-a-member-xyz' })] } }, 403)
  await step('increments: batch over 1000', 'POST', '/api/increments', {
    body: { userId: alice, items: Array.from({ length: 1001 }, (_, i) => good(900_000 + i)) }
  }, 413)

  // ── increments: happy path, idempotency, duplicates ───────
  await step('increments: 3 new', 'POST', '/api/increments', {
    body: { userId: alice, items: [good(1), good(2), good(3, { amount: 10, source: 'sebha' })] }
  }, 200)
  await step('increments: replay (idempotent)', 'POST', '/api/increments', {
    body: { userId: alice, items: [good(1), good(2)] }
  }, 200)
  await step('increments: mixed new + duplicate', 'POST', '/api/increments', {
    body: { userId: alice, items: [good(3), good(4, { amount: 7 })] }
  }, 200)
  await step('stats after increments', 'GET', `/api/stats?userId=${alice}`, {}, 200)

  // ── concurrency: overlapping parallel batches count once ──
  const parallel = await Promise.all(
    [0, 1, 2, 3].map((k) =>
      call(base, 'POST', '/api/increments', {
        body: { userId: alice, items: [1, 2, 3, 4, 5, 6].map((j) => good(100 + j + k)) }
      })
    )
  )
  const appliedSum = parallel.reduce((s, r) => s + (r.body?.applied ?? 0), 0)
  rec.push({
    name: 'concurrent overlapping batches: each id counted once',
    status: parallel.every((r) => r.status === 200) ? 200 : 'mixed',
    body: { uniqueNewApplied: appliedSum, expectedUnique: 9 },
    expectStatus: 200
  })
  await step('stats after concurrency', 'GET', `/api/stats?userId=${alice}`, {}, 200)

  // ── rate limit (3000 items / minute / user) ───────────────
  for (let batch = 0; batch < 3; batch++) {
    await step(`rate-limit fill ${batch + 1}/3`, 'POST', '/api/increments', {
      body: { userId: carol, items: Array.from({ length: 1000 }, (_, i) => good(200_000 + batch * 1000 + i, { amount: 1 })) }
    }, 200)
  }
  await step('rate limit exceeded', 'POST', '/api/increments', { body: { userId: carol, items: [good(999_999)] } }, 429)

  // ── profile & settings ────────────────────────────────────
  await step('profile update', 'PUT', '/api/profile', {
    body: { userId: alice, displayName: 'Alice\u0007 Example', nickname: 'Ali', privacyMode: 2 }
  }, 200)
  await step('profile: privacy clamped', 'PUT', '/api/profile', {
    body: { userId: alice, displayName: 'Alice', nickname: 'Ali', privacyMode: 99 }
  }, 200)
  await step('settings: valid', 'PUT', '/api/settings', {
    body: { userId: alice, prefs: { step: 5, dailyGoal: 2000, sound: true, sebhaTarget: 100, sebhaTheme: 'jade' } }
  }, 200)
  await step('settings: invalid enum ignored', 'PUT', '/api/settings', {
    body: { userId: alice, prefs: { sebhaTarget: 7, sebhaTheme: 'neon' } }
  }, 200)
  await step('settings: missing prefs', 'PUT', '/api/settings', { body: { userId: alice } }, 400)
  await step('settings: activeGroup not member', 'PUT', '/api/settings', {
    body: { userId: alice, prefs: { activeGroup: 'g-not-a-member-xyz' } }
  }, 403)

  // ── groups ────────────────────────────────────────────────
  await step('group: name too short', 'POST', '/api/groups', { body: { userId: alice, name: 'a' } }, 400)
  const created = await step('group: create', 'POST', '/api/groups', {
    body: { userId: alice, name: 'Family Circle', goal: 50_000 }
  }, 201)
  const groupId = created.body?.group?.id
  const code = created.body?.group?.inviteCode
  await step('group: join with bad code', 'POST', '/api/groups/join', { body: { userId: bob, code: 'ab' } }, 400)
  await step('group: join unknown code', 'POST', '/api/groups/join', { body: { userId: bob, code: 'ZZZZZZ' } }, 404)
  await step('group: join with valid code', 'POST', '/api/groups/join', { body: { userId: bob, code: code } }, 200)
  await step('group: join is idempotent', 'POST', '/api/groups/join', { body: { userId: bob, code: code } }, 200)
  await step('group: member increment into group', 'POST', '/api/increments', {
    body: { userId: bob, items: [good(300_001, { groupId })] }
  }, 200)
  await step('group: detail as member', 'GET', `/api/groups/${groupId}?userId=${bob}`, {}, 200)
  await step('group: detail unknown', 'GET', `/api/groups/g-does-not-exist-1?userId=${bob}`, {}, 404)
  await step('group: list for bob', 'GET', `/api/groups?userId=${bob}`, {}, 200)
  await step('group: owner cannot leave with members', 'POST', `/api/groups/${groupId}/leave`, { body: { userId: alice } }, 409)
  // No raw account id may appear in a group view, for any viewer.
  const detail = await call(base, 'GET', `/api/groups/${groupId}?userId=${bob}`)
  const detailText = JSON.stringify(detail.body)
  if (detailText.includes(alice) || detailText.includes(bob)) {
    throw new Error('LEAK: raw account id present in group detail')
  }
  if (code && detailText.includes(code)) {
    throw new Error('LEAK: owner invite code present in a member’s group detail')
  }
  rec.push({ name: 'group detail carries no raw account id', status: detail.status, body: null, expectStatus: detail.status, headers: null })
  await step('group: member leaves', 'POST', `/api/groups/${groupId}/leave`, { body: { userId: bob } }, 200)
  await step('group: leave when not member', 'POST', `/api/groups/${groupId}/leave`, { body: { userId: bob } }, 404)
  await step('group: bootstrap includes group for owner', 'GET', `/api/bootstrap?userId=${alice}`, {}, 200)

  // ── public community: must never expose invite codes ──────
  const community = await step('community (public)', 'GET', '/api/community', {}, 200)
  rec.push({
    name: 'community: no invite codes exposed',
    status: 200,
    body: { leaksInviteCode: JSON.stringify(community.body).includes(code) },
    expectStatus: 200
  })

  // ── achievements, export, owner leaves last ───────────────
  await step('achievements', 'GET', `/api/achievements?userId=${alice}`, {}, 200)
  await step('export', 'GET', `/api/export?userId=${alice}`, {}, 200)
  await step('owner leaves when last member', 'POST', `/api/groups/${groupId}/leave`, { body: { userId: alice } }, 200)
  await step('group gone after last owner leaves', 'GET', `/api/groups/${groupId}?userId=${alice}`, {}, 404)
  await step('bootstrap after cleanup', 'GET', `/api/bootstrap?userId=${alice}`, {}, 200)
  return rec
}

function diff(a, b) {
  const sa = JSON.stringify(a)
  const sb = JSON.stringify(b)
  return sa === sb
}

/** First path at which two values differ, for failure messages. */
function firstDiffPath(a, b, path = '') {
  if (JSON.stringify(a) === JSON.stringify(b)) return null
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)])
    for (const k of keys) {
      if (!(k in a)) return `${path}.${k} missing on A`
      if (!(k in b)) return `${path}.${k} missing on B`
      const d = firstDiffPath(a[k], b[k], `${path}.${k}`)
      if (d) return d
    }
  }
  return `${path}: A=${JSON.stringify(a)} B=${JSON.stringify(b)}`
}

const [ra, rb] = await Promise.all([scenario(A), scenario(B)])
let failures = 0
let passes = 0
console.log(`\nContract test  A=${A}  B=${B}\n`)
for (let i = 0; i < ra.length; i++) {
  const x = ra[i]
  const y = rb[i]
  const problems = []
  if (x.name !== y.name) problems.push(`step order differs (${x.name} / ${y.name})`)
  if (x.status !== y.status) problems.push(`status A=${x.status} B=${y.status}`)
  if (x.expectStatus !== undefined && x.status !== x.expectStatus) {
    problems.push(`expected ${x.expectStatus}, A returned ${x.status}`)
  }
  if (x.expectStatus !== undefined && y.status !== y.expectStatus) {
    problems.push(`expected ${y.expectStatus}, B returned ${y.status}`)
  }
  // Explicit expectations (not just A == B).
  if (x.body?.expectedUnique !== undefined && x.body.uniqueNewApplied !== x.body.expectedUnique) {
    problems.push(`A counted ${x.body.uniqueNewApplied} unique, expected ${x.body.expectedUnique}`)
  }
  if (y.body?.expectedUnique !== undefined && y.body.uniqueNewApplied !== y.body.expectedUnique) {
    problems.push(`B counted ${y.body.uniqueNewApplied} unique, expected ${y.body.expectedUnique}`)
  }
  if (x.body?.leaksInviteCode === true || y.body?.leaksInviteCode === true) {
    problems.push('invite code exposed on public endpoint')
  }
  if (!diff(x.body, y.body)) problems.push(`body differs at ${firstDiffPath(x.body, y.body)}`)
  if (problems.length) {
    failures++
    console.log(`  ✗ ${x.name}\n      ${problems.join('\n      ')}`)
  } else {
    passes++
    console.log(`  ✓ ${x.name}`)
  }
}
console.log(`\n${passes} passed, ${failures} failed (${ra.length} steps)`)
process.exit(failures ? 1 : 0)
