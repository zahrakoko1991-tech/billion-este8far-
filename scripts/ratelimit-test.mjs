#!/usr/bin/env node
// Rate-limiter tests: fixed-window counting, expiry, sweeping, and the
// 50,000-entry hard cap. Runs the REAL module (server/lib/rateLimit.js) with
// an injected clock, so time can be moved forward deterministically.
// Usage: npm run test:ratelimit
import { createRateLimiter } from '../server/lib/rateLimit.js'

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

function clock(start = 1_000_000) {
  let t = start
  return { now: () => t, advance: (ms) => { t += ms }, set: (v) => { t = v } }
}

console.log('\nA. Counting and window')
{
  const c = clock()
  const rl = createRateLimiter({ windowMs: 60_000, max: 10, maxBuckets: 100, now: c.now })
  check('first hit within the limit is allowed', rl.hit('u1', 5) === true)
  check('hits accumulate to the limit', rl.hit('u1', 5) === true) // 10 total
  check('one item over the limit is rejected', rl.hit('u1', 1) === false)
  check('other users are unaffected', rl.hit('u2', 10) === true)
  c.advance(60_001)
  check('the window resets after windowMs', rl.hit('u1', 10) === true)
  check('a single batch above max is rejected', createRateLimiter({ max: 3, now: c.now }).hit('x', 4) === false)
}

console.log('\nB. Expiration pruning')
{
  const c = clock()
  const rl = createRateLimiter({ windowMs: 60_000, max: 100, maxBuckets: 50_000, now: c.now })
  for (let i = 0; i < 1000; i++) rl.hit(`old-${i}`, 1)
  c.advance(30_000)
  for (let i = 0; i < 200; i++) rl.hit(`fresh-${i}`, 1)
  c.advance(31_000) // old windows are now 61 s old; fresh ones are 31 s old
  const removed = rl.sweep()
  check('sweep removes exactly the expired windows', removed === 1000, `removed=${removed}`)
  check('sweep keeps the live windows', rl.size() === 200)
  check('a live window is not removed early', rl.has('fresh-0') && !rl.has('old-0'))
  c.advance(31_000)
  check('a later sweep removes the rest', rl.sweep() === 200 && rl.size() === 0)
}
{
  // Nothing expires -> sweep is a no-op and cheap.
  const c = clock()
  const rl = createRateLimiter({ windowMs: 60_000, now: c.now })
  for (let i = 0; i < 50; i++) rl.hit(`k${i}`, 1)
  check('sweep with nothing expired removes nothing', rl.sweep() === 0 && rl.size() === 50)
}
{
  // An expired key that is hit again restarts its window and moves to the end.
  const c = clock()
  const rl = createRateLimiter({ windowMs: 60_000, max: 5, maxBuckets: 3, now: c.now })
  rl.hit('a', 1)
  c.advance(10_000)
  rl.hit('b', 1)
  c.advance(55_000) // 'a' is 65 s old (expired), 'b' is 55 s old (live)
  check('expired key counts from zero on return', rl.hit('a', 5) === true && rl.get('a').count === 5)
  check('restarted key moves to the end (newest)', JSON.stringify(rl.keys()) === JSON.stringify(['b', 'a']), JSON.stringify(rl.keys()))
}

console.log('\nC. Hard cap (50,000 entries)')
{
  const c = clock()
  const CAP = 50_000
  const rl = createRateLimiter({ windowMs: 60_000, max: 3000, maxBuckets: CAP, now: c.now })
  let maxSeen = 0
  // 120,000 distinct users inside one window: the map must never exceed the cap.
  for (let i = 0; i < 120_000; i++) {
    rl.hit(`user-${i}`, 1)
    if (rl.size() > maxSeen) maxSeen = rl.size()
  }
  check(`size never exceeds the cap of ${CAP} (peak ${maxSeen})`, maxSeen <= CAP && rl.size() === CAP, `size=${rl.size()}`)
  check('the oldest entries were evicted first', !rl.has('user-0') && !rl.has('user-69999'))
  check('the newest entries are retained', rl.has('user-119999') && rl.has('user-70000'))
  check('an evicted user restarts at zero (documented trade-off)', rl.hit('user-0', 1) === true && rl.get('user-0').count === 1)
}
{
  // Cap + expiry together: when entries are expired, they are freed before live ones are evicted.
  const c = clock()
  const CAP = 1000
  const rl = createRateLimiter({ windowMs: 60_000, max: 10, maxBuckets: CAP, now: c.now })
  for (let i = 0; i < CAP; i++) rl.hit(`old-${i}`, 1)
  c.advance(61_000)
  for (let i = 0; i < CAP; i++) rl.hit(`new-${i}`, 1)
  check('expired entries are reclaimed before any live entry', rl.size() === CAP && rl.has('new-0') && !rl.has('old-0'))
  check('the cap holds with mixed expired and live entries', rl.size() <= CAP)
}
{
  // Small cap: a live user that is still inside its window keeps counting while others churn.
  const c = clock()
  const rl = createRateLimiter({ windowMs: 60_000, max: 3, maxBuckets: 4, now: c.now })
  rl.hit('heavy', 3) // at the limit
  for (let i = 0; i < 3; i++) rl.hit(`churn-${i}`, 1) // map now full (4 entries)
  check('a live user at the limit is still limited while the map is full', rl.hit('heavy', 1) === false)
}
{
  // Memory bound holds even when every hit is a new key with a window that never expires.
  const c = clock()
  const rl = createRateLimiter({ windowMs: 60_000, maxBuckets: 500, now: c.now })
  for (let i = 0; i < 20_000; i++) rl.hit(`k${i}`, 1)
  check('bounded memory under a flood of distinct keys', rl.size() === 500)
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
