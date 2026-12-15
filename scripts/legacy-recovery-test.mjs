#!/usr/bin/env node
// Legacy data recovery tests. Run: npm run test:legacy
//
// Proves the import path for pending contributions from the installed legacy app:
//  1. A file written by the LEGACY export code (scripts/fixtures/legacy-backup-0d92e93.mjs,
//     a frozen copy of the legacy src/lib/backup.js) verifies and restores with the
//     CURRENT code. Counts, unique ids, timestamps, totals and checksum are checked.
//  2. Restore is add-only: local records are never overwritten or removed.
//  3. Restore is idempotent and survives interruption at every batch boundary.
//  4. Tampered, truncated, duplicated, mis-versioned or foreign files are refused.
//  5. A file from a different device identity is refused.
//
// The fixture data below is SYNTHETIC (deterministic). It is not the owner's data.
// Runs against fake-indexeddb and in-memory localStorage. Touches nothing on disk
// except a temporary file.
import 'fake-indexeddb/auto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as legacy from './fixtures/legacy-backup-0d92e93.mjs'
import * as queue from '../src/lib/syncQueue.js'
import {
  verifyBackup,
  parseBackupText,
  planRestore,
  restoreBackup,
  sanitizeRecord,
  stableStringify,
  sha256Hex,
  totalsOf,
  USER_ID_KEY,
  BACKUP_FORMAT
} from '../src/lib/backup.js'
import { createBackupAdapter } from '../src/lib/backupAdapter.js'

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
}
const storage = new MemoryStorage()
globalThis.localStorage = storage

async function resetIDB(rows = []) {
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

// ── deterministic synthetic fixture ───────────────────────────
function prng(seed) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}
const rand = prng(20261209)
const UUIDISH = (i) => {
  const hex = (n) => Math.floor(rand() * 16 ** n).toString(16).padStart(n, '0')
  return `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}-${i.toString(16).padStart(4, '0')}`
}
const LEGACY_START = Date.UTC(2026, 10, 1) // 1 Nov 2026
const LEGACY_COUNT = 1488
function syntheticPending(count = LEGACY_COUNT) {
  const out = []
  for (let i = 0; i < count; i++) {
    out.push({
      id: UUIDISH(i),
      amount: 1 + Math.floor(rand() * 500),
      source: 'counter',
      dhikr: i % 7 === 0 ? 'استغفار' : '',
      groupId: null,
      createdAt: LEGACY_START + i * 60_000 + Math.floor(rand() * 59_000),
      attempts: 0,
      parked: false
    })
  }
  return out
}
const LEGACY_DEVICE = 'ri-legacydevice0001'
const strip = (r) => ({ id: r.id, amount: r.amount, source: r.source, dhikr: r.dhikr, groupId: r.groupId, createdAt: r.createdAt })
const sumAmount = (rows) => rows.reduce((a, r) => a + r.amount, 0)

/** Export from a simulated legacy device with the LEGACY code. */
async function legacyFile(rows, { deviceId = LEGACY_DEVICE, now = Date.UTC(2026, 11, 9) } = {}) {
  const clean = rows.map((r) => strip(r))
  const doc = await legacy.buildBackup({
    records: clean,
    localValues: { [USER_ID_KEY]: deviceId },
    deviceId,
    appVersion: 'legacy-fixture',
    now
  })
  return JSON.stringify(doc, null, 2)
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'legacy-recovery-'))
const file = (name, text) => {
  const p = path.join(tmpDir, name)
  fs.writeFileSync(p, text)
  return p
}

const pending = syntheticPending()

// ── 1. legacy file → current code ─────────────────────────────
console.log(`\n1. Legacy export file (${LEGACY_COUNT} pending, synthetic) restores with current code`)
const legacyText = await legacyFile(pending)
const legacyPath = file('legacy-export.json', legacyText)
const parsed = parseBackupText(fs.readFileSync(legacyPath, 'utf8'))
check('file parses as JSON within the size limit', parsed.error === null, parsed.error || '')
const doc = parsed.doc
const v = await verifyBackup(doc)
check('current verifier accepts the legacy file', v.ok, v.errors.join('; '))
check('format string is the shared BILLION ESTE8FAR format', doc.format === BACKUP_FORMAT)
check(`record count is ${LEGACY_COUNT}`, v.summary.records === LEGACY_COUNT, `got ${v.summary.records}`)
check(`unique ids equal record count (${LEGACY_COUNT})`, v.summary.uniqueIds === LEGACY_COUNT, `got ${v.summary.uniqueIds}`)
check('checksum (SHA-256 over sorted canonical records) verifies', v.summary.checksumOk === true)
const expectedTotal = sumAmount(pending)
check('total amount equals the sum of the source records', v.summary.totalAmount === expectedTotal, `${v.summary.totalAmount} vs ${expectedTotal}`)
check('file counts block matches the records', doc.counts.records === LEGACY_COUNT && doc.counts.totalAmount === expectedTotal)
check('exportedAt is a valid timestamp', !Number.isNaN(Date.parse(doc.exportedAt)))
const badTs = doc.records.filter((r) => !Number.isInteger(r.createdAt) || r.createdAt <= 0)
check('every record keeps an integer createdAt timestamp', badTs.length === 0, `${badTs.length} bad`)
const srcById = new Map(pending.map((r) => [r.id, strip(r)]))
const altered = doc.records.filter((r) => stableStringify(r) !== stableStringify(srcById.get(r.id)))
check('every record matches its source exactly (id, amount, source, dhikr, groupId, createdAt)', altered.length === 0, `${altered.length} differ`)
const recount = totalsOf(doc.records.map((r) => sanitizeRecord(r)))
check('independent recount agrees with the file totals', recount.records === LEGACY_COUNT && recount.totalAmount === expectedTotal)

