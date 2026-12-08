// Runtime API base resolution.
//
// Priority:
//   1. localStorage 'ri_api_base'      — runtime override (power users)
//   2. VITE_API_BASE                   — build-time override (own deployment)
//   3. Production default (Capacitor)  — the PUBLISHED HTTPS server, so the
//      Android APK talks to the real backend, NOT the emulator loopback.
//   4. '' (same-origin)                — web/PWA served by the same host
//
// The published endpoint below is the HTTPS origin this app is deployed on
// (UI + API share one origin). For your own deployment, rebuild with:
//   VITE_API_BASE=https://api.your-domain.example npm run build
// Emulator / LAN development over plain HTTP:
//   VITE_API_BASE=http://10.0.2.2:8787 npm run build   (emulator)
//   VITE_API_BASE=http://192.168.x.x:8787 npm run build (LAN device)
//   (also requires android.allowMixedContent=true — see README)

/** Published HTTPS server for this deployment (UI + API, one origin). */
export const PRODUCTION_API_BASE = 'https://8787-ic9ihv6rcitpq7fihng03.e2b.app'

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
  if (isCapacitor) return PRODUCTION_API_BASE
  return '' // same-origin web/PWA
}

export const API_BASE = detectApiBase()
