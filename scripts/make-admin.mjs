import crypto from 'node:crypto'
// Grants or revokes the admin flag for an ACCOUNT. Run on the server, never via the API.
//   node scripts/make-admin.mjs grant  someone@example.com
//   node scripts/make-admin.mjs revoke someone@example.com
// Uses DB_FILE (same as the server). Prints only the account id, never the password.
import { getDb } from '../server/db.js'

const [action, rawEmail] = process.argv.slice(2)
if (!['grant', 'revoke'].includes(action) || !rawEmail) {
  console.error('usage: node scripts/make-admin.mjs grant|revoke <email>')
  process.exit(2)
}
const email = rawEmail.trim().toLowerCase()
const db = getDb()
const acc = db.prepare('SELECT id FROM accounts WHERE email = ?').get(email)
if (!acc) {
  console.error('no account with that email')
  process.exit(1)
}
const value = action === 'grant' ? 1 : 0
db.prepare('UPDATE accounts SET is_admin = ?, updated_at = ? WHERE id = ?').run(value, Date.now(), acc.id)
db.prepare(
  `INSERT INTO audit_log (id, created_at, actor_id, action, group_id, target_id, detail)
   VALUES (?, ?, NULL, ?, NULL, NULL, ?)`
).run(crypto.randomUUID(), Date.now(), `admin.${action}`, JSON.stringify({ account: acc.id }))
console.log(`${action}: account ${acc.id} is_admin=${value}`)
