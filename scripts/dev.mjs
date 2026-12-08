#!/usr/bin/env node
// Dev orchestrator: runs the API server (:8787) and Vite (:5173) together.
// Usage: npm run dev  → open http://localhost:5173
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const children = []

function run(name, cmd, args, extraEnv = {}) {
  const child = spawn(cmd, args, {
    cwd: ROOT,
    env: { ...process.env, ...extraEnv },
    stdio: ['ignore', 'inherit', 'inherit']
  })
  child.on('exit', (code) => {
    console.log(`[dev] ${name} exited (${code ?? 'signal'}) — shutting down peers`)
    shutdown()
  })
  children.push(child)
  return child
}

function shutdown() {
  for (const c of children) {
    if (!c.killed) c.kill('SIGTERM')
  }
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

run('api', process.execPath, ['server/index.js'], { PORT: '8787' })
run('web', process.execPath, ['node_modules/vite/bin/vite.js'], {})
console.log('[dev] API → http://localhost:8787   Web → http://localhost:5173')
