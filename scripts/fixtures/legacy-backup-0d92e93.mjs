// FROZEN COPY of src/lib/backup.js from commit 0d92e93 (the legacy app's backup code).
// Used only by scripts/legacy-recovery-test.mjs to prove that files written by the
// legacy export verify and restore with the current code. Do not edit.
// Local backup & restore for the offline contribution queue.
//
// Pure JavaScript: no React, no DOM. Storage is injected through an adapter
// so the same code runs in the browser (IndexedDB + localStorage) and in the
// Node test suite (fake-indexeddb + an in-memory localStorage shim).
//
// Adapter shape:
//   snapshot()                      → Promise<record[]>   every queued record (read-only)
//   putIfAbsent(records)            → Promise<{added, existing}>   one atomic batch
//   readLocal(key)                  → Promise<string|null>
//   writeLocalIfAbsent(key, value)  → Promise<boolean>    writes ONLY if key is empty
//
// Safety rules (enforced here, not in the UI):
//   1. Export never modifies local data.
//   2. A backup is only declared valid after its record count, total amount,
//      per-record shape, unique ids and SHA-256 checksum all verify.
//   3. Restore only ADDS records whose id is not already present. It never
//      overwrites, deletes or clears anything. A record with a known id but
//      different content is reported as a conflict and the local copy is kept.
//   4. Restore refuses when the backup belongs to a different device identity.
//   5. Restore is idempotent: a restore interrupted at any point can be run
//      again and converges to the same result, with no duplicates.

export const BACKUP_FORMAT = 'royal-istighfar.local-backup'
export const BACKUP_FORMAT_VERSION = 1
export const MAX_BACKUP_BYTES = 25 * 1024 * 1024
export const MAX_RECORDS = 200_000
export const USER_ID_KEY = 'ri_user_id'

const ID_RE = /^[A-Za-z0-9_-]{8,100}$/
const USER_ID_RE = /^[A-Za-z0-9_-]{8,64}$/
const MAX_AMOUNT = 500 // matches the tap clamp in AppContext
const ONE_DAY_MS = 86_400_000

// ── record validation ─────────────────────────────────────────

/** Returns a clean record with only the known fields, or null if invalid. */
export function sanitizeRecord(r, now = Date.now()) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return null
  if (typeof r.id !== 'string' || !ID_RE.test(r.id)) return null
  if (!Number.isInteger(r.amount) || r.amount < 1 || r.amount > MAX_AMOUNT) return null
  if (!Number.isInteger(r.createdAt) || r.createdAt <= 0 || r.createdAt > now + ONE_DAY_MS) return null
  if (typeof r.source !== 'string' || r.source.length < 1 || r.source.length > 40) return null
  const dhikr = r.dhikr ?? ''
  if (typeof dhikr !== 'string' || dhikr.length > 200) return null
  const groupId = r.groupId ?? null
  if (groupId !== null && (typeof groupId !== 'string' || groupId.length > 100)) return null
  return {
    id: r.id,
    amount: r.amount,
    source: r.source,
    dhikr,
    groupId,
    createdAt: r.createdAt
  }
}

// ── canonical JSON and checksum ───────────────────────────────

/** JSON with sorted keys, so the same data always yields the same bytes. */
export function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort()
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

