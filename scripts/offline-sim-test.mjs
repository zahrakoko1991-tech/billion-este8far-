#!/usr/bin/env node
// Offline → reconnect → sync simulation against the RUNNING API, using the
// REAL offline queue module (src/lib/syncQueue.js, localStorage path — the
// same logic as the IndexedDB path) and the REAL server.
//
// Scenarios (mandated):
//   1. Count 50 taps while "offline" → server untouched, queue durable
//   2. Reconnect → flush → server + community increase by EXACTLY 50
//   3. Lost-response retry (same UUIDs replayed) → zero double counting
//   4. Queue state survives "reload" (storage-backed, not memory)
//   5. Identity loss (uninstall/reinstall analog): new UUID starts fresh,
//      old identity's data remains intact and exportable on the server
//
// Usage: npm run test:offline (server must be running)
const BASE = process.env.API_BASE || 'http://127.0.0.1:8787'

// ── localStorage mock BEFORE importing the queue module ────────
const store = new Map()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear()
  }
})
Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: undefined })

const q = await import('../src/lib/syncQueue.js')
const { getDb } = await import('../server/db.js')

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

const RUN = Date.now().toString(36)
let USER_A = `offline-user-a-${RUN}`
let USER_B = `offline-user-b-${RUN}` // separate server-issued account identity
const tokens = new Map()
const emails = []
const uuid = () => crypto.randomUUID()

