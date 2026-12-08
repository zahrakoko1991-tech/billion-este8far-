#!/usr/bin/env node
// Consistent, non-destructive database backup using SQLite VACUUM INTO
// (safe even while the server is running — produces a full snapshot
// without blocking writers for long).
//
// Usage:
//   npm run backup                     → backups/royal-istighfar-<ts>.db
//   npm run backup -- --out path.db    → explicit destination
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { DB_FILE, DATA_DIR, ROOT } from '../server/db.js'

const args = process.argv.slice(2)
const outFlag = args.indexOf('--out')
const outDir = path.join(ROOT, 'backups')
const outPath =
  outFlag !== -1 && args[outFlag + 1]
    ? path.resolve(args[outFlag + 1])
    : path.join(
        outDir,
        `royal-istighfar-${new Date().toISOString().replace(/[:.]/g, '-')}.db`
      )

if (!fs.existsSync(DB_FILE)) {
  console.error(`✗ No database found at ${DB_FILE} — nothing to back up.`)
  console.error('  (Run `npm run migrate` first to create it.)')
  process.exit(1)
}

try {
  fs.mkdirSync(path.dirname(outPath), { recursive: true })

  // VACUUM INTO writes a consistent snapshot of the live DB.
  const src = new DatabaseSync(DB_FILE)
  // Escape single quotes defensively (path is ours, but never interpolate raw input).
  const safePath = outPath.replace(/'/g, "''")
  src.exec(`VACUUM INTO '${safePath}'`)
  src.close()

  const size = fs.statSync(outPath).size

  // Sanity check: verify the snapshot opens and passes an integrity check.
  const snap = new DatabaseSync(outPath, { readOnly: true })
  const integrity = snap.prepare('PRAGMA integrity_check').get()
  const counts = {
    transactions: snap.prepare('SELECT COUNT(*) AS c FROM transactions').get().c,
    users: snap.prepare('SELECT COUNT(*) AS c FROM users').get().c,
    groups: snap.prepare('SELECT COUNT(*) AS c FROM groups').get().c
  }
  snap.close()

  const ok = integrity.integrity_check === 'ok'
  console.log(`✓ Backup written: ${outPath}`)
  console.log(`  size=${size} bytes  integrity=${integrity.integrity_check}`)
  console.log(`  rows: transactions=${counts.transactions} users=${counts.users} groups=${counts.groups}`)
  console.log(`  restore with: npm run restore -- ${path.relative(ROOT, outPath)}`)
  process.exit(ok ? 0 : 2)
} catch (err) {
  console.error('✗ Backup failed:', err.message)
  process.exit(1)
}
