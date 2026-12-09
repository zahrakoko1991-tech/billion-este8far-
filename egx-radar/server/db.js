// SQLite connection for EGX RADAR using Node 22 built-in DatabaseSync
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const ROOT = path.resolve(__dirname, '..')
export const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data')
export const DB_FILE = process.env.DB_FILE || path.join(DATA_DIR, 'egx-radar.db')

let db = null

export function getDb() {
  if (db) return db
  fs.mkdirSync(DATA_DIR, { recursive: true })
  db = new DatabaseSync(DB_FILE)
  db.exec('PRAGMA journal_mode = WAL;')
  db.exec('PRAGMA foreign_keys = ON;')
  db.exec('PRAGMA busy_timeout = 5000;')
  db.exec('PRAGMA synchronous = NORMAL;')

  initTables(db)
  return db
}

function initTables(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS portfolio_positions (
      symbol TEXT PRIMARY KEY,
      name_ar TEXT NOT NULL,
      cycle_number INTEGER NOT NULL DEFAULT 1,
      shares INTEGER NOT NULL,
      entry_price REAL NOT NULL,
      current_price REAL NOT NULL,
      stop_loss REAL NOT NULL,
      trailing_stop REAL NOT NULL,
      target1 REAL,
      target2 REAL,
      buy_fee REAL NOT NULL DEFAULT 0,
      buy_date TEXT NOT NULL,
      reasons_json TEXT
    );

    CREATE TABLE IF NOT EXISTS closed_trades (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      symbol TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      cycle_number INTEGER NOT NULL,
      shares INTEGER NOT NULL,
      entry_price REAL NOT NULL,
      exit_price REAL NOT NULL,
      buy_date TEXT NOT NULL,
      sell_date TEXT NOT NULL,
      buy_fee REAL NOT NULL,
      sell_fee REAL NOT NULL,
      total_fees REAL NOT NULL,
      gross_pnl REAL NOT NULL,
      net_pnl REAL NOT NULL,
      net_return_percent REAL NOT NULL,
      reason_ar TEXT
    );

    CREATE TABLE IF NOT EXISTS signal_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      symbol TEXT NOT NULL,
      decision TEXT NOT NULL,
      current_price REAL NOT NULL,
      confidence_percent INTEGER NOT NULL,
      target1 REAL,
      target2 REAL,
      stop_loss REAL,
      reasons_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS telegram_alerts (
      id TEXT PRIMARY KEY,
      symbol TEXT,
      decision TEXT,
      message_text TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `)
}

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
