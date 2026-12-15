// Stand-in for node:fs inside the Worker bundle. The only file reads the
// server performs are the SQL migrations, which are embedded at build time.
// dist/ is served by the platform's static assets, so existsSync is false
// and the Express static branch is skipped.
import { MIGRATION_FILES } from '../build/migrations.generated.js'

function basename(p) {
  return String(p).split(/[\\/]/).pop()
}

export function existsSync() {
  return false
}
export function mkdirSync() {}
export function readdirSync() {
  return Object.keys(MIGRATION_FILES)
}
export function readFileSync(p) {
  const name = basename(p)
  if (!(name in MIGRATION_FILES)) throw new Error(`Unknown embedded file: ${name}`)
  return MIGRATION_FILES[name]
}

export default { existsSync, mkdirSync, readdirSync, readFileSync }
