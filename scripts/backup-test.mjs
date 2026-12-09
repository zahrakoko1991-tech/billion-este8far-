#!/usr/bin/env node
// Backup & restore tests. Run: npm run test:backup
//
// Uses the REAL queue code (src/lib/syncQueue.js, src/lib/backup.js,
// src/lib/backupAdapter.js) against fake-indexeddb (a spec-compliant IndexedDB
// in Node) and an in-memory localStorage. Nothing touches data/ or any user data.
//
// Covers: export, verification, duplicate prevention, identity checks,
// refusal of tampered files, interrupted restore at every batch boundary,
// and a static guard that the restore path never deletes or clears.
import 'fake-indexeddb/auto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as queue from '../src/lib/syncQueue.js'
import {
  exportLocalBackup,
  verifyBackup,
  parseBackupText,
  planRestore,
  restoreBackup,
  buildBackup,
  MAX_BACKUP_BYTES,
  USER_ID_KEY
} from '../src/lib/backup.js'
import { createBackupAdapter } from '../src/lib/backupAdapter.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// A crash in any scenario is a test failure, reported plainly (not a silent exit).
process.on('uncaughtException', (e) => {
  console.error(`\n✗ test crashed: ${e.message}`)
  process.exit(1)
})
process.on('unhandledRejection', (e) => {
  console.error(`\n✗ test crashed: ${e?.message ?? e}`)
  process.exit(1)
})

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

// ── environment ───────────────────────────────────────────────

class MemoryStorage {
  #m = new Map()
  getItem(k) {
    return this.#m.has(k) ? this.#m.get(k) : null
  }
  setItem(k, v) {
    this.#m.set(k, String(v))
  }
  removeItem(k) {
    this.#m.delete(k)
  }
  clear() {
    this.#m.clear()
  }
  key(i) {
    return [...this.#m.keys()][i] ?? null
  }
  get length() {
    return this.#m.size
  }
}

const storage = new MemoryStorage()
globalThis.localStorage = storage

/** Recreate the exact IndexedDB store the app uses, empty. */
async function resetIDB() {
  await new Promise((resolve, reject) => {
    const req = indexedDB.open('royal-istighfar', 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('sync-queue')) {
        const s = db.createObjectStore('sync-queue', { keyPath: 'id' })
        s.createIndex('createdAt', 'createdAt')
      }
    }
    req.onsuccess = () => {
      const db = req.result
      const tx = db.transaction('sync-queue', 'readwrite')
      tx.objectStore('sync-queue').clear()
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
      tx.onerror = () => reject(tx.error)
    }
    req.onerror = () => reject(req.error)
  })
}

/** Insert raw rows straight into IndexedDB (the "device" state for a test). */
async function seedIDB(rows) {
  await new Promise((resolve, reject) => {
    const req = indexedDB.open('royal-istighfar', 1)
    req.onsuccess = () => {
      const db = req.result
      const tx = db.transaction('sync-queue', 'readwrite')
      for (const r of rows) tx.objectStore('sync-queue').put(r)
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
      tx.onerror = () => reject(tx.error)
    }
    req.onerror = () => reject(req.error)
  })
}

async function idbRows() {
  return queue.qSnapshotAll()
}

const BASE = Date.UTC(2026, 11, 1)
function rec(i, amount = 33) {
  return {
    id: `rec-${String(i).padStart(8, '0')}`,
    amount,
    source: 'counter',
    dhikr: '',
    groupId: null,
    createdAt: BASE + i * 1000,
    attempts: 0,
    parked: false
  }
}
const sortById = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
const sumAmount = (rows) => rows.reduce((a, r) => a + r.amount, 0)
const strip = (r) => ({ id: r.id, amount: r.amount, source: r.source, dhikr: r.dhikr, groupId: r.groupId, createdAt: r.createdAt })

/** Export the given rows as a file, from a clean "source device". */
async function makeBackupFile(rows, { deviceId = 'ri-sourcedevice01' } = {}) {
  await resetIDB()
  storage.clear()
  storage.setItem(USER_ID_KEY, deviceId)
  await seedIDB(rows)
  const adapter = createBackupAdapter({ storage })
  const out = await exportLocalBackup(adapter, { appVersion: 'test' })
  if (!out.success) throw new Error('fixture export failed: ' + out.error)
  return out
}

