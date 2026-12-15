/* BILLION ESTE8FAR — service worker
 *
 * Strategy:
 *  - App shell (html/js/css/fonts/icon): precache on install, cache-first
 *    with background refresh (stale-while-revalidate) → instant offline start.
 *  - Navigation requests: network-first with cached index.html fallback →
 *    always loads the newest shell when online, works fully offline.
 *  - API requests are never persisted in Cache API: authenticated reads may
 *    contain account-specific data and must not survive logout/account switch.
 *    Offline state and pending writes are owned by app memory/IndexedDB.
 */

const VERSION = 'billion-este8far-v2'
const SHELL_CACHE = `${VERSION}-shell`
const APP_CACHE_PREFIXES = ['royal-istighfar-', 'billion-este8far-']

const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon.svg'
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_ASSETS).catch(() => undefined))
      .then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => APP_CACHE_PREFIXES.some((prefix) => k.startsWith(prefix)) && k !== SHELL_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return // mutations are handled by IndexedDB queue

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return // let cross-origin (fonts) pass through

  // Navigations: network-first, offline → cached shell.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone()
          caches.open(SHELL_CACHE).then((c) => c.put('/index.html', copy)).catch(() => {})
          return res
        })
        .catch(() => caches.match('/index.html').then((r) => r || Response.error()))
    )
    return
  }

  // Account-scoped API responses are private. Let the browser send them
  // directly to the network; never put them in Cache API across sign-outs.
  // IndexedDB owns offline contributions, and callers handle offline reads.
  if (url.pathname.startsWith('/api/')) return

  // Static assets: cache-first, refresh in background.
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone()
            caches.open(SHELL_CACHE).then((c) => c.put(request, copy)).catch(() => {})
          }
          return res
        })
        .catch(() => cached)
      return cached || network
    })
  )
})