export async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text)
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function sortRecords(records) {
  return [...records].sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

export function totalsOf(records) {
  let totalAmount = 0
  const ids = new Set()
  for (const r of records) {
    totalAmount += r.amount
    ids.add(r.id)
  }
  return { records: records.length, totalAmount, uniqueIds: ids.size }
}

// ── build (export) ────────────────────────────────────────────

/**
 * Build a backup document from a list of queue records.
 * Throws if any record is malformed: an export that would silently drop data
 * must not be produced.
 */
export async function buildBackup({ records, localValues = {}, deviceId = null, appVersion = 'unknown', now = Date.now() }) {
  const clean = []
  const bad = []
  records.forEach((r, i) => {
    const s = sanitizeRecord(r, now)
    if (s) clean.push(s)
    else bad.push(i)
  })
  if (bad.length) {
    throw new Error(`${bad.length} queued record(s) are malformed and cannot be exported (first at index ${bad[0]})`)
  }
  const sorted = sortRecords(clean)
  const totals = totalsOf(sorted)
  const checksum = await sha256Hex(stableStringify(sorted))
  const localStorage = {}
  if (localValues[USER_ID_KEY]) localStorage[USER_ID_KEY] = localValues[USER_ID_KEY]
  return {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    exportedAt: new Date(now).toISOString(),
    appVersion,
    device: { id: deviceId },
    localStorage,
    counts: { records: totals.records, totalAmount: totals.totalAmount },
    checksum: { algorithm: 'sha256', over: 'records (sorted, canonical JSON)', value: checksum },
    records: sorted
  }
}

// ── verify ────────────────────────────────────────────────────

/** Full verification. `ok` is true only when there are no errors. */
export async function verifyBackup(doc, { now = Date.now() } = {}) {
  const errors = []
  const summary = { records: 0, totalAmount: 0, uniqueIds: 0, checksumOk: false, deviceId: null, exportedAt: null, appVersion: null }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    return { ok: false, errors: ['File is not a JSON object'], summary }
  }
  if (doc.format !== BACKUP_FORMAT) errors.push('Not a Royal Istighfar backup file')
  if (doc.formatVersion !== BACKUP_FORMAT_VERSION) {
    errors.push(`Unsupported backup version: ${doc.formatVersion}`)
  }
  if (typeof doc.exportedAt !== 'string' || Number.isNaN(Date.parse(doc.exportedAt))) {
    errors.push('Missing or invalid export time')
  }
  summary.exportedAt = typeof doc.exportedAt === 'string' ? doc.exportedAt : null
  summary.appVersion = typeof doc.appVersion === 'string' ? doc.appVersion : null
  summary.deviceId = doc.device?.id ?? null

  if (!Array.isArray(doc.records)) {
    errors.push('Missing records list')
    return { ok: false, errors, summary }
  }
  if (doc.records.length > MAX_RECORDS) errors.push(`Too many records (${doc.records.length} > ${MAX_RECORDS})`)

  let invalid = 0
  const seen = new Set()
  let duplicates = 0
  let totalAmount = 0
  const clean = []
  for (const r of doc.records) {
    const s = sanitizeRecord(r, now)
    if (!s || stableStringify(s) !== stableStringify(r)) {
      invalid += 1
      continue
    }
    if (seen.has(s.id)) duplicates += 1
    seen.add(s.id)
    totalAmount += s.amount
    clean.push(s)
  }
  if (invalid) errors.push(`${invalid} record(s) are malformed or contain unexpected fields`)
  if (duplicates) errors.push(`${duplicates} duplicate record id(s) inside the file`)

  summary.records = doc.records.length
  summary.totalAmount = totalAmount
  summary.uniqueIds = seen.size

  if (doc.counts?.records !== doc.records.length) {
    errors.push(`Record count mismatch: file says ${doc.counts?.records}, contains ${doc.records.length}`)
  }
  if (doc.counts?.totalAmount !== totalAmount) {
    errors.push(`Total amount mismatch: file says ${doc.counts?.totalAmount}, records add to ${totalAmount}`)
  }

  if (invalid === 0 && doc.checksum?.algorithm === 'sha256') {
    const expected = await sha256Hex(stableStringify(doc.records))
    summary.checksumOk = expected === doc.checksum.value
    if (!summary.checksumOk) errors.push('Checksum mismatch: the file was modified or damaged')
  } else if (doc.checksum?.algorithm !== 'sha256') {
    errors.push('Unsupported or missing checksum')
  }

  const uid = doc.localStorage?.[USER_ID_KEY]
  if (uid !== undefined && (typeof uid !== 'string' || !USER_ID_RE.test(uid))) {
    errors.push('Stored device identity is malformed')
  }
  if (uid && doc.device?.id && uid !== doc.device.id) {
    errors.push('Device identity in the file is inconsistent with its stored identity')
  }

  return { ok: errors.length === 0, errors, summary }
}

/** Parse file text safely: size limit first, then JSON. */
export function parseBackupText(text) {
  if (typeof text !== 'string') return { doc: null, error: 'File could not be read' }
  if (text.length > MAX_BACKUP_BYTES) return { doc: null, error: 'File is too large to be a backup' }
  try {
    return { doc: JSON.parse(text), error: null }
  } catch {
    return { doc: null, error: 'File is not valid JSON' }
  }
}

// ── plan (dry run) ────────────────────────────────────────────

/**
 * Describe what a restore WOULD do, without changing anything.
 * `localRecords` are the records currently on this device.
 */
export function planRestore({ backup, localRecords, localUserId }) {
  const localById = new Map(localRecords.map((r) => [r.id, r]))
  const toAdd = []
  const alreadyPresent = []
  const conflicts = []
  for (const r of backup.records) {
    const local = localById.get(r.id)
    if (!local) toAdd.push(r)
    else if (stableStringify(sanitizeRecord(local) ?? local) === stableStringify(r)) alreadyPresent.push(r)
    else conflicts.push({ backup: r, local })
  }
  const backupDevice = backup.device?.id ?? null
  let identity = 'none'
  if (backupDevice && localUserId && backupDevice !== localUserId) identity = 'mismatch'
  else if (backupDevice && !localUserId) identity = 'adopt'
  else if (backupDevice && localUserId) identity = 'match'
  return {
    toAdd,
    alreadyPresent,
    conflicts,
    identity,
    addAmount: toAdd.reduce((a, r) => a + r.amount, 0),
    canRestore: identity !== 'mismatch' && toAdd.length > 0
  }
}

