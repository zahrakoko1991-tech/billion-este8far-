#!/usr/bin/env node
// Apply pending SQL migrations (idempotent, non-destructive).
// Usage: npm run migrate
import { getDb, MIGRATIONS_DIR } from '../server/db.js'
import { runMigrations } from '../server/lib/migrate.js'

try {
  const db = getDb()
  const result = runMigrations(db, MIGRATIONS_DIR)
  if (result.applied.length === 0) {
    console.log(`✓ Database already up to date (${result.total} migration(s) known).`)
  } else {
    console.log(`✓ Applied ${result.applied.length} migration(s):`)
    for (const f of result.applied) console.log(`   • ${f}`)
  }
  const row = db.prepare('SELECT COUNT(*) AS c FROM schema_migrations').get()
  console.log(`  Schema versions recorded: ${row.c}`)
  process.exit(0)
} catch (err) {
  console.error('✗ Migration failed:', err.message)
  process.exit(1)
}