// ── A. export ─────────────────────────────────────────────────
console.log('\nA. Export')

{
  await resetIDB()
  storage.clear()
  storage.setItem(USER_ID_KEY, 'ri-devicetest0001')
  const rows = Array.from({ length: 1488 }, (_, i) => rec(i, (i % 7) + 1))
  await seedIDB(rows)
  // Fallback localStorage queue (records written while IDB was unavailable).
  storage.setItem('ri_sync_queue', JSON.stringify([rec(5000, 9), rec(5001, 4)]))
  const adapter = createBackupAdapter({ storage })
  const before = (await idbRows()).map(strip).sort(sortById)
  const out = await exportLocalBackup(adapter, { appVersion: 'test' })

  check('export succeeds and is verified', out.success === true, out.error ?? '')
  check('export includes every IndexedDB record plus localStorage fallback records', out.counts.records === 1490, `got ${out.counts.records}`)
  check('export total amount equals the sum of the records', out.counts.totalAmount === sumAmount(out.doc.records))
  check('export records are sorted by createdAt then id', out.doc.records.every((r, i, a) => i === 0 || a[i - 1].createdAt <= r.createdAt))
  check('export keeps record IDs and timestamps', out.doc.records[0].id.startsWith('rec-') && typeof out.doc.records[0].createdAt === 'number')
  check('export metadata carries format, version, time, device and checksum',
    out.doc.format === 'royal-istighfar.local-backup' && out.doc.formatVersion === 1 &&
    !Number.isNaN(Date.parse(out.doc.exportedAt)) && out.doc.device.id === 'ri-devicetest0001' &&
    out.doc.checksum.algorithm === 'sha256' && /^[0-9a-f]{64}$/.test(out.doc.checksum.value))
  check('export stores the device identity from localStorage', out.doc.localStorage[USER_ID_KEY] === 'ri-devicetest0001')
  check('export does not modify local data', JSON.stringify((await idbRows()).map(strip).sort(sortById)) === JSON.stringify(before))
  check('export writes no fallback-queue changes', JSON.parse(storage.getItem('ri_sync_queue')).length === 2)
  check('export filename is timestamped JSON', /^royal-istighfar-backup-.*\.json$/.test(out.filename))
}

{
  await resetIDB()
  await seedIDB([rec(1), { ...rec(2), amount: 0 }])
  let threw = false
  try {
    await exportLocalBackup(createBackupAdapter({ storage }), { appVersion: 'test' })
  } catch (e) {
    threw = /malformed/.test(e.message)
  }
  check('export refuses to produce a file when a record is malformed', threw)
}

{
  await resetIDB()
  await seedIDB([rec(1), rec(2)])
  const out = await exportLocalBackup(createBackupAdapter({ storage }), { appVersion: 'test' })
  // Re-verify the exported JSON exactly as a user would after saving it.
  const parsed = parseBackupText(out.json)
  const v = await verifyBackup(parsed.doc)
  check('exported file round-trips through JSON and verifies', parsed.error === null && v.ok, v.errors.join('; '))
}

// ── B. verification ───────────────────────────────────────────
console.log('\nB. Verification')

