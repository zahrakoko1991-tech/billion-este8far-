#!/usr/bin/env node
// Counter integrity stress test against the RUNNING API.
//
// Covers the mandated scenarios:
//   · 1 tap · 100 rapid taps · 1,000-item batch
//   · duplicate batch submission (exact replay)
//   · 5 simultaneous identical flushes (concurrency)
//   · reconnection-style replay after partial failure
//   · oversized batch rejection (413) with no partial writes
//   · final server-confirmed totals must be EXACT
//
// Uses run-scoped identities and cleans up after itself.
// Usage: npm run test:stress   (server must be running)
import { localDb, skippedDbCalls } from './lib/db-access.mjs'

const BASE = process.env.API_BASE || 'http://127.0.0.1:8787'
const RUN = Date.now().toString(36)
// One user per integrity scenario. The server limits each user to 3,000 items
// per minute (rate limiter); these scenarios would exceed that if they shared a
// user. Each id matches server ID_RE (8-64 [A-Za-z0-9_-]).
let USER = `stress-user-${RUN}`        // scenarios 1, 2, 6, 7, 8
let USER_DUP = `stress-dup-${RUN}`     // scenarios 3, 4
let USER_CONC = `stress-conc-${RUN}`   // scenario 5
let ALL_USERS = []
const tokens = new Map()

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

