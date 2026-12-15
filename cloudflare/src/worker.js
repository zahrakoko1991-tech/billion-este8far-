// BILLION ESTE8FAR — Cloudflare Worker entry.
//
// Runs the SAME server code as server/index.js (bundled by cloudflare/build.mjs
// with the Express and SQLite shims). All API state lives in one SQLite-backed
// Durable Object, which is the free-plan storage Cloudflare supports for
// synchronous SQL. Static PWA files are served by the platform's assets binding
// (see wrangler.toml run_worker_first = ["/api/*"]).
import { DurableObject } from 'cloudflare:workers'
import { attachStorage, getDb, tx } from '../shim/db-do.js'
import { timingSafeEqual } from 'node:crypto'
import { randomUUID } from 'node:crypto'
import { Res } from '../shim/express.js'
import { cloudflareClientIp } from '../../server/lib/clientIp.js'

const MAX_BODY_BYTES = 256 * 1024
// Hard read cap for any body (JSON or not). Above this the body is dropped.
const MAX_READ_BYTES = 1024 * 1024
const STATE_NAME = 'billion-este8far-primary'

export class BillionState extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    attachStorage(ctx)
    // Load the app (runs migrations, registers routes) before any request.
    this.ready = ctx.blockConcurrencyWhile(async () => {
      const mod = await import('../../server/index.js')
      this.app = mod.app
    })
  }

  async fetch(request) {
    await this.ready
    const url = new URL(request.url)
    if (url.pathname === STAGING_GRANT_PATH) return this.stagingGrantAdmin(request)
    let rawBody = null
    let tooLarge = false
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
      // Bounded read for every content type (memory safety). The JSON size
      // rule itself lives in express.json, matching the Node server.
      const declared = Number(request.headers.get('content-length') || 0)
      if (declared > MAX_READ_BYTES) {
        tooLarge = true
      } else {
        rawBody = await request.text()
        if (new TextEncoder().encode(rawBody).length > MAX_READ_BYTES) {
          tooLarge = true
          rawBody = null
        }
      }
    }
    const headers = {}
    for (const [k, v] of request.headers) headers[k.toLowerCase()] = v
    const ip = cloudflareClientIp(request.headers)
    const req = {
      method: request.method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      headers,
      rawBody: rawBody && rawBody.length ? rawBody : null,
      tooLarge,
      ip,
      socket: { remoteAddress: ip },
      params: {}
    }
    const res = await runApp(this.app, req)
    return buildResponse(res)
  }
}

// Staging-only operator hook: grants the admin flag to an existing account,
// exactly like scripts/make-admin.mjs (same audit row). Disabled unless the
// deployment is ENVIRONMENT=staging AND STAGING_BOOTSTRAP_SECRET (>= 32 chars)
// is set as a Worker secret. The secret travels only in a header and is never
// logged. Production never sets these values.
const STAGING_GRANT_PATH = '/api/staging/grant-admin'

BillionState.prototype.stagingGrantAdmin = function (request) {
  const json = (status, body) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const env = this.env || {}
  if (env.ENVIRONMENT !== 'staging' || typeof env.STAGING_BOOTSTRAP_SECRET !== 'string' || env.STAGING_BOOTSTRAP_SECRET.length < 32) {
    return json(404, { error: 'Not found' })
  }
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed' })
  const given = request.headers.get('x-bootstrap-secret') || ''
  const a = new TextEncoder().encode(given)
  const b = new TextEncoder().encode(env.STAGING_BOOTSTRAP_SECRET)
  const ok = a.length === b.length && timingSafeEqual(a, b)
  if (!ok) return json(403, { error: 'Forbidden' })
  return request.text().then((raw) => {
    let email = ''
    try { email = String(JSON.parse(raw).email || '').trim().toLowerCase() } catch { /* handled below */ }
    if (!email) return json(400, { error: 'email required' })
    const db = getDb()
    const acc = db.prepare('SELECT id FROM accounts WHERE email = ?').get(email)
    if (!acc) return json(404, { error: 'no account with that email' })
    const now = Date.now()
    tx(() => {
      db.prepare('UPDATE accounts SET is_admin = 1, updated_at = ? WHERE id = ?').run(now, acc.id)
      db.prepare(
        `INSERT INTO audit_log (id, created_at, actor_id, action, group_id, target_id, detail)
         VALUES (?, ?, NULL, 'admin.grant', NULL, NULL, ?)`
      ).run(randomUUID(), now, JSON.stringify({ account: acc.id, via: 'staging-bootstrap' }))
    })
    return json(200, { ok: true, account: acc.id })
  })
}

// The app is synchronous once the body is read, so the response is complete
// when handle() returns.
function runApp(app, req) {
  const res = new Res()
  app.handle(req, res)
  return res
}

function buildResponse(res) {
  const headers = new Headers()
  for (const [, pair] of res.headers) headers.set(pair[0], pair[1])
  const nullBody = res.statusCode === 204 || res.statusCode === 304
  return new Response(nullBody ? null : res.body, { status: res.statusCode, headers })
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return env.STATE.get(env.STATE.idFromName(STATE_NAME)).fetch(request)
    }
    return env.ASSETS.fetch(request)
  }
}
