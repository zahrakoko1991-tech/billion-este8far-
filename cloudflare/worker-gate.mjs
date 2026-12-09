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
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '..')
const wrangler = path.join(here, 'node_modules', '.bin', 'wrangler')
const PORT = Number(process.env.WORKER_PORT || 8801)
const BASE = `http://127.0.0.1:${PORT}`

const SUITES = [
  'scripts/e2e-api.mjs',
  'scripts/verify.mjs',
  'scripts/accounts-test.mjs',
  'scripts/ownership-test.mjs',
  'scripts/stress-test.mjs'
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
      env: { ...process.env, API_BASE: BASE, WORKER_TARGET: '1' },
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

const failed = results.filter((r) => r.code !== 0)
console.log(`\nWorker gate: ${results.length - failed.length}/${results.length} suites passed`)
process.exit(failed.length ? 1 : 0)
