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

// Grants the admin flag to an existing account on the target under test.
// Local: the real owner script (scripts/make-admin.mjs) against the local DB.
// Worker: the staging-only hook, which needs STAGING_BOOTSTRAP_SECRET in the
// environment (the same secret the Worker was deployed with).
export async function grantAdmin(email, { base }) {
  if (process.env.WORKER_TARGET !== '1') {
    const { execFileSync } = await import('node:child_process')
    const path = await import('node:path')
    const { fileURLToPath } = await import('node:url')
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
    execFileSync(process.execPath, [path.join(root, 'scripts/make-admin.mjs'), 'grant', email], {
      env: process.env,
      stdio: 'pipe'
    })
    return true
  }
  const secret = process.env.STAGING_BOOTSTRAP_SECRET || ''
  if (secret.length < 32) throw new Error('grantAdmin on Worker needs STAGING_BOOTSTRAP_SECRET (>= 32 chars)')
  const res = await fetch(`${base}/api/staging/grant-admin`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-bootstrap-secret': secret },
    body: JSON.stringify({ email })
  })
  if (res.status !== 200) throw new Error(`grant-admin hook returned ${res.status}`)
  return true
}
