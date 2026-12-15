#!/usr/bin/env node
// Isolated API integration run. Uses only a freshly created temporary DB,
// exercises HTTP routes, restarts Express against that same DB to verify
// persistence, then removes only the test-owned temporary directory.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'billion-este8far-test-'))
const dbFile = path.join(tempDir, 'test.sqlite')
const portServer = net.createServer()
await new Promise((resolve, reject) => {
  portServer.once('error', reject)
  portServer.listen(0, '127.0.0.1', resolve)
})
const port = portServer.address().port
await new Promise((resolve) => portServer.close(resolve))
const base = `http://127.0.0.1:${port}`
const env = { ...process.env, DB_FILE: dbFile, DATA_DIR: tempDir, PORT: String(port) }
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let server
let verify
let result = 1

function startServer() {
  return spawn(process.execPath, ['server/index.js'], { cwd: root, env, stdio: 'inherit' })
}

async function stopServer(child) {
  if (!child || child.exitCode !== null) return
  child.kill('SIGTERM')
  await new Promise((resolve) => {
    child.once('exit', resolve)
    setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL')
    }, 3000).unref()
  })
}

async function waitForHealth(child) {
  const url = `${base}/api/health`
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error('API server exited before becoming healthy')
    try {
      const response = await fetch(url)
      if (response.ok && (await response.json()).db === 'ok') return
    } catch {
      // Server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error('API server did not become healthy within 10 seconds')
}

try {
  server = startServer()
  await waitForHealth(server)
  verify = spawn(process.execPath, ['scripts/verify.mjs'], {
    cwd: root,
    env: { ...env, API_BASE: base },
    stdio: 'inherit'
  })
  result = await new Promise((resolve, reject) => {
    verify.once('error', reject)
    verify.once('exit', (code) => resolve(code ?? 1))
  })

  if (result === 0) {
    const durableUser = `restart-test-${Date.now().toString(36)}`
    const registration = await fetch(`${base}/api/auth/register`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: `${durableUser}@example.com`, password: 'restart-password-8', userId: durableUser })
    })
    const account = await registration.json()
    if (!registration.ok || !account.token) throw new Error('Could not create persistence-test account')
    const write = await fetch(`${base}/api/increments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${account.token}` },
      body: JSON.stringify({ items: [{ id: randomUUID(), amount: 17, source: 'counter', createdAt: Date.now() }] })
    })
    if (!write.ok || (await write.json()).lifetime !== 17) throw new Error('Could not prepare persistence assertion')

    await stopServer(server)
    server = startServer()
    await waitForHealth(server)
    const read = await fetch(`${base}/api/stats`, { headers: { authorization: `Bearer ${account.token}` } })
    const stats = await read.json()
    if (!read.ok || stats.lifetime !== 17) throw new Error('SQLite data did not survive an API process restart')
    console.log('  ✓ SQLite migration rerun and persisted transaction survives process restart')
  }
} catch (error) {
  console.error(`[test-api] ${error.message}`)
  result = 1
} finally {
  if (verify && verify.exitCode === null) verify.kill('SIGTERM')
  await stopServer(server)
  await fs.rm(tempDir, { recursive: true, force: true })
}

process.exitCode = result