const good = await makeBackupFile(Array.from({ length: 50 }, (_, i) => rec(i, (i % 5) + 1)))
{
  const v = await verifyBackup(good.doc)
  check('untouched backup verifies', v.ok && v.summary.checksumOk, v.errors.join('; '))
  check('verification reports records, total and unique ids', v.summary.records === 50 && v.summary.uniqueIds === 50 && v.summary.totalAmount === sumAmount(good.doc.records))
}
{
  const d = structuredClone(good.doc)
  d.records[10].amount += 1
  const v = await verifyBackup(d)
  check('a changed amount is detected (checksum and total)', !v.ok && !v.summary.checksumOk && v.errors.some((e) => /Total amount/.test(e)))
}
{
  const d = structuredClone(good.doc)
  d.records.splice(3, 1)
  const v = await verifyBackup(d)
  check('a removed record is detected (count mismatch)', !v.ok && v.errors.some((e) => /Record count/.test(e)))
}
{
  const d = structuredClone(good.doc)
  d.records.push({ ...d.records[0] })
  d.counts.records += 1
  d.counts.totalAmount += d.records[0].amount
  const v = await verifyBackup(d)
  check('a duplicate id inside the file is detected', !v.ok && v.errors.some((e) => /duplicate/.test(e)))
}
{
  const d = structuredClone(good.doc)
  d.records[0].extra = 'injected'
  const v = await verifyBackup(d)
  check('a record with unexpected fields is rejected', !v.ok && v.errors.some((e) => /malformed|unexpected/.test(e)))
}
{
  const d = structuredClone(good.doc)
  d.records[0].amount = 100000
  d.counts.totalAmount = sumAmount(d.records)
  const v = await verifyBackup(d)
  check('an out-of-range amount is rejected', !v.ok)
}
{
  const d = structuredClone(good.doc)
  d.format = 'something-else'
  check('a file from another app is rejected', !(await verifyBackup(d)).ok)
}
{
  const d = structuredClone(good.doc)
  d.formatVersion = 99
  check('an unsupported backup version is rejected', !(await verifyBackup(d)).ok)
}
{
  check('invalid JSON is rejected with a clear message', parseBackupText('{not json').error === 'File is not valid JSON')
  check('oversized input is rejected before parsing', parseBackupText('x'.repeat(MAX_BACKUP_BYTES + 1)).error === 'File is too large to be a backup')
  check('empty or non-object input is rejected', !(await verifyBackup(null)).ok && !(await verifyBackup([])).ok)
}

// ── C. restore: planning, duplicate prevention, identity ──────
console.log('\nC. Restore')

{
  // Empty device: everything is added, nothing is removed.
  await resetIDB()
  storage.clear()
  storage.setItem(USER_ID_KEY, 'ri-sourcedevice01')
  const adapter = createBackupAdapter({ storage })
  const r = await restoreBackup(adapter, good.doc)
  const rows = await idbRows()
  check('restore into an empty device adds every record', r.added === 50 && rows.length === 50, `added=${r.added} rows=${rows.length}`)
  check('restore amount matches the backup total', sumAmount(rows) === good.doc.counts.totalAmount)
  check('restore verifies every record is present afterwards', r.verified.present === 50 && r.verified.missing === 0)
  check('restored records are sendable (not parked, zero attempts)', rows.every((x) => x.parked === false) && (await queue.qFlushable()).length === 50)
}
{
  // Duplicate prevention: restoring the same file twice adds nothing the second time.
  await resetIDB()
  storage.clear()
  storage.setItem(USER_ID_KEY, 'ri-sourcedevice01')
  const adapter = createBackupAdapter({ storage })
  await restoreBackup(adapter, good.doc)
  const second = await restoreBackup(adapter, good.doc)
  const rows = await idbRows()
  check('second restore of the same backup adds zero records', second.added === 0 && second.existing === 50)
  check('no duplicate records after two restores', rows.length === 50 && new Set(rows.map((r) => r.id)).size === 50)
  check('total amount is not double-counted after two restores', sumAmount(rows) === good.doc.counts.totalAmount)
}
{
  // Overlap: some records already here (same content), one conflicting, some local-only.
  await resetIDB()
  storage.clear()
  storage.setItem(USER_ID_KEY, 'ri-sourcedevice01')
  const same = good.doc.records.slice(0, 10).map((r) => ({ ...r, attempts: 2, parked: false }))
  const conflicting = { ...good.doc.records[10], amount: 77, attempts: 0, parked: false }
  const localOnly = [rec(900, 5), rec(901, 6)]
  await seedIDB([...same, conflicting, ...localOnly])
  const adapter = createBackupAdapter({ storage })
  const plan = planRestore({ backup: good.doc, localRecords: await idbRows(), localUserId: 'ri-sourcedevice01' })
  check('plan: 10 already present, 1 conflict, 39 to add', plan.alreadyPresent.length === 10 && plan.conflicts.length === 1 && plan.toAdd.length === 39,
    `present=${plan.alreadyPresent.length} conflicts=${plan.conflicts.length} add=${plan.toAdd.length}`)
  const r = await restoreBackup(adapter, good.doc)
  const rows = await idbRows()
  const byId = new Map(rows.map((x) => [x.id, x]))
  check('overlap: exactly 39 added, 11 skipped', r.added === 39 && r.existing === 11, `added=${r.added} existing=${r.existing}`)
  check('overlap: the conflicting local copy is kept, not overwritten', byId.get(good.doc.records[10].id).amount === 77)
  check('overlap: local-only records are never removed', byId.has('rec-00000900') && byId.has('rec-00000901') && r.lostFromBefore === 0)
  check('overlap: no duplicate ids', new Set(rows.map((x) => x.id)).size === rows.length)
  check('overlap: restore reports the conflict in verification', r.verified.conflicts === 1)
}
{
  // Identity: a backup from another device is refused, and nothing is written.
  await resetIDB()
  storage.clear()
  storage.setItem(USER_ID_KEY, 'ri-otherdevice999')
  await seedIDB([rec(1)])
  const adapter = createBackupAdapter({ storage })
  const plan = planRestore({ backup: good.doc, localRecords: await idbRows(), localUserId: 'ri-otherdevice999' })
  check('identity mismatch: plan says restore is not allowed', plan.identity === 'mismatch' && plan.canRestore === false)
  let threw = false
  try {
    await restoreBackup(adapter, good.doc)
  } catch (e) {
    threw = /different device identity/.test(e.message)
  }
  check('identity mismatch: restore refuses', threw)
  check('identity mismatch: nothing written', (await idbRows()).length === 1 && storage.getItem(USER_ID_KEY) === 'ri-otherdevice999')
}
{
  // Identity adoption: only when this device has NO identity yet; never overwrites one.
  await resetIDB()
  storage.clear()
  const adapter = createBackupAdapter({ storage })
  const r = await restoreBackup(adapter, good.doc)
  check('no local identity: adopts the backup identity', r.adopted === true && storage.getItem(USER_ID_KEY) === 'ri-sourcedevice01')
  storage.setItem(USER_ID_KEY, 'ri-keepmekeepme1')
  const plan = planRestore({ backup: good.doc, localRecords: [], localUserId: 'ri-keepmekeepme1' })
  check('an existing local identity is never replaced', plan.identity === 'mismatch')
}
{
  // A tampered file is refused by the restore itself, not only by the UI.
  await resetIDB()
  storage.clear()
  storage.setItem(USER_ID_KEY, 'ri-sourcedevice01')
  const d = structuredClone(good.doc)
  d.records[0].amount = 500
  let threw = false
  try {
    await restoreBackup(createBackupAdapter({ storage }), d)
  } catch (e) {
    threw = /failed verification/.test(e.message)
  }
  check('restore refuses a tampered backup even if called directly', threw && (await idbRows()).length === 0)
}