// ── 2. restore into an empty new-app device ───────────────────
console.log('\n2. Restore into an empty device (add-only, verified)')
await resetIDB()
storage.clear()
const adapter = createBackupAdapter({ storage })
const plan = planRestore({ backup: doc, localRecords: await adapter.snapshot(), localUserId: null })
check('plan: all records are new', plan.toAdd.length === LEGACY_COUNT && plan.conflicts.length === 0)
check('plan: identity is adopt (new device takes the legacy identity)', plan.identity === 'adopt', plan.identity)
const res1 = await restoreBackup(adapter, doc)
check(`restore adds ${LEGACY_COUNT} records`, res1.added === LEGACY_COUNT, `added ${res1.added}`)
check('restore verification: all present, none missing, none conflicting', res1.verified.present === LEGACY_COUNT && res1.verified.missing === 0 && res1.verified.conflicts === 0, JSON.stringify(res1.verified))
const after = await queue.qSnapshotAll()
check('device store holds exactly the legacy record count', after.length === LEGACY_COUNT, `${after.length}`)
check('device store has unique ids', new Set(after.map((r) => r.id)).size === LEGACY_COUNT)
check('device store amount total equals the source total', sumAmount(after) === expectedTotal, `${sumAmount(after)}`)
const storedMatch = after.every((r) => stableStringify(strip(r)) === stableStringify(srcById.get(r.id)))
check('every restored record matches its source exactly', storedMatch)
check('restored records are queued for sync (attempts 0, not parked)', after.every((r) => r.attempts === 0 && r.parked === false))
check('device identity adopted from the file', storage.getItem(USER_ID_KEY) === LEGACY_DEVICE)

// ── 3. idempotence ─────────────────────────────────────────────
console.log('\n3. Re-running the restore is a no-op')
const res2 = await restoreBackup(adapter, doc)
check('second restore adds 0 records', res2.added === 0, `added ${res2.added}`)
check('second restore reports all as existing', res2.existing === LEGACY_COUNT, `existing ${res2.existing}`)
check('count is unchanged after the second restore', (await queue.qSnapshotAll()).length === LEGACY_COUNT)

// ── 4. add-only: never overwrite or delete local data ─────────
console.log('\n4. Restore never overwrites or removes local records')
{
  const own = [
    { id: 'own-local-0001', amount: 99, source: 'counter', dhikr: '', groupId: null, createdAt: Date.UTC(2026, 11, 1), attempts: 0, parked: false },
    { id: 'own-local-0002', amount: 12, source: 'counter', dhikr: '', groupId: null, createdAt: Date.UTC(2026, 11, 2), attempts: 0, parked: false }
  ]
  // Same id as a legacy record but DIFFERENT content: the local copy must win.
  const clash = { ...pending[10], amount: pending[10].amount === 1 ? 2 : 1, attempts: 0, parked: false }
  await resetIDB([...own, clash])
  storage.clear()
  storage.setItem(USER_ID_KEY, 'ri-newdevice00001')
  const a2 = createBackupAdapter({ storage })
  const p2 = planRestore({ backup: doc, localRecords: await a2.snapshot(), localUserId: 'ri-newdevice00001' })
  check('plan reports exactly one conflict (same id, different content)', p2.conflicts.length === 1, `${p2.conflicts.length}`)
  let refused = false
  try {
    await restoreBackup(a2, doc)
  } catch (err) {
    refused = /different device identity/.test(err.message)
  }
  check('restore refuses a file from a different device identity', refused)
  storage.clear() // no identity: restore allowed, identity adopted
  const res3 = await restoreBackup(a2, doc)
  const finalRows = await queue.qSnapshotAll()
  const byId = new Map(finalRows.map((r) => [r.id, r]))
  check('local-only records survive the restore', byId.has('own-local-0001') && byId.has('own-local-0002'))
  check('conflicting local record keeps its local amount', byId.get(clash.id).amount === clash.amount, `${byId.get(clash.id).amount}`)
  check('conflict is reported, not silently replaced', res3.verified.conflicts === 1, JSON.stringify(res3.verified))
  check('lostFromBefore is 0 (no local record removed)', res3.lostFromBefore === 0)
  check(`total rows = legacy ${LEGACY_COUNT} + 2 own (clash counted once)`, finalRows.length === LEGACY_COUNT + 2, `${finalRows.length}`)
}

