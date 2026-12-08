// Runtime API base resolution.
//
// - Web (same-origin deploy): '' → all requests go to the origin that
//   served the app (works behind any reverse proxy, no CORS).
// - Android / Capacitor WebView: relative '/api/...' would resolve inside
//   the capacitor:// or https://localhost scheme and fail, so we default
//   to the Android emulator's host-loopback (10.0.2.2) and allow overrides:
//     · build-time:  VITE_API_BASE=http://192.168.1.10:8787 npm run build
//     · runtime:     localStorage.setItem('ri_api_base', 'http://…:8787')
// - Never hardcode a production hostname — deployment-agnostic by design.

function normalize(base) {
  return String(base || '').replace(/\/+$/, '')
}

function detectApiBase() {
  try {
    const stored = normalize(localStorage.getItem('ri_api_base'))
    if (stored) return stored
  } catch {
    /* storage blocked — fall through */
  }
  if (import.meta.env.VITE_API_BASE) return normalize(import.meta.env.VITE_API_BASE)

  const isCapacitor =
    typeof window !== 'undefined' &&
    (window.Capacitor !== undefined || window.location.protocol === 'capacitor:')
  if (isCapacitor) return 'http://10.0.2.2:8787' // Android emulator → host machine
  return ''
}

export const API_BASE = detectApiBase()
