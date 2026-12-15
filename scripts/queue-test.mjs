#!/usr/bin/env node
// Offline sync-queue logic tests.
//
// The queue's IndexedDB path needs a browser; its localStorage fallback
// path is the exact same logic (enqueue/remove/update/sums/flushable),
// exercised here against a mocked localStorage in plain Node — real
// assertions on real module code, no reimplementation.
//
// Usage: npm run test:queue
import assert from 'node:assert/strict'

// ── localStorage mock (must exist before the module loads) ─────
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
// Ensure the IndexedDB branch is NOT taken in Node.
Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: undefined })

const q = await import('../src/lib/syncQueue.js')
const { createSyncEngine } = await import('../src/lib/syncEngine.js')

let passed = 0
function ok(name, cond, detail = '') {
  if (cond) {
    passed++
    console.log(`  ✓ ${name}`)
  } else {
    console.error(`  ✗ ${name} ${detail}`)
    process.exitCode = 1
  }
}

const uuid = () => crypto.randomUUID()
const item = (over = {}) => ({
  id: uuid(),
  amount: 1,
  source: 'counter',
  dhikr: '',
  groupId: null,
  createdAt: Date.now(),
  attempts: 0,
  parked: false,
  ...over
})

console.log('\nOffline queue tests\n')

// 1. enqueue + read back
await q.qEnqueue(item({ id: 'id-1', amount: 3 }))
let all = await q.qAll()
ok('enqueue stores the item', all.length === 1 && all[0].id === 'id-1' && all[0].amount === 3)

// 2. idempotent enqueue (same UUID twice = one item — mirrors server)
await q.qEnqueue(item({ id: 'id-1', amount: 3 }))
all = await q.qAll()
ok('duplicate UUID enqueue is a no-op', all.length === 1, `got ${all.length}`)

// 3. many rapid enqueues (rapid-tap scenario)
for (let i = 0; i < 1000; i++) await q.qEnqueue(item({ id: `rapid-${i}`, amount: 1 }))
all = await q.qAll()
ok('1,000 rapid enqueues → 1,000 durable items', all.length === 1001, `got ${all.length}`)

// 4. sums: daily/lifetime/parked
let sums = await q.qSums()
ok(
  'qSums: lifetime includes everything, parked tracked separately',
  sums.lifetime === 1003 && sums.count === 1001 && sums.parked === 0,
  JSON.stringify(sums)
)

// 5. flush ordering: oldest first
const flushable = await q.qFlushable()
ok(
  'flushable list is oldest-first',
  flushable[0].id === 'id-1' && flushable[flushable.length - 1].id === 'rapid-999'
)

// 6. parked items are excluded from flush but kept (zero data loss)
await q.qUpdate('rapid-0', { attempts: 5, parked: true })
let fl = await q.qFlushable()
ok('parked items excluded from flush', !fl.some((i) => i.id === 'rapid-0'))
sums = await q.qSums()
ok('parked item still counted in pending totals', sums.parked === 1 && sums.lifetime === 1003)
await q.qUpdate('rapid-0', { attempts: 0, parked: false })

// 7. batch removal (post-flush cleanup) is atomic-per-id and safe to repeat
await q.qRemove(['id-1', 'rapid-0', 'rapid-1', 'does-not-exist'])
await q.qRemove(['id-1', 'rapid-0', 'rapid-1']) // replay of removal
all = await q.qAll()
ok('remove deletes listed ids and is replay-safe', all.length === 998, `got ${all.length}`)

// 8. update on a missing id does not throw
await q.qUpdate('ghost-id', { parked: true })
ok('update of missing id is a safe no-op', true)

// 9. daily vs lifetime split (today boundary)
store.clear()
const todayStart = Date.now()
await q.qEnqueue(item({ id: 't-today', amount: 7, createdAt: todayStart }))
await q.qEnqueue(item({ id: 't-old', amount: 5, createdAt: todayStart - 3 * 86_400_000 }))
sums = await q.qSums()
ok(
  'daily counts only today; lifetime counts all',
  sums.daily === 7 && sums.lifetime === 12,
  JSON.stringify(sums)
)

// 10. queue survives "restart" (module state re-read from storage each call)
store.clear()
await q.qEnqueue(item({ id: 'persist-1', amount: 9 }))
const again = await q.qAll()
ok('queue is persisted, not in-memory only', again.length === 1 && again[0].id === 'persist-1')

// 11. Historical guest records stay local and are never attributed to an account.
store.clear()
await q.qEnqueue(item({ id: 'legacy-anon', amount: 29 }))
await q.qEnqueue(item({ id: 'guest-new', amount: 4, ownerId: 'ri-device-guest' }))
await q.qEnqueue(item({ id: 'acct-a', amount: 2, ownerId: 'usr-account-a' }))
const accountQueue = await q.qFlushableFor('usr-account-a')
const accountSums = await q.qSumsFor('usr-account-a')
const guestSums = await q.qSumsFor('ri-device-guest')
ok('account queue excludes anonymous and other-account contributions', accountQueue.length === 1 && accountQueue[0].id === 'acct-a' && accountSums.lifetime === 2)
ok('guest display preserves old unowned local counts', guestSums.lifetime === 33 && guestSums.count === 2)
let sentWhileGuest = 0
const guestEngine = createSyncEngine({
  userId: 'ri-device-guest',
  queue: { flushable: () => q.qFlushableFor('ri-device-guest'), sums: () => q.qSumsFor('ri-device-guest'), remove: q.qRemove, update: q.qUpdate },
  api: { increments: async () => { sentWhileGuest++; return { applied: 0, duplicates: 0 } } },
  canSync: () => false
})
await guestEngine.flush({ force: true })
await guestEngine.dispose()
ok('guest sync engine performs zero cloud writes', sentWhileGuest === 0 && (await q.qAll()).length === 3)

console.log(`\n${passed} passed, ${process.exitCode ? 'FAILURES' : '0 failed'}\n`)
