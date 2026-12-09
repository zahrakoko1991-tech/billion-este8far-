#!/usr/bin/env node
// Scheduled, integrity-verified backups with retention.
//
// Run continuously (recommended on a server):
//   npm run backup:schedule
// Environment:
//   BACKUP_INTERVAL_MS  default 6h (21600000)
//   BACKUP_KEEP         default 14 snapshots
//   BACKUP_RUN_ON_START default "true" — take one immediately
//
// On classic hosts you can instead use cron (see README):
//   0 */6 * * * cd /app && npm run backup >> backups/backup.log 2>&1
//
// Each run uses scripts/backup.mjs (VACUUM INTO + PRAGMA integrity_check)
// and exits nonzero if verification fails, then prunes old snapshots —
// never the newest verified one.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BACKUP_DIR = path.join(ROOT, 'backups')
const INTERVAL = Number(process.env.BACKUP_INTERVAL_MS || 6 * 60 * 60 * 1000)
const KEEP = Math.max(1, Number(process.env.BACKUP_KEEP || 14))
const RUN_ON_START = (process.env.BACKUP_RUN_ON_START ?? 'true') !== 'false'

function log(msg) {
  console.log(`[backup-scheduler ${new Date().toISOString()}] ${msg}`)
}

function runBackup() {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['scripts/backup.mjs'], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    let out = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (out += d))
    child.on('exit', (code) => {
      process.stdout.write(out)
      resolve(code === 0)
    })
  })
}

function prune() {
  if (!fs.existsSync(BACKUP_DIR)) return
  const files = fs
    .readdirSync(BACKUP_DIR)
    .filter((f) => f.endsWith('.db'))
    .map((f) => ({ f, t: fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t) // newest first
  const excess = files.slice(KEEP)
  for (const { f } of excess) {
    fs.unlinkSync(path.join(BACKUP_DIR, f))
    log(`pruned old snapshot: ${f}`)
  }
}

async function cycle() {
  const ok = await runBackup()
  if (!ok) {
    log('ERROR: backup failed or failed integrity check — keeping previous snapshots')
    return false
  }
  prune()
  const count = fs.existsSync(BACKUP_DIR)
    ? fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith('.db')).length
    : 0
  log(`cycle complete — ${count} verified snapshot(s) retained (keep=${KEEP})`)
  return true
}

log(`starting — interval=${INTERVAL}ms keep=${KEEP}`)
if (RUN_ON_START) await cycle()
const timer = setInterval(() => {
  cycle().catch((err) => log(`ERROR: ${err.message}`))
}, INTERVAL)
timer.unref?.()

process.on('SIGTERM', () => {
  log('received SIGTERM — exiting')
  process.exit(0)
})
process.on('SIGINT', () => {
  log('received SIGINT — exiting')
  process.exit(0)
})

// Keep the process alive (interval is unref'd so signals work cleanly).
setInterval(() => {}, 1 << 30)
