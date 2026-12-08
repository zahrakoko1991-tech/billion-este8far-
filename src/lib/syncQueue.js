// Durable offline transaction queue.
//
// Every tap becomes an item with a client-generated UUID — the same UUID
// the server uses as its idempotency key, so flushing twice, flushing a
// partially-failed batch, or replaying after a crash can never
// double-count or lose a tap.
//
// Storage: IndexedDB (transactional, survives hard reloads/crashes).
// Fallback: localStorage (private-mode / blocked-IndexedDB edge cases).
// Both are synchronous-safe under our single-tab usage model.

const DB_NAME = 'royal-istighfar'
const DB_VERSION = 1
const STORE = 'sync-queue'
const LS_KEY = 'ri_sync_queue'

let idbPromise = null
const memoryFallback = { active: false }

function hasIDB() {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null
  } catch {
    return false
  }
}

function openDB() {
  if (idbPromise) return idbPromise
  idbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id' })
        store.createIndex('createdAt', 'createdAt')
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  return idbPromise
}

function lsRead() {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) || '[]')
  } catch {
    return []
  }
}

function lsWrite(items) {
  localStorage.setItem(LS_KEY, JSON.stringify(items))
}

// Runs fn over the stored array. If fn RETURNS an array (e.g. filter),
// that result is persisted; otherwise fn is expected to mutate in place.
// (Bug fixed by tests: previously the filtered result was discarded and
// removals silently no-opped, leaving pending counts stuck forever.)
function lsTx(fn) {
  const items = lsRead()
  const out = fn(items)
  lsWrite(Array.isArray(out) ? out : items)
  return out
}

// ── public API (all async, all resilient) ─────────────────────

export async function qEnqueue(item) {
  if (!hasIDB() || memoryFallback.active) {
    return lsTx((items) => {
      if (!items.some((i) => i.id === item.id)) items.push(item)
    })
  }
  try {
    const db = await openDB()
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).put(item) // put = idempotent on key
      tx.oncomplete = resolve
      tx.onerror = () => reject(tx.error)
    })
  } catch {
    memoryFallback.active = true
    return qEnqueue(item)
  }
}

export async function qAll() {
  if (!hasIDB() || memoryFallback.active) return lsRead()
  try {
    const db = await openDB()
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly')
      const req = tx.objectStore(STORE).getAll()
      req.onsuccess = () => resolve(req.result || [])
      req.onerror = () => reject(req.error)
    })
  } catch {
    memoryFallback.active = true
    return lsRead()
  }
}

export async function qRemove(ids) {
  const idSet = new Set(ids)
  if (!hasIDB() || memoryFallback.active) {
    return lsTx((items) => items.filter((i) => !idSet.has(i.id)))
  }
  try {
    const db = await openDB()
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      const store = tx.objectStore(STORE)
      for (const id of idSet) store.delete(id)
      tx.oncomplete = resolve
      tx.onerror = () => reject(tx.error)
    })
  } catch {
    memoryFallback.active = true
    return qRemove(ids)
  }
}

/** Update one item in place (attempts counter, parked flag). */
export async function qUpdate(id, patch) {
  if (!hasIDB() || memoryFallback.active) {
    return lsTx((items) => {
      const it = items.find((i) => i.id === id)
      if (it) Object.assign(it, patch)
    })
  }
  try {
    const db = await openDB()
    const item = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly')
      const req = tx.objectStore(STORE).get(id)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    if (!item) return
    Object.assign(item, patch)
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).put(item)
      tx.oncomplete = resolve
      tx.onerror = () => reject(tx.error)
    })
  } catch {
    memoryFallback.active = true
    return qUpdate(id, patch)
  }
}

/** Items eligible for flush: not parked, oldest first. */
export async function qFlushable() {
  const all = await qAll()
  return all
    .filter((i) => !i.parked)
    .sort((a, b) => a.createdAt - b.createdAt)
}

/** Sum of queued amounts (for the optimistic "pending" indicator). */
export async function qSums() {
  const all = await qAll()
  const todayKey = new Date().toISOString().slice(0, 10)
  let daily = 0
  let lifetime = 0
  let parked = 0
  for (const i of all) {
    lifetime += i.amount
    if (new Date(i.createdAt).toISOString().slice(0, 10) === todayKey) daily += i.amount
    if (i.parked) parked += i.amount
  }
  return { daily, lifetime, count: all.length, parked }
}