// ── export (adapter-driven) ───────────────────────────────────

export async function exportLocalBackup(adapter, { appVersion = 'unknown', now = Date.now() } = {}) {
  const records = await adapter.snapshot()
  const localValues = {
    [USER_ID_KEY]: await adapter.readLocal(USER_ID_KEY)
  }
  const deviceId = localValues[USER_ID_KEY] || null
  const doc = await buildBackup({ records, localValues, deviceId, appVersion, now })

  // Declare success only if the file verifies AND its totals match an
  // independent recount of the snapshot that was read.
  const verification = await verifyBackup(doc, { now })
  const recount = totalsOf(records.map((r) => sanitizeRecord(r, now)))
  const countsMatch = recount.records === doc.counts.records && recount.totalAmount === doc.counts.totalAmount
  const success = verification.ok && countsMatch
  const json = JSON.stringify(doc, null, 2)
  const stamp = new Date(now).toISOString().replace(/[:.]/g, '-')
  return {
    success,
    doc,
    json,
    verification,
    counts: { records: doc.counts.records, totalAmount: doc.counts.totalAmount, checksum: doc.checksum.value },
    filename: `royal-istighfar-backup-${stamp}.json`,
    error: success ? null : 'Export could not be verified; nothing was declared successful'
  }
}

// ── restore (adapter-driven) ──────────────────────────────────

/**
 * Restore a VERIFIED backup. Adds missing records in atomic batches, then
 * re-reads the store and reports what is actually present.
 *
 * On interruption the error carries `partial` (what was committed before the
 * failure). Re-running the restore is safe: records already added are skipped.
 */
export async function restoreBackup(adapter, backup, { batchSize = 100, onProgress } = {}) {
  // Defense in depth: never restore a file that has not verified.
  const check = await verifyBackup(backup)
  if (!check.ok) throw new Error(`Backup failed verification: ${check.errors[0]}`)
  // Queue records need the engine's fields; a restored record is always
  // sent again (attempts 0, not parked). The server dedupes by id.
  const records = backup.records.map((r) => sanitizeRecord(r)).filter(Boolean)
  const toWrite = records.map((r) => ({ ...r, attempts: 0, parked: false }))
  const before = await adapter.snapshot()
  const plan = planRestore({ backup, localRecords: before, localUserId: await adapter.readLocal(USER_ID_KEY) })
  if (plan.identity === 'mismatch') {
    throw new Error('This backup belongs to a different device identity and cannot be restored here')
  }

  let added = 0
  let existing = 0
  let batchesDone = 0
  try {
    for (let i = 0; i < toWrite.length; i += batchSize) {
      const batch = toWrite.slice(i, i + batchSize)
      const res = await adapter.putIfAbsent(batch)
      added += res.added
      existing += res.existing
      batchesDone += 1
      onProgress?.({ done: Math.min(i + batch.length, toWrite.length), total: toWrite.length })
    }
  } catch (err) {
    // Always throw an Error (IndexedDB can reject with null), carrying progress.
    const e = err instanceof Error ? err : new Error(String(err?.message ?? err ?? 'restore failed'))
    e.partial = { added, existing, batchesDone }
    throw e
  }

  let adopted = false
  if (plan.identity === 'adopt') {
    adopted = await adapter.writeLocalIfAbsent(USER_ID_KEY, backup.device.id)
  }

  // Independent check of the final state.
  const after = await adapter.snapshot()
  const afterById = new Map(after.map((r) => [r.id, r]))
  let present = 0
  let missing = 0
  let conflicts = 0
  for (const r of records) {
    const local = afterById.get(r.id)
    if (!local) missing += 1
    else {
      present += 1
      if (stableStringify(sanitizeRecord(local) ?? local) !== stableStringify(r)) conflicts += 1
    }
  }
  const beforeIds = new Set(before.map((r) => r.id))
  const lostFromBefore = before.filter((r) => !afterById.has(r.id)).length
  return {
    added,
    existing,
    adopted,
    verified: { present, missing, conflicts },
    localBefore: before.length,
    localAfter: after.length,
    lostFromBefore,
    newRecordIds: after.filter((r) => !beforeIds.has(r.id)).length
  }
}