// ── D. interrupted recovery ───────────────────────────────────
console.log('\nD. Interrupted recovery')

{
  // 250 records in batches of 100. Fail on the 3rd batch: 200 committed, 50 never written.
  const big = await makeBackupFile(Array.from({ length: 250 }, (_, i) => rec(i + 2000, (i % 9) + 1)))
  await resetIDB()
  storage.clear()
  storage.setItem(USER_ID_KEY, 'ri-sourcedevice01')
  let calls = 0
  const flaky = createBackupAdapter({ storage })
  const failing = {
    ...flaky,
    putIfAbsent: async (records) => {
      calls += 1
      if (calls === 3) throw new Error('simulated disk failure')
      return flaky.putIfAbsent(records)
    }
  }
  let partial = null
  try {
    await restoreBackup(failing, big.doc, { batchSize: 100 })
  } catch (e) {
    partial = e.partial
  }
  check('interrupted restore reports how far it got', partial && partial.added === 200 && partial.batchesDone === 2, JSON.stringify(partial))
  check('interrupted restore left exactly the committed batches (no partial batch)', (await idbRows()).length === 200)

  const resumed = await restoreBackup(createBackupAdapter({ storage }), big.doc, { batchSize: 100 })
  const rows = await idbRows()
  check('re-running after interruption adds only the missing 50', resumed.added === 50 && resumed.existing === 200)
  check('after recovery: 250 records, no duplicates, exact total', rows.length === 250 && new Set(rows.map((r) => r.id)).size === 250 && sumAmount(rows) === big.doc.counts.totalAmount)
  check('after recovery: every backup record is present and verified', resumed.verified.present === 250 && resumed.verified.missing === 0)
}
{
  // Property: interrupt at EVERY batch boundary, recover, always converge exactly once.
  const doc = (await makeBackupFile(Array.from({ length: 37 }, (_, i) => rec(i + 3000, i + 1)), { deviceId: 'ri-sourcedevice01' })).doc
  const expectedAmount = doc.counts.totalAmount
  let allOk = true
  let worst = ''
  const batchCount = Math.ceil(37 / 10)
  for (let failAt = 1; failAt <= batchCount; failAt++) {
    await resetIDB()
    storage.clear()
    storage.setItem(USER_ID_KEY, 'ri-sourcedevice01')
    const base = createBackupAdapter({ storage })
    let n = 0
    const once = {
      ...base,
      putIfAbsent: async (records) => {
        n += 1
        if (n === failAt) throw new Error('boom')
        return base.putIfAbsent(records)
      }
    }
    try {
      await restoreBackup(once, doc, { batchSize: 10 })
    } catch {
      /* expected */
    }
    // Recover with a fresh, reliable adapter.
    await restoreBackup(createBackupAdapter({ storage }), doc, { batchSize: 10 })
    // A third run must be a no-op.
    const noop = await restoreBackup(createBackupAdapter({ storage }), doc, { batchSize: 10 })
    const rows = await idbRows()
    const ok = rows.length === 37 && new Set(rows.map((r) => r.id)).size === 37 && sumAmount(rows) === expectedAmount && noop.added === 0
    if (!ok) {
      allOk = false
      worst = `failAt=${failAt} rows=${rows.length} amount=${sumAmount(rows)} noopAdded=${noop.added}`
    }
  }
  check(`interruption at each of ${batchCount} batch boundaries converges exactly once`, allOk, worst)
}

