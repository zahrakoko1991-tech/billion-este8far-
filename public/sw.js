/* BILLION ESTE8FAR — service worker
 *
 * Strategy:
 *  - App shell (html/js/css/fonts/icon): precache on install, cache-first
 *    with background refresh (stale-while-revalidate) → instant offline start.
 *  - Navigation requests: network-first with cached index.html fallback →
 *    always loads the newest shell when online, works fully offline.
 *  - API GETs: network-first with cache fallback, but NEVER cached on
 *    mutation verbs, so a stale total can never overwrite a fresh one.
 *    Offline API reads are flagged by the client via navigator.onLine.
 *  - POST /api/increments is never cached — the client's IndexedDB queue
 *    owns durability; the service worker only handles read availability.
 */

const VERSION = 'royal-istighfar-v1'
const SHELL_CACHE = `${VERSION}-shell`
const API_CACHE = `${VERSION}-api`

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
            .filter((k) => k.startsWith('royal-istighfar-') && ![SHELL_CACHE, API_CACHE].includes(k))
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

  // API reads: network-first, fallback to cache when offline.
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone()
            caches.open(API_CACHE).then((c) => c.put(request, copy)).catch(() => {})
          }
          return res
        })
        .catch(() => caches.match(request))
    )
    return
  }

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