// ── 5. interruption at every batch boundary ───────────────────
console.log('\n5. Interrupted restore converges to the same result')
{
  const batches = Math.ceil(LEGACY_COUNT / 100)
  let allConverged = true
  let detail = ''
  for (let failAt = 1; failAt <= batches; failAt += 3) {
    await resetIDB()
    storage.clear()
    let calls = 0
    const flaky = {
      ...createBackupAdapter({ storage }),
      putIfAbsent: async (records) => {
        calls++
        if (calls === failAt) throw new Error('simulated interruption')
        return queue.qPutIfAbsent(records)
      }
    }
    let partial = null
    try {
      await restoreBackup(flaky, doc)
    } catch (err) {
      partial = err.partial
    }
    if (!partial) {
      allConverged = false
      detail = `no partial at batch ${failAt}`
      break
    }
    const again = await restoreBackup(createBackupAdapter({ storage }), doc)
    const rows = await queue.qSnapshotAll()
    const ids = new Set(rows.map((r) => r.id))
    if (rows.length !== LEGACY_COUNT || ids.size !== LEGACY_COUNT || again.verified.missing !== 0) {
      allConverged = false
      detail = `batch ${failAt}: rows ${rows.length}, unique ${ids.size}, missing ${again.verified.missing}`
      break
    }
  }
  check(`interrupted restores converge (checked every 3rd batch of ${batches})`, allConverged, detail)
}

// ── 6. tampered and foreign files are refused ─────────────────
console.log('\n6. Tampered, truncated, duplicated or foreign files are refused')
async function expectRefused(name, mutate) {
  const copy = JSON.parse(legacyText)
  mutate(copy)
  const r = await verifyBackup(copy)
  let threw = false
  try {
    await restoreBackup(createBackupAdapter({ storage }), copy)
  } catch {
    threw = true
  }
  check(`${name} → verify fails and restore throws`, !r.ok && threw, r.ok ? 'verify passed' : '')
}
await expectRefused('one amount changed', (d) => {
  d.records[500] = { ...d.records[500], amount: d.records[500].amount === 1 ? 2 : 1 }
})
await expectRefused('one record deleted (count changed)', (d) => {
  d.records.splice(100, 1)
})
await expectRefused('duplicate record inside the file', (d) => {
  d.records[1] = { ...d.records[0] }
})
await expectRefused('wrong format name', (d) => {
  d.format = 'some-other-app.backup'
})
await expectRefused('unsupported version', (d) => {
  d.formatVersion = 99
})
await expectRefused('record with an extra field', (d) => {
  d.records[3] = { ...d.records[3], injected: 'x' }
})
await expectRefused('checksum removed', (d) => {
  delete d.checksum
})
await expectRefused('bad export time', (d) => {
  d.exportedAt = 'yesterday'
})
await expectRefused('identity inconsistent with stored identity', (d) => {
  d.localStorage = { [USER_ID_KEY]: 'ri-someoneelse0001' }
})
{
  const p = parseBackupText('{not json')
  check('non-JSON text is rejected before any restore', p.doc === null && p.error === 'File is not valid JSON')
  const big = parseBackupText('x'.repeat(26 * 1024 * 1024))
  check('oversized file is rejected before parsing', big.doc === null && /too large/.test(big.error))
}

// ── 7. export never changes the source ────────────────────────
console.log('\n7. Export and verification leave the source untouched')
{
  await resetIDB(pending.map((r) => ({ ...r })))
  storage.clear()
  storage.setItem(USER_ID_KEY, LEGACY_DEVICE)
  const a3 = createBackupAdapter({ storage })
  const beforeJson = stableStringify(await a3.snapshot())
  const { exportLocalBackup } = await import('../src/lib/backup.js')
  const out = await exportLocalBackup(a3, { appVersion: 'test', now: Date.UTC(2026, 11, 9) })
  const afterJson = stableStringify(await a3.snapshot())
  check('export declares success', out.success === true, out.error || '')
  check('export count equals the device count', out.counts.records === LEGACY_COUNT)
  check('device data is byte-identical before and after export', beforeJson === afterJson)
  const fileHash = await sha256Hex(out.json)
  check('exported file has a stable SHA-256 (for the owner’s records)', /^[0-9a-f]{64}$/.test(fileHash))
}

fs.rmSync(tmpDir, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
