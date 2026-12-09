#!/usr/bin/env node
// Runs the black-box server suites against a FRESH local Worker per suite.
// Each suite gets an empty Durable Object state and its own rate-limit window,
// the same isolation the Node gate gets from a fresh server process.
//
//   node cloudflare/worker-gate.mjs            (after: npm run build && node cloudflare/build.mjs)
//
// Suites that need a Node-only database file (social, compete, sync-recovery, ratelimit)
// are not listed here; they run on the Node gate.
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '..')
const wrangler = path.join(here, 'node_modules', '.bin', 'wrangler')
const PORT = Number(process.env.WORKER_PORT || 8801)
const BASE = `http://127.0.0.1:${PORT}`
const NODE_PORT = Number(process.env.NODE_PORT || 8816)
const NODE_BASE = `http://127.0.0.1:${NODE_PORT}`

// A fresh random staging secret per gate run. It is written only to the
// gitignored cloudflare/.dev.vars (removed on exit) and passed to the tests by env.
const STAGING_BOOTSTRAP_SECRET = crypto.randomBytes(32).toString('hex')
const DEV_VARS = path.join(here, '.dev.vars')
fs.writeFileSync(DEV_VARS, `STAGING_BOOTSTRAP_SECRET=${STAGING_BOOTSTRAP_SECRET}\n`, { mode: 0o600 })
process.on('exit', () => {
  try { fs.rmSync(DEV_VARS, { force: true }) } catch { /* ignore */ }
})

const SUITES = [
  'scripts/e2e-api.mjs',
  'scripts/verify.mjs',
  'scripts/accounts-test.mjs',
  'scripts/ownership-test.mjs',
  'scripts/stress-test.mjs',
  'scripts/parity-test.mjs'
]
// social-test.mjs and compete-test.mjs are Node-only: their opaque tokens are
// random values stored in the database, so they cannot be derived over the API.

async function waitHealthy(timeoutMs = 90_000) {
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/api/health`)
      if (res.ok) return true
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 1000))
  }
  return false
}

function startWorker(stateDir) {
  const child = spawn(
    wrangler,
    ['dev', '--local', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', stateDir],
    { cwd: here, detached: true, stdio: ['ignore', 'pipe', 'pipe'] }
  )
  let log = ''
  child.stdout.on('data', (d) => (log += d))
  child.stderr.on('data', (d) => (log += d))
  return { child, logs: () => log }
}

function stopWorker(child) {
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    /* already gone */
  }
}

function runSuite(file) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(repo, file)], {
      cwd: repo,
      env: { ...process.env, API_BASE: BASE, WORKER_TARGET: '1', STAGING_BOOTSTRAP_SECRET },
      stdio: ['ignore', 'pipe', 'pipe']
    })
    let out = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (out += d))
    child.on('exit', (code) => resolve({ code, out }))
  })
}

const results = []
for (const suite of SUITES) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bill-worker-'))
  const { child, logs } = startWorker(stateDir)
  const healthy = await waitHealthy()
  if (!healthy) {
    stopWorker(child)
    console.log(`✗ ${suite}: Worker did not become healthy\n${logs().slice(-1500)}`)
    results.push({ suite, code: 1 })
    continue
  }
  const { code, out } = await runSuite(suite)
  stopWorker(child)
  const summary = out.split('\n').filter((l) => /passed|failed|crashed|skipped/.test(l)).slice(-3).join(' | ')
  console.log(`${code === 0 ? '✓' : '✗'} ${suite} (exit ${code}) ${summary}`)
  if (code !== 0) console.log(out.slice(-2500))
  results.push({ suite, code })
  fs.rmSync(stateDir, { recursive: true, force: true })
  await new Promise((r) => setTimeout(r, 1500))
}

// Route parity: every Express route, same requests, Express vs fresh Worker.
// The matrix is written to docs/ROUTE_PARITY.json (committed for review).
{
  const nodeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bill-node-'))
  const node = spawn(process.execPath, [path.join(repo, 'server/index.js')], {
    cwd: repo,
    env: { ...process.env, PORT: String(NODE_PORT), DATA_DIR: nodeDir, DB_FILE: path.join(nodeDir, 'n.db') },
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe']
  })
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bill-worker-'))
  const { child, logs } = startWorker(stateDir)
  let nodeHealthy = false
  for (let i = 0; i < 60 && !nodeHealthy; i++) {
    try { nodeHealthy = (await fetch(`${NODE_BASE}/api/health`)).ok } catch { await new Promise((r) => setTimeout(r, 500)) }
  }
  const workerHealthy = await waitHealthy()
  let code = 1
  let out = ''
  if (nodeHealthy && workerHealthy) {
    const r = await new Promise((resolve) => {
      const c = spawn(process.execPath, [path.join(repo, 'scripts/route-parity.mjs'), NODE_BASE, BASE, path.join(repo, 'docs/ROUTE_PARITY.json')], {
        cwd: repo,
        stdio: ['ignore', 'pipe', 'pipe']
      })
      c.stdout.on('data', (d) => (out += d))
      c.stderr.on('data', (d) => (out += d))
      c.on('exit', (exitCode) => resolve({ code: exitCode }))
    })
    code = r.code
  } else {
    out = `servers not healthy: express=${nodeHealthy} worker=${workerHealthy}\n${logs().slice(-800)}`
  }
  stopWorker(child)
  try { process.kill(-node.pid, 'SIGTERM') } catch { /* already gone */ }
  fs.rmSync(stateDir, { recursive: true, force: true })
  fs.rmSync(nodeDir, { recursive: true, force: true })
  console.log(`${code === 0 ? '✓' : '✗'} route parity (exit ${code}) ${out.split('\n').filter((l) => /routes:|DIFF/.test(l)).slice(0, 5).join(' | ')}`)
  if (code !== 0) console.log(out.slice(-2500))
  results.push({ suite: 'route-parity', code })
}

const failed = results.filter((r) => r.code !== 0)
console.log(`\nWorker gate: ${results.length - failed.length}/${results.length} suites passed`)
process.exit(failed.length ? 1 : 0)