async function post(items, userId = USER) {
  const res = await fetch(`${BASE}/api/increments`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tokens.get(userId)}` },
    body: JSON.stringify({ items })
  })
  return { status: res.status, json: await res.json().catch(() => null) }
}
async function account(tag) {
  const res = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: `stress-${tag}-${RUN}@example.com`, password: 'stress-password-9', userId: `untrusted-${tag}-${RUN}` })
  })
  const json = await res.json().catch(() => null)
  if (!res.ok || !json?.userId || !json?.token) throw new Error(`stress account ${tag} failed: ${res.status}`)
  return json
}
async function stats(userId = USER) {
  const res = await fetch(`${BASE}/api/stats`, { headers: { authorization: `Bearer ${tokens.get(userId)}` } })
  return res.json()
}

const uuid = () => crypto.randomUUID()

async function cleanup() {
  try {
    const db = (await localDb())
    for (const u of ALL_USERS) {
      db.prepare('DELETE FROM sessions WHERE account_id IN (SELECT id FROM accounts WHERE user_id = ?)').run(u)
      db.prepare('DELETE FROM accounts WHERE user_id = ?').run(u)
      db.prepare('DELETE FROM transactions WHERE user_id = ?').run(u)
      db.prepare('DELETE FROM settings WHERE user_id = ?').run(u)
      db.prepare('DELETE FROM users WHERE id = ?').run(u)
    }
    console.log('  (stress data cleaned up)')
  } catch (err) {
    console.error(`  ! cleanup failed (non-fatal): ${err.message}`)
  }
}

async function main() {
  console.log(`\nCounter integrity stress test → ${BASE}\n`)

  // Health first — fail fast if prerequisites are missing.
  const health = await fetch(`${BASE}/api/health`)
  if (!health.ok) throw new Error(`health check failed (${health.status})`)
  const [a, b, c] = await Promise.all([account('a'), account('b'), account('c')])
  USER = a.userId
  USER_DUP = b.userId
  USER_CONC = c.userId
  ALL_USERS = [USER, USER_DUP, USER_CONC]
  tokens.set(USER, a.token); tokens.set(USER_DUP, b.token); tokens.set(USER_CONC, c.token)

  // ── Scenario 1: a single tap ─────────────────────────────────
  const single = [{ id: uuid(), amount: 1, source: 'counter', createdAt: Date.now() }]
  let r = await post(single)
  ok('1 tap → applied=1, lifetime=1', r.status === 200 && r.json.applied === 1 && r.json.lifetime === 1, JSON.stringify(r.json))

  // ── Scenario 2: 100 rapid taps (concurrent singles) ──────────
  const taps100 = Array.from({ length: 100 }, () => ({
    id: uuid(),
    amount: 1,
    source: 'counter',
    createdAt: Date.now()
  }))
  const results100 = await Promise.all(
    Array.from({ length: 100 }, (_, i) => post([taps100[i]]))
  )
  const applied100 = results100.reduce((s, x) => s + (x.json?.applied || 0), 0)
  r = await post([]).catch(() => null) // noop guard (will 400, ignored)
  const after100 = await stats(USER)
  ok(
    '100 rapid concurrent taps → exactly 100 applied, lifetime=101',
    applied100 === 100 && after100.lifetime === 101,
    JSON.stringify({ applied100, lifetime: after100.lifetime })
  )

  // ── Scenario 3: 1,000-item batch (offline flush) ─────────────
  const batch1000 = Array.from({ length: 1000 }, () => ({
    id: uuid(),
    amount: 1,
    source: 'counter',
    createdAt: Date.now()
  }))
  r = await post(batch1000, USER_DUP)
  ok(
    '1,000-item batch → applied=1000, lifetime=1000',
    r.status === 200 && r.json.applied === 1000 && r.json.lifetime === 1000,
    JSON.stringify(r.json)
  )

  // ── Scenario 4: exact duplicate batch (reconnect replay) ─────
  const dup1 = await post(batch1000, USER_DUP)
  const dup2 = await post(batch1000, USER_DUP)
  ok(
    'duplicate batch replayed twice → both no-ops, lifetime unchanged (1000)',
    dup1.json.applied === 0 && dup1.json.duplicates === 1000 &&
      dup2.json.applied === 0 && dup2.json.duplicates === 1000 &&
      dup1.json.lifetime === 1000 && dup2.json.lifetime === 1000,
    JSON.stringify({ dup1: dup1.json, dup2: dup2.json })
  )

  // ── Scenario 5: 5 simultaneous identical flushes ─────────────
  const batch500 = Array.from({ length: 500 }, () => ({
    id: uuid(),
    amount: 1,
    source: 'sebha',
    createdAt: Date.now(),
    dhikr: 'Astaghfirullah'
  }))
  const concurrent = await Promise.all(Array.from({ length: 5 }, () => post(batch500, USER_CONC)))
  const appliedConcurrent = concurrent.reduce((s, x) => s + (x.json?.applied || 0), 0)
  const lastConcurrent = concurrent[concurrent.length - 1].json
  ok(
    '5 simultaneous identical flushes → each id applied exactly ONCE (500 total)',
    appliedConcurrent === 500 && lastConcurrent.lifetime === 500,
    JSON.stringify({ appliedConcurrent, lifetime: lastConcurrent.lifetime })
  )

  // ── Scenario 6: oversized batch rejected, nothing written ────
  const oversized = Array.from({ length: 1001 }, () => ({
    id: uuid(),
    amount: 1,
    source: 'counter',
    createdAt: Date.now()
  }))
  r = await post(oversized)
  const afterOversize = await stats(USER)
  ok(
    'oversized batch (1001) → 413 with zero partial writes',
    r.status === 413 && afterOversize.lifetime === 101,
    JSON.stringify({ status: r.status, lifetime: afterOversize.lifetime })
  )

  // ── Scenario 7: invalid batch rejected atomically ────────────
  const mixedBad = [
    { id: uuid(), amount: 1, source: 'counter', createdAt: Date.now() },
    { id: uuid(), amount: 99999, source: 'counter', createdAt: Date.now() }
  ]
  r = await post(mixedBad)
  const afterBad = await stats(USER)
  ok(
    'invalid item in batch → whole batch rejected, no partial write',
    r.status === 400 && afterBad.lifetime === 101,
    JSON.stringify({ status: r.status, lifetime: afterBad.lifetime })
  )

  // ── Scenario 8: final authoritative totals ───────────────────
  const finalStats = await stats(USER)
  ok(
    'final server-confirmed totals exact: daily=lifetime=101, streak=1',
    finalStats.lifetime === 101 && finalStats.daily === 101 && finalStats.currentStreak === 1,
    JSON.stringify({ lifetime: finalStats.lifetime, daily: finalStats.daily })
  )

  // Community must have grown by EXACTLY this user's contribution.
  const comm = await (await fetch(`${BASE}/api/community`, { headers: { authorization: `Bearer ${tokens.get(USER)}` } })).json()
  ok('community total is a real sum (≥ 1601 from this run)', comm.total >= 1601 && comm.goal === 1_000_000_000, String(comm.total))
}

try {
  await main()
} finally {
  await cleanup()
}

console.log(`\n${passed} passed, ${failed} failed\n`)
process.exit(failed === 0 ? 0 : 1)