async function get(url) {
  const requested = new URL(url, BASE).searchParams.get('userId')
  const token = tokens.get(requested) || tokens.get(USER_A)
  const res = await fetch(BASE + url, { headers: { authorization: `Bearer ${token}` } })
  return res.json()
}
async function register(tag, claimed) {
  const email = `offline-${tag}-${RUN}@example.com`
  const res = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'offline-password-8', userId: claimed })
  })
  const data = await res.json()
  if (!res.ok) throw new Error(`registration failed: ${res.status}`)
  emails.push(email)
  return data
}
async function postIncrement(userId, items) {
  const res = await fetch(`${BASE}/api/increments`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tokens.get(userId)}` },
    body: JSON.stringify({ items })
  })
  return { status: res.status, json: await res.json() }
}

function cleanup() {
  try {
    const db = getDb()
    for (const email of emails) {
      const account = db.prepare('SELECT id FROM accounts WHERE email = ?').get(email)
      if (account) {
        db.prepare('DELETE FROM sessions WHERE account_id = ?').run(account.id)
        db.prepare('DELETE FROM accounts WHERE id = ?').run(account.id)
      }
    }
    for (const u of [USER_A, USER_B]) {
      db.prepare('DELETE FROM transactions WHERE user_id = ?').run(u)
      db.prepare('DELETE FROM settings WHERE user_id = ?').run(u)
      db.prepare('DELETE FROM users WHERE id = ?').run(u)
    }
    console.log('  (offline-sim data cleaned up)')
  } catch (err) {
    console.error(`  ! cleanup failed (non-fatal): ${err.message}`)
  }
}

async function main() {
  console.log(`\nOffline → reconnect → sync simulation → ${BASE}\n`)

  const health = await fetch(`${BASE}/api/health`)
  if (!health.ok) throw new Error(`health check failed (${health.status})`)
  const accountA = await register('a', USER_A)
  const accountB = await register('b', USER_B)
  USER_A = accountA.userId
  USER_B = accountB.userId
  tokens.set(USER_A, accountA.token)
  tokens.set(USER_B, accountB.token)

  const commBefore = await get('/api/community')
  const statsBefore = await get(`/api/stats?userId=${USER_A}`)

  // ── Scenario 1: OFFLINE counting ─────────────────────────────
  const offlineItems = Array.from({ length: 50 }, (_, i) => ({
    id: uuid(),
    amount: i % 5 === 0 ? 5 : 1, // mix of steps, total = 50*1 + 10 extra fours… compute below
    source: 'counter',
    dhikr: '',
    groupId: null,
    createdAt: Date.now() - (50 - i) * 1000,
    attempts: 0,
    parked: false
  }))
  const offlineTotal = offlineItems.reduce((s, i) => s + i.amount, 0)
  for (const item of offlineItems) await q.qEnqueue(item)

  const queued = await q.qSums()
  const statsStill = await get(`/api/stats?userId=${USER_A}`)
  ok(
    'OFFLINE: 50 taps queued durably, server untouched',
    queued.count === 50 && queued.lifetime === offlineTotal &&
      statsStill.lifetime === statsBefore.lifetime,
    JSON.stringify({ queued, server: statsStill.lifetime })
  )

  // "Reload" — queue must be readable from storage alone
  const afterReload = await q.qAll()
  ok('OFFLINE: queue survives reload (storage-backed, not memory)', afterReload.length === 50)

  // ── Scenario 2: RECONNECT → flush ────────────────────────────
  const flushable = await q.qFlushable()
  const payload = flushable.map(({ id, amount, source, dhikr, groupId, createdAt }) => ({
    id, amount, source, dhikr: dhikr || '', groupId: groupId || null, createdAt
  }))
  const flushRes = await postIncrement(USER_A, payload)
  ok(
    'RECONNECT: flush applied exactly (applied=50)',
    flushRes.status === 200 && flushRes.json.applied === 50 && flushRes.json.duplicates === 0,
    JSON.stringify(flushRes.json)
  )

  // remove locally (what the app does after a confirmed flush)
  await q.qRemove(payload.map((p) => p.id))
  const statsAfter = await get(`/api/stats?userId=${USER_A}`)
  const commAfter = await get('/api/community')
  ok(
    'RECONNECT: server lifetime +offlineTotal, community delta EXACT',
    statsAfter.lifetime === statsBefore.lifetime + offlineTotal &&
      commAfter.total === commBefore.total + offlineTotal,
    JSON.stringify({
      user: `${statsBefore.lifetime} → ${statsAfter.lifetime} (expected +${offlineTotal})`,
      community: `${commBefore.total} → ${commAfter.total} (expected +${offlineTotal})`
    })
  )
  const queueEmpty = await q.qSums()
  ok('RECONNECT: queue drained after confirmed flush', queueEmpty.count === 0)

  // ── Scenario 3: lost response → identical replay ─────────────
  const replay = await postIncrement(USER_A, payload)
  const statsReplay = await get(`/api/stats?userId=${USER_A}`)
  const commReplay = await get('/api/community')
  ok(
    'RETRY after lost response: all 50 are duplicates, totals unchanged',
    replay.json.applied === 0 && replay.json.duplicates === 50 &&
      statsReplay.lifetime === statsAfter.lifetime &&
      commReplay.total === commAfter.total,
    JSON.stringify(replay.json)
  )

  // ── Scenario 4: uninstall/reinstall analog ───────────────────
  // Device wipe = local identity + queue gone; server data must remain.
  store.clear() // ← what an app uninstall does to localStorage/IndexedDB
  const freshBoot = await q.qAll()
  ok('REINSTALL: local queue wiped with the device', freshBoot.length === 0)

  const aStill = await get(`/api/stats?userId=${USER_A}`)
  ok(
    'REINSTALL: previous identity\'s server data fully intact',
    aStill.lifetime === statsAfter.lifetime,
    JSON.stringify(aStill.lifetime)
  )
  const exportRes = await fetch(`${BASE}/api/export`, { headers: { authorization: `Bearer ${tokens.get(USER_A)}` } })
  const exportJson = await exportRes.json()
  ok(
    'REINSTALL: old data recoverable via export (documented recovery path)',
    exportRes.ok && exportJson.transactions.length === payload.length,
    `exported ${exportJson.transactions?.length}`
  )

  const bStats = await get(`/api/stats?userId=${USER_B}`)
  ok(
    'REINSTALL: NEW identity starts at zero (no fabricated carry-over)',
    bStats.lifetime === 0,
    JSON.stringify(bStats.lifetime)
  )
}

try {
  await main()
} finally {
  cleanup()
}

console.log(`\n${passed} passed, ${failed} failed\n`)
process.exit(failed === 0 ? 0 : 1)
