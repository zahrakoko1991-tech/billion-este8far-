#!/usr/bin/env node
// Configuration tests: the explicit API base rules and the CORS allowlist.
//  - resolveApiBase(): accepts a clean https origin; rejects sandbox hosts,
//    plain http for public hosts, paths, and credentials.
//  - Server CORS: only ALLOWED_ORIGINS receive CORS headers; no wildcard.
// Spawns the real server on a free port with a temporary database.
// Usage: npm run test:config
import net from 'node:net'
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolveApiBase } from '../src/lib/apiBase.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let passed = 0
let failed = 0
function check(name, cond, detail = '') {
  if (cond) {
    passed++
    console.log(`  ✓ ${name}`)
  } else {
    failed++
    console.error(`  ✗ ${name} ${detail}`)
  }
}
function throws(fn) {
  try {
    fn()
    return false
  } catch {
    return true
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      srv.close(() => resolve(port))
    })
  })
}

async function main() {
  console.log('\nROYAL ISTIGHFAR configuration test\n')

  console.log('API base rules')
  check('unset → same-origin (empty string)', resolveApiBase(undefined) === '')
  check('empty → same-origin', resolveApiBase('  ') === '')
  check('https origin accepted', resolveApiBase('https://api.example.org') === 'https://api.example.org')
  check('trailing slash normalized', resolveApiBase('https://api.example.org/') === 'https://api.example.org')
  check('local dev http accepted (10.0.2.2 emulator)', resolveApiBase('http://10.0.2.2:8787') === 'http://10.0.2.2:8787')
  check('E2B sandbox host rejected', throws(() => resolveApiBase('https://8787-abc.e2b.app')))
  check('plain http public host rejected', throws(() => resolveApiBase('http://api.example.org')))
  check('path rejected (origin only)', throws(() => resolveApiBase('https://api.example.org/v1')))
  check('credentials rejected', throws(() => resolveApiBase('https://u:p@api.example.org')))
  check('not a URL rejected', throws(() => resolveApiBase('api.example.org')))

  console.log('\nServer CORS allowlist')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ri-config-test-'))
  const port = await freePort()
  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: tmp,
      DB_FILE: path.join(tmp, 'test.db'),
      ALLOWED_ORIGINS: 'https://localhost'
    },
    stdio: ['ignore', 'ignore', 'ignore']
  })
  try {
    const base = `http://127.0.0.1:${port}`
    for (let i = 0; i < 50; i++) {
      try {
        if ((await fetch(`${base}/api/health`)).ok) break
      } catch {
        /* not up yet */
      }
      await new Promise((r) => setTimeout(r, 100))
    }
    const pre = await fetch(`${base}/api/increments`, {
      method: 'OPTIONS',
      headers: {
        origin: 'https://localhost',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type'
      }
    })
    check('preflight from allowed origin → 204', pre.status === 204, `(got ${pre.status})`)
    check(
      'preflight echoes the exact allowed origin',
      pre.headers.get('access-control-allow-origin') === 'https://localhost'
    )
    const evil = await fetch(`${base}/api/health`, { headers: { origin: 'https://evil.example' } })
    check('unlisted origin gets no Access-Control-Allow-Origin', !evil.headers.get('access-control-allow-origin'))
    const evilPre = await fetch(`${base}/api/increments`, {
      method: 'OPTIONS',
      headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' }
    })
    check('preflight from unlisted origin → 403', evilPre.status === 403, `(got ${evilPre.status})`)
    const get = await fetch(`${base}/api/health`, { headers: { origin: 'https://localhost' } })
    check('allowed origin receives the header on normal requests', get.headers.get('access-control-allow-origin') === 'https://localhost')
    const none = await fetch(`${base}/api/health`)
    check('same-origin request (no Origin) works unchanged', none.status === 200)
  } finally {
    child.kill('SIGTERM')
    await new Promise((r) => child.once('exit', r).once('error', r))
    fs.rmSync(tmp, { recursive: true, force: true })
  }

  console.log(`\n${passed} passed, ${failed} failed\n`)
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((err) => {
  console.error('✗ configuration test could not run:', err)
  process.exit(1)
})
