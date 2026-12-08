#!/usr/bin/env node
// Restore a backup over the live database — SAFELY:
//   1. Refuses to run if the destination exists unless --force is given,
//      and always moves the current DB aside first (never deletes).
//   2. Verifies the backup passes SQLite integrity_check before touching
//      anything.
//
// Usage: npm run restore -- backups/royal-istighfar-<ts>.db [--force]
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { DB_FILE, ROOT } from '../server/db.js'

const args = process.argv.slice(2).filter((a) => a !== '--force')
const force = process.argv.includes('--force')
const srcPath = args[0]

if (!srcPath) {
  console.error('Usage: npm run restore -- <backup.db> [--force]')
  process.exit(1)
}
const resolved = path.resolve(srcPath)
if (!fs.existsSync(resolved)) {
  console.error(`✗ Backup not found: ${resolved}`)
  process.exit(1)
}

// 1. Verify the backup before touching the live DB.
try {
  const snap = new DatabaseSync(resolved, { readOnly: true })
  const integrity = snap.prepare('PRAGMA integrity_check').get()
  snap.close()
  if (integrity.integrity_check !== 'ok') {
    console.error(`✗ Backup failed integrity_check: ${integrity.integrity_check}`)
    process.exit(2)
  }
} catch (err) {
  console.error(`✗ Backup is not a readable SQLite database: ${err.message}`)
  process.exit(2)
}

// 2. Move the current DB aside (zero-data-loss: nothing is ever deleted).
if (fs.existsSync(DB_FILE)) {
  if (!force) {
    console.error(`✗ ${DB_FILE} already exists.`)
    console.error('  Stop the server first, then re-run with --force to archive the current DB and restore.')
    process.exit(3)
  }
  const aside = `${DB_FILE}.pre-restore-${Date.now()}`
  fs.renameSync(DB_FILE, aside)
  for (const suffix of ['-wal', '-shm']) {
    if (fs.existsSync(DB_FILE + suffix)) fs.renameSync(DB_FILE + suffix, aside + suffix)
  }
  console.log(`• Current database archived → ${path.relative(ROOT, aside)}`)
}

// 3. Copy the backup into place.
fs.mkdirSync(path.dirname(DB_FILE), { recursive: true })
fs.copyFileSync(resolved, DB_FILE)
console.log(`✓ Restored ${path.relative(ROOT, resolved)} → ${path.relative(ROOT, DB_FILE)}`)
console.log('  Start the server to run migrations against the restored database.')
