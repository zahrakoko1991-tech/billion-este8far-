#!/usr/bin/env node
// Sync recovery test: proves that contributions survive server outages and
// arrive exactly once.
//
// What it runs (no mocks of the server or the sync logic):
//  - Spawns the REAL API server on a free port against a TEMPORARY database
//    (never touches data/ or any real user data).
//  - Puts a fault-injecting HTTP proxy in front of it:
//      502 before forwarding          → server never saw the batch
//      forward, then 502               → server COMMITTED but the ack was lost
//      socket reset                    → network failure
//      hang past the client timeout    → half-open connection
//  - Drives the real client API (src/lib/api.js) and the real sync engine
//    (src/lib/syncEngine.js) with an in-memory durable-queue adapter.
//  - Afterwards reads the server database directly and checks exact counts.
//
// Usage: npm run test:sync
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { createSyncEngine, backoffDelay, DEFAULT_BACKOFF, SYNC_STATUS } from '../src/lib/syncEngine.js'
import { apiConfig, api, setAuthToken } from '../src/lib/api.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ITEMS = 1488 // the production backlog size reported by the user
const FAST_BACKOFF = { baseMs: 20, factor: 2, maxMs: 1_000, jitter: 0.2 }

let passed = 0
let failed = 0
function check(name, cond, detail = '') {
  if (cond) {
    passed++
    console.log(`  ✓ ${name}`)
  } else {
    failed++
    console.error(`  ✗ ${name} ${detail}`)
  }
}

// ── free port helper ──────────────────────────────────────────
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      srv.close(() => resolve(port))
    })
  })
}