// ── E. localStorage fallback path ─────────────────────────────
console.log('\nE. Fallback storage (no IndexedDB)')

{
  const realIDB = globalThis.indexedDB
  globalThis.indexedDB = undefined
  try {
    storage.clear()
    storage.setItem(USER_ID_KEY, 'ri-fallbackdev01')
    storage.setItem('ri_sync_queue', JSON.stringify([rec(1, 3), rec(2, 4)]))
    const adapter = createBackupAdapter({ storage })
    const out = await exportLocalBackup(adapter, { appVersion: 'test' })
    check('fallback: export reads the localStorage queue', out.success && out.counts.records === 2 && out.counts.totalAmount === 7)

    storage.clear()
    storage.setItem(USER_ID_KEY, 'ri-fallbackdev01')
    const r1 = await restoreBackup(createBackupAdapter({ storage }), out.doc)
    const r2 = await restoreBackup(createBackupAdapter({ storage }), out.doc)
    const ls = JSON.parse(storage.getItem('ri_sync_queue'))
    check('fallback: restore adds once and is idempotent', r1.added === 2 && r2.added === 0 && ls.length === 2)
  } finally {
    globalThis.indexedDB = realIDB
  }
}

// ── F. static guard: the restore path never deletes or clears ─
console.log('\nF. Static safety guard')

