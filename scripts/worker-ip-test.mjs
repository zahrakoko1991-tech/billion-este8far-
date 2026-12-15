#!/usr/bin/env node
// Black-box Worker test for CF-Connecting-IP precedence and XFF spoofing.
const BASE = process.env.API_BASE || 'http://127.0.0.1:8801'
let passed = 0
let failed = 0
function check(name, condition, detail = '') {
  if (condition) {
    passed++
    console.log(`  ✓ ${name}`)
  } else {
    failed++
    console.error(`  ✗ ${name}${detail ? `: ${detail}` : ''}`)
  }
}
async function call(method, path, { ip, xff, token, body } = {}) {
  const headers = {}
  if (ip) headers['cf-connecting-ip'] = ip
  if (xff) headers['x-forwarded-for'] = xff
  if (token) headers.authorization = `Bearer ${token}`
  if (body !== undefined) headers['content-type'] = 'application/json'
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  return { status: response.status, json: await response.json().catch(() => null) }
}

// Register limiter: 20 attempts/IP/minute. Varying a forged XFF must not let
// requests escape the bucket selected from CF-Connecting-IP.
const sharedIp = '192.0.2.40'
const authResults = []
for (let i = 0; i < 20; i++) {
  authResults.push(await call('POST', '/api/auth/register', {
    ip: sharedIp,
    xff: `198.51.100.${i + 1}`,
    body: { email: 'not-an-email', password: 'invalid' }
  }))
}
const authThrottled = await call('POST', '/api/auth/register', {
  ip: sharedIp,
  xff: '203.0.113.250',
  body: { email: 'not-an-email', password: 'invalid' }
})
check('register IP budget still throttles when X-Forwarded-For is varied/spoofed',
  authResults.every((r) => r.status === 400) && authThrottled.status === 429,
  `statuses=${authResults.map((r) => r.status).join(',')}, next=${authThrottled.status}`)

const users = []
for (let i = 0; i < 7; i++) {
  const r = await call('POST', '/api/auth/register', {
    ip: `198.51.100.${i + 10}`,
    xff: '203.0.113.77',
    body: {
      email: `proxy-ip-${crypto.randomUUID()}@example.test`,
      password: 'proxy-ip-password-8',
      userId: `untrusted-${crypto.randomUUID()}`
    }
  })
  if (r.status !== 201 || !r.json?.token) throw new Error(`test account ${i + 1} registration failed (${r.status})`)
  users.push(r.json)
}

// Per-account budget is 19 failed guesses/minute, independent of client IDs.
const probeCode = crypto.randomUUID().replaceAll('-', '').slice(0, 6).toUpperCase()
const perUser = []
for (let i = 0; i < 19; i++) {
  perUser.push(await call('POST', '/api/groups/join', {
    ip: `192.0.2.${100 + i}`,
    xff: '203.0.113.88',
    token: users[0].token,
    body: { code: probeCode }
  }))
}
const perUserThrottled = await call('POST', '/api/groups/join', {
  ip: '192.0.2.119', xff: '203.0.113.88', token: users[0].token, body: { code: probeCode }
})
check('invalid group-code attempts have a 19/minute per-account cap',
  perUser.every((r) => r.status === 404) && perUserThrottled.status === 429,
  `last=${perUser.at(-1)?.status}, next=${perUserThrottled.status}`)

// Network budget is 100/minute across accounts. Each account stays under its
// per-account cap. Unique forged XFF values must not evade the shared CF IP cap.
const networkIp = '192.0.2.220'
const networkResults = []
for (let i = 0; i < 100; i++) {
  const user = users[1 + (i % 6)]
  networkResults.push(await call('POST', '/api/groups/join', {
    ip: networkIp,
    xff: `203.0.${Math.floor(i / 250)}.${(i % 250) + 1}`,
    token: user.token,
    body: { code: probeCode }
  }))
}
const networkThrottled = await call('POST', '/api/groups/join', {
  ip: networkIp,
  xff: '203.0.113.251',
  token: users[1].token,
  body: { code: probeCode }
})
check('group-code network cap is 100/minute across accounts and ignores spoofed XFF',
  networkResults.every((r) => r.status === 404) && networkThrottled.status === 429,
  `first non-404=${networkResults.findIndex((r) => r.status !== 404)}, next=${networkThrottled.status}`)

// Same XFF, a new authoritative CF address, and an account below its own cap:
// should receive a miss, not inherit the exhausted prior network bucket.
const newNetwork = await call('POST', '/api/groups/join', {
  ip: '192.0.2.221',
  xff: '203.0.113.251',
  token: users[6].token,
  body: { code: probeCode }
})
check('a new CF-Connecting-IP gets a distinct network bucket despite reused XFF', newNetwork.status === 404, `status=${newNetwork.status}`)

console.log(`\nWorker IP/rate-limit checks: ${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
