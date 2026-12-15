// SQLite access for the Cloudflare Worker build, backed by the Durable
// Object's synchronous SQL storage (ctx.storage.sql). Replaces server/db.js
// in the bundle, so server/lib/* keep using the same synchronous API:
//   getDb().prepare(sql).get|all|run(...params | {named})
//   getDb().exec(sql)
//   tx(fn)  -> one atomic storage transaction (nesting-safe)
// Raw BEGIN/COMMIT/ROLLBACK are not allowed in Durable Object SQL; they are
// no-ops here because tx() and the migration runner own atomicity.

let storage = null
let depth = 0

export const ROOT = '/'
export const DATA_DIR = '/durable'
export const DB_FILE = 'durable-object-sqlite'
export const MIGRATIONS_DIR = 'embedded-migrations'

export function attachStorage(ctx) {
  storage = ctx.storage
}

const NAMED = /[@:$]([A-Za-z_][A-Za-z0-9_]*)/g

// Turn @name / :name / $name into positional "?" placeholders, skipping
// anything inside string literals or quoted identifiers.
function translate(sql, named) {
  const values = []
  let out = ''
  let i = 0
  while (i < sql.length) {
    const ch = sql[i]
    if (ch === "'" || ch === '"') {
      const end = sql.indexOf(ch, i + 1)
      const stop = end === -1 ? sql.length : end + 1
      out += sql.slice(i, stop)
      i = stop
      continue
    }
    NAMED.lastIndex = i
    const m = NAMED.exec(sql)
    if (m && m.index === i && named) {
      const key = m[1]
      if (!Object.prototype.hasOwnProperty.call(named, key)) {
        throw new Error(`Missing SQL parameter "${key}"`)
      }
      values.push(normalize(named[key]))
      out += '?'
      i += m[0].length
      continue
    }
    out += ch
    i += 1
  }
  return { sql: out, values }
}

function normalize(v) {
  if (v === undefined) return null
  if (typeof v === 'boolean') return v ? 1 : 0
  return v
}

function bind(sql, args) {
  if (args.length === 1 && args[0] && typeof args[0] === 'object' && !Array.isArray(args[0])) {
    if (!/[@:$][A-Za-z_]/.test(sql)) return { sql, values: [] }
    return translate(sql, args[0])
  }
  const flat = args.flat().map(normalize)
  return { sql, values: flat }
}

function rowsOf(sql, values) {
  return storage.sql.exec(sql, ...values).toArray()
}

class Statement {
  constructor(sql) {
    this.source = sql
  }
  run(...args) {
    const { sql, values } = bind(this.source, args)
    storage.sql.exec(sql, ...values).toArray()
    const changes = rowsOf('SELECT changes() AS c', [])[0]?.c ?? 0
    const last = rowsOf('SELECT last_insert_rowid() AS r', [])[0]?.r ?? 0
    return { changes: Number(changes), lastInsertRowid: last }
  }
  get(...args) {
    const { sql, values } = bind(this.source, args)
    return rowsOf(sql, values)[0]
  }
  all(...args) {
    const { sql, values } = bind(this.source, args)
    return rowsOf(sql, values)
  }
}

// Migrations and bootstrap use raw statements; those are plain SQL.
const db = {
  prepare(sql) {
    return new Statement(sql)
  },
  exec(sql) {
    const text = String(sql).trim()
    if (/^(BEGIN|COMMIT|ROLLBACK)\b/i.test(text)) return this
    storage.sql.exec(text)
    return this
  },
  close() {}
}

export function getDb() {
  if (!storage) throw new Error('Durable Object storage is not attached yet')
  return db
}

export function tx(fn) {
  if (depth > 0) return fn(getDb())
  depth += 1
  try {
    return storage.transactionSync(() => fn(getDb()))
  } finally {
    depth -= 1
  }
}
