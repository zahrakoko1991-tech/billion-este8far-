// Binds the backup module to real storage: the IndexedDB / localStorage
// queue and the device identity key. `storage` and `queue` can be replaced
// in tests (any object with getItem/setItem; snapshot + putIfAbsent).
import * as defaultQueue from './syncQueue.js'

export function createBackupAdapter({ storage = globalThis.localStorage, queue = defaultQueue } = {}) {
  return {
    snapshot: () => queue.qSnapshotAll(),
    putIfAbsent: (records) => queue.qPutIfAbsent(records),
    async readLocal(key) {
      try {
        return storage.getItem(key)
      } catch {
        return null
      }
    },
    async writeLocalIfAbsent(key, value) {
      try {
        if (storage.getItem(key)) return false
        storage.setItem(key, value)
        return true
      } catch {
        return false
      }
    }
  }
}

export const browserBackupAdapter = createBackupAdapter()
