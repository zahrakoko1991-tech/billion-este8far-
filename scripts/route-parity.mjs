// Route parity: every Express route vs the Cloudflare Worker, same requests.
//
//   node scripts/route-parity.mjs <nodeBase> <workerBase> [matrixFile]
//
// 1. Lists the routes registered on the Express app (introspected, not guessed).
// 2. Sends each route twice to BOTH targets: unauthenticated, and as a registered
//    account. Path params are a fixed unknown id, so the check is about routing,
//    auth and validation behaviour, not about business data.
// 3. Writes a matrix (JSON) and fails if any route is missing on the Worker or
//    any status differs between the two targets (differences are listed, not hidden).
//
// The Express introspection needs DB_FILE/DATA_DIR pointing at a scratch database
// (it only builds the app; it does not read data).
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const [nodeBase, workerBase, matrixFile = path.join(ROOT, 'docs', 'ROUTE_PARITY.json')] = process.argv.slice(2)
if (!nodeBase || !workerBase) {
  console.error('usage: node scripts/route-parity.mjs <nodeBase> <workerBase> [matrixFile]')
  process.exit(2)
}

// Introspection runs in a child process: importing server/index.js starts a listener,
// and the child exits right after printing the route table.
const scratch = fs.mkdtempSync('/tmp/route-parity-')
const probe = `
  process.env.PORT = '0'; process.env.DATA_DIR = ${JSON.stringify(scratch)}
  process.env.DB_FILE = ${JSON.stringify(path.join(scratch, 'introspect.db'))}
  const { app } = await import(${JSON.stringify(path.join(ROOT, 'server/index.js'))})
  const out = []
  ;(function walk(stack) {
    for (const l of stack) {
      if (l.route) for (const m of Object.keys(l.route.methods)) out.push({ method: m.toUpperCase(), pattern: l.route.path })
      else if (l.name === 'router' && l.handle?.stack) walk(l.handle.stack)
    }
  })(app._router.stack)
  console.log('ROUTES ' + JSON.stringify(out))
  process.exit(0)
`
const childOut = execFileSync(process.execPath, ['--input-type=module', '-e', probe], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
fs.rmSync(scratch, { recursive: true, force: true })
const routes = JSON.parse(childOut.split('\n').find((l) => l.startsWith('ROUTES ')).slice(7))
routes.sort((a, b) => (a.pattern + a.method).localeCompare(b.pattern + b.method))

const PW = 'correct-horse-1'
const RUN = crypto.randomBytes(4).toString('hex')
const PROBE_ID = 'parityprobeidxxxxxxxxxx'

async function call(base, method, url, { token, body } = {}) {
  const headers = {}
  if (token) headers.authorization = `Bearer ${token}`
  let payload
  if (body !== undefined) {
    headers['content-type'] = 'application/json'
    payload = JSON.stringify(body)
  }
  try {
    const res = await fetch(`${base}${url}`, { method, headers, body: payload, signal: AbortSignal.timeout(20000) })
    await res.text()
    return res.status
  } catch (e) {
    return `error:${e.cause?.code || e.name}`
  }
}

async function registerAccount(base, tag) {
  const account = {
    email: `parity-${tag}-${RUN}@example.com`,
    password: PW,
    claimedId: `parity-${tag}-${RUN}-${crypto.randomBytes(3).toString('hex')}`
  }
  const res = await fetch(`${base}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: account.email, password: account.password, userId: account.claimedId })
  })
  const data = await res.json().catch(() => null)
  if (res.status !== 201 || !data?.token) throw new Error(`register failed on ${base}: ${res.status}`)
  return { ...account, token: data.token }
}

async function loginAccount(base, account) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: account.email, password: account.password })
  })
  const data = await res.json().catch(() => null)
  if (res.status !== 200 || !data?.token) throw new Error(`parity session refresh failed on ${base}: ${res.status}`)
  return data.token
}

const accounts = {
  node: await registerAccount(nodeBase, 'node'),
  worker: await registerAccount(workerBase, 'worker')
}
const tokens = { node: accounts.node.token, worker: accounts.worker.token }

const matrix = []
for (const r of routes) {
  const url = r.pattern.replace(/:[A-Za-z]+/g, PROBE_ID)
  const body = ['POST', 'PUT', 'PATCH'].includes(r.method) ? {} : undefined
  const row = { method: r.method, route: r.pattern }
  row.node_anon = await call(nodeBase, r.method, url, { body })
  row.worker_anon = await call(workerBase, r.method, url, { body })
  const nodeAuth = r.method === 'POST' && r.pattern === '/api/auth/login'
    ? { body: { email: accounts.node.email, password: accounts.node.password } }
    : { token: tokens.node, body }
  const workerAuth = r.method === 'POST' && r.pattern === '/api/auth/login'
    ? { body: { email: accounts.worker.email, password: accounts.worker.password } }
    : { token: tokens.worker, body }
  row.node_auth = await call(nodeBase, r.method, url, nodeAuth)
  row.worker_auth = await call(workerBase, r.method, url, workerAuth)
  row.match = row.node_anon === row.worker_anon && row.node_auth === row.worker_auth
  matrix.push(row)

  // These endpoints invalidate the test credentials. Mint a fresh session for
  // each server immediately afterwards so later routes are actually exercised
  // with a valid account session (not a revoked bearer returning 401).
  if (r.method === 'POST' && ['/api/auth/logout', '/api/auth/logout-all'].includes(r.pattern)) {
    tokens.node = await loginAccount(nodeBase, accounts.node)
    tokens.worker = await loginAccount(workerBase, accounts.worker)
  }
}

const mismatches = matrix.filter((m) => !m.match)
const unregistered = matrix.filter((m) => m.worker_anon === 404 && m.node_anon !== 404)
const summary = {
  routes: matrix.length,
  matching: matrix.length - mismatches.length,
  mismatching: mismatches.length,
  missing_on_worker: unregistered.length,
  generated: new Date().toISOString()
}
fs.mkdirSync(path.dirname(matrixFile), { recursive: true })
fs.writeFileSync(matrixFile, JSON.stringify({ summary, matrix }, null, 2) + '\n')

console.log(`routes: ${summary.routes}  matching: ${summary.matching}  mismatching: ${summary.mismatching}  missing on worker: ${summary.missing_on_worker}`)
for (const m of mismatches) {
  console.log(`  DIFF ${m.method} ${m.route}  anon node=${m.node_anon} worker=${m.worker_anon}  auth node=${m.node_auth} worker=${m.worker_auth}`)
}
process.exit(mismatches.length === 0 ? 0 : 1)
