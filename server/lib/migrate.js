// Idempotent migration runner.
// - Each *.sql in server/migrations/ is applied exactly once, inside a
//   transaction, and recorded in schema_migrations.
// - Re-running is always safe (non-destructive): already-applied files
//   are skipped; the SQL itself uses IF NOT EXISTS / INSERT OR IGNORE.
// Used by scripts/migrate.mjs and automatically on server boot.
import fs from 'node:fs'
import path from 'node:path'

export function runMigrations(db, migrationsDir) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version    TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `)

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort()

  const applied = new Set(
    db.prepare('SELECT version FROM schema_migrations').all().map((r) => r.version)
  )

  const newlyApplied = []
  for (const file of files) {
    if (applied.has(file)) continue
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8')
    db.exec('BEGIN')
    try {
      db.exec(sql)
      db.prepare(
        'INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)'
      ).run(file, new Date().toISOString())
      db.exec('COMMIT')
      newlyApplied.push(file)
    } catch (err) {
      try {
        db.exec('ROLLBACK')
      } catch {
        /* noop */
      }
      throw new Error(`Migration "${file}" failed: ${err.message}`)
    }
  }
  return { applied: newlyApplied, total: files.length }
}
