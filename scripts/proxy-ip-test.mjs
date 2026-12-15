#!/usr/bin/env node
import { test } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { once } from 'node:events'
import { cloudflareClientIp, configureTrustProxy, expressClientIp } from '../server/lib/clientIp.js'

async function withAddressApp(trustProxy, run) {
  const app = express()
  configureTrustProxy(app, trustProxy)
  app.get('/ip', (req, res) => res.json({ ip: expressClientIp(req) }))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    await run(`http://127.0.0.1:${address.port}`)
  } finally {
    server.close()
    await once(server, 'close')
  }
}

test('Cloudflare Worker IP trusts CF-Connecting-IP, never X-Forwarded-For', () => {
  assert.equal(cloudflareClientIp(new Headers({
    'cf-connecting-ip': '198.51.100.7',
    'x-forwarded-for': '203.0.113.99'
  })), '198.51.100.7')
  assert.equal(cloudflareClientIp(new Headers({
    'x-forwarded-for': '203.0.113.99'
  })), 'unknown')
})

test('Express ignores spoofed X-Forwarded-For unless explicit proxy trust is configured', async () => {
  await withAddressApp('', async (url) => {
    const response = await fetch(`${url}/ip`, { headers: { 'x-forwarded-for': '203.0.113.77' } })
    const { ip } = await response.json()
    assert.match(ip, /^(?:127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/)
    assert.notEqual(ip, '203.0.113.77')
  })
})

test('Express can trust a declared proxy network and rejects blanket/hop-count trust', async () => {
  await withAddressApp('loopback', async (url) => {
    const response = await fetch(`${url}/ip`, { headers: { 'x-forwarded-for': '198.51.100.42' } })
    assert.equal((await response.json()).ip, '198.51.100.42')
  })
  const app = express()
  assert.throws(() => configureTrustProxy(app, 'true'), /explicit comma-separated list/)
  assert.throws(() => configureTrustProxy(app, '1'), /explicit comma-separated list/)
  assert.throws(() => configureTrustProxy(app, 'not-a-proxy-network'), /invalid IP address/)
})
