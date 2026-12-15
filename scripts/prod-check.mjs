#!/usr/bin/env node
// Read-only production check. Sends GET requests only: it never writes.
//
// Usage:
//   npm run prod:check -- --url https://api.example.org
//   npm run prod:check -- --url https://api.example.org --user ri-xxxxxxxx
//
// Checks: HTTPS origin (localhost allowed for rehearsal), NOT an E2B sandbox
// preview, /api/health reports db:"ok", /api/community returns totals.
// With --user: reports that device's server-side totals (for reconciling the
// device's pending queue against what the server already holds).
// Exit code 0 only if every check passes.

const args = process.argv.slice(2)
const flag = (name) => {
  const i = args.indexOf(name)
  return i === -1 ? null : args[i + 1] ?? null
}
const url = flag('--url')
const user = flag('--user')
const allowSandbox = args.includes('--allow-sandbox')

let failed = 0
const ok = (msg) => console.log(`  ✓ ${msg}`)
const bad = (msg) => {
  failed++
  console.error(`  ✗ ${msg}`)
}

async function main() {
  console.log('\nROYAL ISTIGHFAR production check (read-only)\n')
  if (!url) {
    console.error('Usage: npm run prod:check -- --url https://<host> [--user <device-id>]')
    process.exit(2)
  }

  let base
  try {
    base = new URL(url)
  } catch {
    console.error(`✗ not a valid URL: ${url}`)
    process.exit(2)
  }
  const local = ['localhost', '127.0.0.1'].includes(base.hostname)
  if (base.protocol !== 'https:' && !local) bad('origin must use https://')
  else ok(`origin uses ${base.protocol}//`)

  if (base.hostname.endsWith('.e2b.app')) {
    if (allowSandbox) console.log('  ! E2B sandbox preview host (allowed by --allow-sandbox; NOT production)')
    else bad(`${base.hostname} is an E2B sandbox preview, not a production host`)
  } else ok('host is not an E2B sandbox preview')

  const origin = base.origin
  let health
  try {
    const r = await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(15_000) })
    health = await r.json().catch(() => null)
    if (r.status === 200 && health?.ok === true && health?.db === 'ok') {
      ok(`/api/health 200, db ok (uptime ${health.uptimeSec ?? '?'} s)`)
    } else {
      bad(`/api/health returned HTTP ${r.status} ${JSON.stringify(health)}`)
    }
  } catch (err) {
    bad(`/api/health unreachable: ${err.message}`)
  }

  try {
    const r = await fetch(`${origin}/api/community`, { signal: AbortSignal.timeout(15_000) })
    const c = await r.json().catch(() => null)
    if (r.status === 200 && typeof c?.total === 'number') {
      ok(`/api/community 200: total=${c.total} contributors=${c.contributors} goal=${c.goal}`)
    } else {
      bad(`/api/community returned HTTP ${r.status}`)
    }
  } catch (err) {
    bad(`/api/community unreachable: ${err.message}`)
  }

  if (user) {
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(user)) {
      bad('--user is not a valid device id')
    } else {
      try {
        const r = await fetch(`${origin}/api/stats?userId=${encodeURIComponent(user)}`, {
          signal: AbortSignal.timeout(15_000)
        })
        const s = await r.json().catch(() => null)
        if (r.status === 200) {
          console.log(
            `  • device ${user}: server lifetime=${s.lifetime} today=${s.daily} (this excludes anything still queued on the device)`
          )
        } else {
          bad(`/api/stats for device returned HTTP ${r.status}`)
        }
      } catch (err) {
        bad(`/api/stats unreachable: ${err.message}`)
      }
    }
  }

  console.log(`\n${failed === 0 ? 'PASS' : 'FAIL'}: ${failed} failed check(s)\n`)
  process.exit(failed === 0 ? 0 : 1)
}

main()
