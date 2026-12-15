// Explicit, validated API base URL.
//
// Build-time setting: VITE_API_BASE
//   unset / empty        → same-origin (web app served by the API server)
//   https://api.example  → production API on another origin (e.g. the Android app)
//
// Rules (enforced at build time by vite.config.js, and by the tests):
//   - must be an absolute https:// URL, except local development hosts
//   - must not be a sandbox preview host (*.e2b.app): never ship a sandbox URL
//   - no path, query, or credentials: the API lives at the origin root
//
// Pure module: no DOM, no import.meta. Safe to import from vite.config.js and Node.

const LOCAL_DEV_HOSTS = new Set(['localhost', '127.0.0.1', '10.0.2.2'])

export function resolveApiBase(raw) {
  const value = String(raw ?? '').trim()
  if (!value) return ''

  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error(`VITE_API_BASE is not a valid absolute URL: "${value}"`)
  }

  if (url.hostname.endsWith('.e2b.app')) {
    throw new Error(
      `VITE_API_BASE points at an E2B sandbox preview (${url.hostname}). ` +
        'Use the real production API origin instead.'
    )
  }
  const localHttp = url.protocol === 'http:' && LOCAL_DEV_HOSTS.has(url.hostname)
  if (url.protocol !== 'https:' && !localHttp) {
    throw new Error(`VITE_API_BASE must use https:// (got "${url.protocol}//${url.hostname}")`)
  }
  if (url.username || url.password || url.search || url.hash || (url.pathname && url.pathname !== '/')) {
    throw new Error('VITE_API_BASE must be an origin only (no path, query, or credentials)')
  }
  return url.origin
}
