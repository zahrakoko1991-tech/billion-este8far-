// Shared SQLite connection — WAL mode, FK enforcement, busy timeout.
// The database file lives in data/ (gitignored): zero user data ever
// enters version control.
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const ROOT = path.resolve(__dirname, '..')
export const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data')
export const DB_FILE = process.env.DB_FILE || path.join(DATA_DIR, 'royal-istighfar.db')
export const MIGRATIONS_DIR = path.join(ROOT, 'server', 'migrations')

let db = null

export function getDb() {
  if (db) return db
  fs.mkdirSync(DATA_DIR, { recursive: true })
  db = new DatabaseSync(DB_FILE)
  db.exec('PRAGMA journal_mode = WAL;')
  db.exec('PRAGMA foreign_keys = ON;')
  db.exec('PRAGMA busy_timeout = 5000;')
  db.exec('PRAGMA synchronous = NORMAL;')
  return db
}

/** Run fn inside a transaction; rolls back on any throw. */
export function tx(fn) {
  const d = getDb()
  d.exec('BEGIN')
  try {
    const out = fn(d)
    d.exec('COMMIT')
    return out
  } catch (err) {
    try {
      d.exec('ROLLBACK')
    } catch {
      /* already rolled back */
    }
    throw err
  }
}