async function waitFor(fn, timeoutMs, label) {
  const start = Date.now()
  for (;;) {
    if (await fn()) return
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${label}`)
    await new Promise((r) => setTimeout(r, 20))
  }
}

// ── chaos proxy ───────────────────────────────────────────────
// `plan` is a FIFO of behaviours applied to POST /api/increments. Anything
// else (health, bootstrap) is always forwarded. Empty plan = pass-through.
function startProxy(targetPort) {
  const plan = []
  const stats = { forwarded: 0, injected: {} }
  const count = (k) => (stats.injected[k] = (stats.injected[k] || 0) + 1)

  function forward(req, body) {
    return new Promise((resolve, reject) => {
      const up = http.request(
        { host: '127.0.0.1', port: targetPort, path: req.url, method: req.method, headers: req.headers },
        (r) => {
          const chunks = []
          r.on('data', (c) => chunks.push(c))
          r.on('end', () => resolve({ status: r.statusCode, headers: r.headers, body: Buffer.concat(chunks) }))
        }
      )
      up.on('error', reject)
      up.end(body)
    })
  }

  const proxy = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', async () => {
      const body = Buffer.concat(chunks)
      const isIncrement = req.method === 'POST' && req.url.startsWith('/api/increments')
      const behaviour = isIncrement ? plan.shift() || 'pass' : 'pass'
      const send502 = () => {
        res.writeHead(502, { 'content-type': 'text/html' })
        res.end('<html><body>502 Bad Gateway</body></html>')
      }
      try {
        if (behaviour === 'bad_gateway') {
          count('502 before forwarding')
          return send502()
        }
        if (behaviour === 'lost_ack') {
          // The server commits the batch, then the response never reaches the client.
          await forward(req, body)
          count('502 after commit (lost ack)')
          return send502()
        }
        if (behaviour === 'reset') {
          count('socket reset')
          return req.socket.destroy()
        }
        if (behaviour === 'hang') {
          count('hang past client timeout')
          await new Promise((r) => setTimeout(r, 1_000))
          return send502()
        }
        const up = await forward(req, body)
        stats.forwarded++
        res.writeHead(up.status, up.headers)
        res.end(up.body)
      } catch {
        if (!res.headersSent) send502()
      }
    })
  })
  return new Promise((resolve) => {
    proxy.listen(0, '127.0.0.1', () => resolve({ server: proxy, port: proxy.address().port, plan, stats }))
  })
}

// ── in-memory durable-queue adapter (same contract as syncQueue.js) ──
function memoryQueue() {
  const store = new Map()
  const todayKey = new Date().toISOString().slice(0, 10)
  return {
    store,
    async all() {
      return [...store.values()].map((x) => ({ ...x }))
    },
    async flushable() {
      return [...store.values()]
        .filter((x) => !x.parked)
        .sort((a, b) => a.createdAt - b.createdAt)
        .map((x) => ({ ...x }))
    },
    async remove(ids) {
      for (const id of ids) store.delete(id)
    },
    async update(id, patch) {
      const it = store.get(id)
      if (it) Object.assign(it, patch)
    },
    async sums() {
      let daily = 0
      let lifetime = 0
      let count = 0
      let parked = 0
      for (const i of store.values()) {
        lifetime += i.amount
        count++
        if (i.parked) parked++
        if (new Date(i.createdAt).toISOString().slice(0, 10) === todayKey) daily += i.amount
      }
      return { daily, lifetime, count, parked }
    }
  }
}

function makeItems(n, { poisonAt = -1 } = {}) {
  const items = []
  let expected = 0
  for (let i = 0; i < n; i++) {
    const amount = i === poisonAt ? 999 : 1 + (i % 5) // 999 is rejected by the server (400)
    if (i !== poisonAt) expected += amount
    items.push({
      id: crypto.randomUUID(),
      amount,
      source: 'counter',
      dhikr: '',
      groupId: null,
      createdAt: Date.now() - (n - i), // strictly increasing, in the past
      attempts: 0,
      parked: false
    })
  }
  return { items, expected }
}

let realFetch = null

async function main() {
  console.log('\nROYAL ISTIGHFAR sync recovery test\n')

  // Temporary database + real server.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ri-sync-test-'))
  const dbFile = path.join(tmp, 'test.db')
  const serverPort = await freePort()
  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(serverPort), DB_FILE: dbFile, DATA_DIR: tmp },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  let childLog = ''
  child.stdout.on('data', (d) => (childLog += d))
  child.stderr.on('data', (d) => (childLog += d))
  const cleanup = async () => {
    child.kill('SIGTERM')
    await new Promise((r) => child.once('exit', r).once('error', r))
    fs.rmSync(tmp, { recursive: true, force: true })
  }

  try {
    await waitFor(async () => {
      try {
        const r = await fetch(`http://127.0.0.1:${serverPort}/api/health`)
        return r.ok
      } catch {
        return false
      }
    }, 15_000, 'server health')

    const proxy = await startProxy(serverPort)
    // (realFetch is assigned below and restored in finally)
    const base = `http://127.0.0.1:${proxy.port}`
    // api.js uses same-origin relative URLs; in Node, point them at the proxy.
    realFetch = globalThis.fetch
    globalThis.fetch = (input, init) =>
      realFetch(typeof input === 'string' && input.startsWith('/') ? base + input : input, init)
    apiConfig.timeoutMs = 300 // so the "hang" fault trips the client timeout quickly

    const register = async (tag) => {
      const account = await api.register(`sync-${tag}-${Date.now()}@example.com`, 'sync-test-password-8')
      setAuthToken(account.token)
      return account
    }
    const readDb = () => new DatabaseSync(dbFile, { readOnly: true })

    // ── Scenario 1: outage storm, lost ack, reset, hang ─────────
    console.log('Scenario 1 — backlog of 1488 through a degraded server')
    {
      const userId = (await register('a')).userId
      const queue = memoryQueue()
      const { items, expected } = makeItems(ITEMS)
      for (const it of items) queue.store.set(it.id, it)

      // Fault plan: first 4 batches fail, then one lost ack, one reset, one hang.
      proxy.plan.push('bad_gateway', 'bad_gateway', 'bad_gateway', 'lost_ack', 'reset', 'hang', 'bad_gateway')

      const failures = [] // scheduled retry delays, observed from engine state
      const statuses = new Set()
      let lastAttempt = 0
      const engine = createSyncEngine({
        userId,
        queue,
        api,
        chunkSize: 200,
        backoff: FAST_BACKOFF,
        debounceMs: 5,
        onChange: (s) => {
          statuses.add(s.status)
          if (s.attempt > lastAttempt) {
            failures.push({ attempt: s.attempt, delay: s.nextRetryAt - Date.now(), error: s.lastError })
            lastAttempt = s.attempt
          }
          if (s.status === SYNC_STATUS.SYNCED) lastAttempt = 0
        }
      })

      // Durable before any network call: the whole backlog is in the queue.
      const before = await queue.sums()
      check('backlog is queued before any sync attempt', before.count === ITEMS)

      // The engine retries on its own; the test never calls flush() again.
      engine.flush({ force: true })
      await waitFor(async () => (await queue.sums()).count === 0, 60_000, 'backlog drained')
      engine.dispose()

      const after = await queue.sums()
      check('queue fully drained after recovery', after.count === 0)
      check('engine reported a failed state during the outage', statuses.has(SYNC_STATUS.FAILED))
      check('engine reported a syncing state', statuses.has(SYNC_STATUS.SYNCING))
      check('engine finished in synced state', engine.getState().status === SYNC_STATUS.SYNCED)
      check(
        'automatic retries happened (at least 6 failed attempts)',
        failures.length >= 6,
        `(got ${failures.length})`
      )
      const delays = failures.map((f) => f.delay)
      check(
        'retry delays grow (exponential backoff, never shrinking)',
        delays.every((d, i) => i === 0 || d > delays[i - 1] * 0.9),
        JSON.stringify(delays)
      )
      check(
        'failure text states the cause (502 / reset / timeout)',
        failures.some((f) => /HTTP 502/.test(f.error)) && failures.some((f) => f.error === 'Could not reach the server')
      )

      const db = readDb()
      const row = db
        .prepare('SELECT COUNT(*) AS n, COALESCE(SUM(amount),0) AS total, COUNT(DISTINCT id) AS ids FROM transactions WHERE user_id = ?')
        .get(userId)
      check(`server holds exactly ${ITEMS} contributions`, Number(row.n) === ITEMS, `(got ${row.n})`)
      check('server has no duplicate ids', Number(row.ids) === ITEMS)
      check(
        `server total equals sum of contributions (${expected})`,
        Number(row.total) === expected,
        `(got ${row.total})`
      )
      const dup = db
        .prepare("SELECT COUNT(*) AS n FROM schema_migrations WHERE version='001_init.sql'")
        .get()
      db.close()
      check('schema intact after faults', Number(dup.n) === 1)
      check('proxy injected the lost-ack fault (server committed, client resent)', proxy.stats.injected['502 after commit (lost ack)'] === 1)

      // A further flush must send nothing and change nothing.
      const sentBefore = proxy.stats.forwarded
      await createSyncEngine({ userId, queue, api, backoff: FAST_BACKOFF }).flush({ force: true })
      check('no resends once everything is confirmed', proxy.stats.forwarded === sentBefore)
    }

    // ── Scenario 2: app reload mid-outage keeps the backlog ─────
    console.log('\nScenario 2 — reload during an outage does not lose contributions')
    {
      const userId = (await register('b')).userId
      const queue = memoryQueue()
      const { items, expected } = makeItems(300)
      for (const it of items) queue.store.set(it.id, it)

      proxy.plan.push('bad_gateway', 'bad_gateway', 'bad_gateway', 'bad_gateway')
      const first = createSyncEngine({ userId, queue, api, backoff: { ...FAST_BACKOFF, baseMs: 5000 } })
      await first.flush({ force: true })
      check('outage leaves all 300 contributions queued', (await queue.sums()).count === 300)
      first.dispose() // simulates closing the tab

      // "Reopen the app": a new engine over the same durable queue.
      const second = createSyncEngine({ userId, queue, api, backoff: FAST_BACKOFF })
      await second.flush({ force: true })
      await waitFor(async () => (await queue.sums()).count === 0, 30_000, 'reload drain')
      second.dispose()

      const db = readDb()
      const row = db
        .prepare('SELECT COUNT(*) AS n, COALESCE(SUM(amount),0) AS total FROM transactions WHERE user_id = ?')
        .get(userId)
      db.close()
      check('after reload: server holds exactly 300 contributions', Number(row.n) === 300, `(got ${row.n})`)
      check(`after reload: server total = ${expected}`, Number(row.total) === expected, `(got ${row.total})`)
    }

    // ── Scenario 3: poison item is parked, never deleted ────────
    console.log('\nScenario 3 — a permanently rejected item is isolated and kept')
    {
      const userId = (await register('c')).userId
      const queue = memoryQueue()
      const { items, expected } = makeItems(50, { poisonAt: 25 })
      for (const it of items) queue.store.set(it.id, it)
      const poisonId = items[25].id

      const engine = createSyncEngine({ userId, queue, api, backoff: FAST_BACKOFF, maxAttempts: 5 })
      for (let pass = 0; pass < 5; pass++) await engine.flush({ force: true })
      const s = engine.getState()
      check('healthy items around the poison item are synced', (await queue.sums()).count === 1)
      check('poison item is parked after maxAttempts', s.parked === 1 && s.status === SYNC_STATUS.FAILED)
      check('poison item is still in the queue (never deleted)', queue.store.has(poisonId))

      // Re-arming without fixing the data: still rejected, still kept.
      await engine.retryParked()
      const s2 = engine.getState()
      check(
        'retry re-arms the item; still rejected, still kept',
        queue.store.has(poisonId) && (await queue.sums()).count === 1 && s2.parked === 0
      )
      engine.dispose()

      const db = readDb()
      const row = db
        .prepare('SELECT COUNT(*) AS n, COALESCE(SUM(amount),0) AS total FROM transactions WHERE user_id = ?')
        .get(userId)
      db.close()
      check('the 49 valid contributions reached the server exactly once', Number(row.n) === 49)
      check(`their total is ${expected}`, Number(row.total) === expected, `(got ${row.total})`)
    }

    // ── Scenario 4: dispose/resume (React StrictMode remount) ───
    console.log('\nScenario 4 — remount after dispose keeps syncing')
    {
      const userId = (await register('d')).userId
      const queue = memoryQueue()
      const { items } = makeItems(20)
      for (const it of items) queue.store.set(it.id, it)
      const engine = createSyncEngine({ userId, queue, api, backoff: FAST_BACKOFF, debounceMs: 5 })
      engine.dispose()
      engine.resume()
      await engine.flush({ force: true })
      check('engine still syncs after dispose + resume', (await queue.sums()).count === 0)
      engine.dispose()
    }

    // ── Scenario 5: backoff unit properties ─────────────────────
    console.log('\nScenario 5 — backoff schedule')
    {
      const noJitter = () => 0.5
      const seq = [1, 2, 3, 4, 5, 6, 7, 8, 9, 20].map((n) => backoffDelay(n, DEFAULT_BACKOFF, noJitter))
      check(
        'delays double from 2 s and cap at 5 min',
        seq[0] === 2000 && seq[1] === 4000 && seq[2] === 8000 && seq[seq.length - 1] === 300_000,
        JSON.stringify(seq)
      )
      const lowest = backoffDelay(3, DEFAULT_BACKOFF, () => 0)
      const highest = backoffDelay(3, DEFAULT_BACKOFF, () => 0.999999)
      check('jitter stays within ±20 %', lowest >= 6400 && highest <= 9600, `(${lowest}..${highest})`)
    }
  } finally {
    if (realFetch) globalThis.fetch = realFetch
    await cleanup()
  }

  console.log(`\n${passed} passed, ${failed} failed\n`)
  if (failed) {
    console.error('--- server log tail ---\n' + childLog.split('\n').slice(-20).join('\n'))
  }
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((err) => {
  console.error('✗ sync recovery test could not run:', err)
  process.exit(1)
})
