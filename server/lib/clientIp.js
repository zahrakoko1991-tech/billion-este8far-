// IP attribution shared by Express and the Cloudflare Worker adapter.
// Express is fail-closed by default: req.ip is the socket peer unless the
// operator explicitly configures trusted proxy networks via TRUST_PROXY.
export function configureTrustProxy(app, raw = process.env.TRUST_PROXY) {
  // The Worker uses its explicit CF-Connecting-IP adapter and an Express-like
  // shim without settings; proxy trust applies only to a real Express app.
  if (typeof app?.set !== 'function') return false
  const value = String(raw ?? '').trim()
  if (!value) {
    app.set('trust proxy', false)
    return false
  }

  const networks = value.split(',').map((part) => part.trim()).filter(Boolean)
  if (!networks.length || networks.some((part) => /^(?:true|false|\d+)$/i.test(part))) {
    throw new Error('TRUST_PROXY must be an explicit comma-separated list of proxy IPs/CIDRs or Express network aliases; booleans and hop counts are not accepted')
  }
  // Express compiles this allowlist to its proxy-addr trust function. Invalid
  // IP/CIDR entries throw here during startup, rather than at first request.
  app.set('trust proxy', networks)
  return networks
}

export function expressClientIp(req) {
  return String(req.ip || req.socket?.remoteAddress || 'unknown')
}

// Cloudflare controls CF-Connecting-IP at its edge. Never fall back to the
// client-controlled X-Forwarded-For header; absent/empty means unknown.
export function cloudflareClientIp(headers) {
  const value = headers?.get?.('cf-connecting-ip')
  return typeof value === 'string' && value.trim() ? value.trim() : 'unknown'
}
