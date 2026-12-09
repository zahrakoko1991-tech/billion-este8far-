// Direct-database access for white-box test assertions.
//
// On the local Node server, tests read the real SQLite file (getDb()).
// When WORKER_TARGET=1, the API runs in Cloudflare (state lives in a Durable
// Object that the tests cannot open), so direct-database calls return an
// empty stub and are COUNTED. Each suite prints the count, so skipped
// database-level checks are visible in the output, never silently passed.
let skipped = 0
let remoteStub = null

function stub() {
  return {
    prepare() {
      skipped += 1
      return {
        get: () => undefined,
        all: () => [],
        run: () => ({ changes: 0, lastInsertRowid: 0 })
      }
    },
    exec() {
      skipped += 1
      return this
    }
  }
}

export async function localDb() {
  if (process.env.WORKER_TARGET !== '1') {
    const { getDb } = await import('../../server/db.js')
    return getDb()
  }
  remoteStub = remoteStub || stub()
  return remoteStub
}

export function skippedDbCalls() {
  return skipped
}

process.on('exit', () => {
  if (skipped > 0 && process.env.WORKER_TARGET === '1') {
    console.log(`\n[worker-target] ${skipped} direct-database call(s) skipped (run on the Node server for those checks)`)
  }
})

export const REMOTE = process.env.WORKER_TARGET === '1'

/** Runs a database-level assertion locally; on the Worker target it is reported as skipped. */
export function dbOnly(okFn, name, check) {
  if (REMOTE) {
    console.log(`  ○ skipped on Worker target (direct DB): ${name}`)
    return
  }
  okFn(name, check())
}