{
  const sq = fs.readFileSync(path.join(ROOT, 'src/lib/syncQueue.js'), 'utf8')
  const start = sq.indexOf('export async function qPutIfAbsent')
  const end = sq.indexOf('function lsPutIfAbsent')
  const body = sq.slice(start, end)
  check('qPutIfAbsent contains no delete or clear', start > 0 && end > start && !/\.delete\(|\.clear\(|removeItem|\.remove\(/.test(body))
  const lsStart = sq.indexOf('function lsPutIfAbsent')
  const lsBody = sq.slice(lsStart, sq.indexOf('// ── backup', lsStart) > 0 ? sq.indexOf('// ── backup', lsStart) : undefined)
  check('lsPutIfAbsent only appends', !/splice|filter\(|removeItem|setItem\(LS_KEY, \[\]/.test(lsBody))
  const bk = fs.readFileSync(path.join(ROOT, 'src/lib/backup.js'), 'utf8')
  check('backup.js never deletes or clears storage', !/\.delete\(|\.clear\(|removeItem|localStorage\.setItem\(|indexedDB/.test(bk))
}

// ── G. restore → sync (real engine, real queue, fake server) ──
console.log('\nG. Restore then sync')

import { createSyncEngine } from '../src/lib/syncEngine.js'

/** A fake server that remembers ids (like the real server's ON CONFLICT). */
function fakeServer({ seen = new Set(), failNext = 0 } = {}) {
  const received = [] // every id sent, in order
  let remaining = failNext
  let online = true
  return {
    seen,
    received,
    setOnline: (v) => { online = v },
    failNext: (n) => { remaining = n },
    api: {
      async increments(_userId, payload) {
        if (!online) throw Object.assign(new Error('offline'), { status: undefined })
        if (remaining > 0) {
          remaining -= 1
          throw Object.assign(new Error('Service unavailable'), { status: 503 })
        }
        let applied = 0
        let duplicates = 0
        for (const p of payload) {
          received.push(p.id)
          if (seen.has(p.id)) duplicates += 1
          else {
            seen.add(p.id)
            applied += 1
          }
        }
        return { applied, duplicates, daily: 0, lifetime: 0 }
      }
    }
  }
}

function makeEngine(server, online = () => true) {
  return createSyncEngine({
    userId: 'ri-sourcedevice01',
    queue: { all: queue.qAll, flushable: queue.qFlushable, remove: queue.qRemove, update: queue.qUpdate, sums: queue.qSums },
    api: server.api,
    isOnline: online,
    maxAttempts: 5,
    random: () => 0.5,
    setTimer: () => 0,
    clearTimer: () => {}
  })
}

{
  // G1. Restored records are sent exactly once and leave the queue only after the ack.
  await resetIDB()
  storage.clear()
  storage.setItem(USER_ID_KEY, 'ri-sourcedevice01')
  await restoreBackup(createBackupAdapter({ storage }), good.doc)
  const server = fakeServer()
  const engine = makeEngine(server)
  await engine.flush({ force: true })
  const left = (await queue.qAll()).length
  check('restored records are sent by the engine', server.received.length === 50, `sent=${server.received.length}`)
  check('each restored record is sent exactly once', new Set(server.received).size === 50 && server.received.length === 50)
  check('queue is empty after the server acknowledges', left === 0, `left=${left}`)
  check('server holds the restored records', server.seen.size === 50)
  engine.dispose()
}
{
  // G2. Records the server already holds are acknowledged as duplicates and cleared
  //     without being counted twice.
  await resetIDB()
  storage.clear()
  storage.setItem(USER_ID_KEY, 'ri-sourcedevice01')
  await restoreBackup(createBackupAdapter({ storage }), good.doc)
  const server = fakeServer({ seen: new Set(good.doc.records.map((r) => r.id)) })
  const engine = makeEngine(server)
  await engine.flush({ force: true })
  check('already-synced restored records are cleared as duplicates', (await queue.qAll()).length === 0)
  check('no record is counted twice on the server', server.seen.size === 50 && server.received.length === 50)
  engine.dispose()
}
{
  // G3. Offline: restored records wait in the queue, and sync when the connection returns.
  await resetIDB()
  storage.clear()
  storage.setItem(USER_ID_KEY, 'ri-sourcedevice01')
  await restoreBackup(createBackupAdapter({ storage }), good.doc)
  const server = fakeServer()
  let online = false
  const engine = makeEngine(server, () => online)
  await engine.flush({ force: true })
  check('offline: nothing is sent', server.received.length === 0)
  check('offline: restored records stay queued', (await queue.qAll()).length === 50)
  online = true
  await engine.flush({ force: true })
  check('back online: restored records sync exactly once', server.received.length === 50 && new Set(server.received).size === 50)
  check('back online: queue drains', (await queue.qAll()).length === 0)
  engine.dispose()
}
{
  // G4. Server failure: records stay queued; after recovery they are sent once.
  await resetIDB()
  storage.clear()
  storage.setItem(USER_ID_KEY, 'ri-sourcedevice01')
  await restoreBackup(createBackupAdapter({ storage }), good.doc)
  const server = fakeServer({ failNext: 1 })
  const engine = makeEngine(server)
  await engine.flush({ force: true })
  check('server 503: records are not removed', (await queue.qAll()).length === 50)
  await engine.flush({ force: true })
  check('after recovery: each record sent exactly once', (await queue.qAll()).length === 0 && server.seen.size === 50 && new Set(server.received).size === server.received.length)
  engine.dispose()
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
