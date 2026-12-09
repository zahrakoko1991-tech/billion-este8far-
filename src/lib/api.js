// Thin typed-by-convention API client. Errors carry `.status` so the sync
// layer can distinguish retryable (network / timeout / 408 / 429 / 5xx) from
// permanent (4xx validation) failures. A request that never gets an answer
// has no `.status`.
//
// The base URL is explicit: VITE_API_BASE at build time (see apiBase.js).
// Empty means same-origin.
import { resolveApiBase } from './apiBase.js'

export const API_BASE = resolveApiBase(
  (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_API_BASE) || ''
)

// Tunable so tests can exercise timeouts quickly; production keeps 15 s.
export const apiConfig = { timeoutMs: 15_000 }

// ── session (bearer token) ─────────────────────────────────────
// The token is set by the app state after sign-in. When the server refuses a
// token (expired, revoked, signed out elsewhere), onAuthLost is called so the
// app can drop the session and show the sign-in screen.
let authToken = null
let authLostHandler = null
export function setAuthToken(token) {
  authToken = token || null
}
export function onAuthLost(fn) {
  authLostHandler = fn
}
// These answer 401 for reasons other than a dead session (wrong password,
// wrong current password), so they must not drop the session.
const KEEP_SESSION_ON_401 = ['/api/auth/login', '/api/auth/register', '/api/auth/change-password']

function authHeaders(base = {}) {
  return authToken ? { ...base, authorization: `Bearer ${authToken}` } : base
}

export async function request(path, opts = {}) {
  // Without a timeout a half-open connection (proxy waiting on a dead
  // upstream) would hang the sync loop forever. Abort → retryable error.
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), apiConfig.timeoutMs)
  let res
  try {
    res = await fetch(API_BASE + path, {
      ...opts,
      signal: controller.signal,
      headers: authHeaders(opts.body ? { 'content-type': 'application/json' } : {})
    })
  } catch (cause) {
    const err = new Error('Could not reach the server')
    err.cause = cause
    throw err // no .status → treated as retryable network failure
  } finally {
    clearTimeout(timer)
  }
  const body = await res.json().catch(() => null)
  if (!res.ok) {
    if (res.status === 401 && authToken && !KEEP_SESSION_ON_401.includes(path.split('?')[0])) {
      authLostHandler?.()
    }
    const err = new Error(body?.error || `Request failed (${res.status})`)
    err.status = res.status
    throw err
  }
  return body
}

export const api = {
  bootstrap: (userId) => request(`/api/bootstrap?userId=${encodeURIComponent(userId)}`),

  increments: (userId, items) =>
    request('/api/increments', {
      method: 'POST',
      body: JSON.stringify({ userId, items })
    }),

  stats: (userId) => request(`/api/stats?userId=${encodeURIComponent(userId)}`),
  achievements: (userId) =>
    request(`/api/achievements?userId=${encodeURIComponent(userId)}`),
  community: () => request('/api/community'),

  saveProfile: (userId, profile) =>
    request(`/api/profile?userId=${encodeURIComponent(userId)}`, {
      method: 'PUT',
      body: JSON.stringify(profile)
    }),

  saveSettings: (userId, prefs) =>
    request(`/api/settings?userId=${encodeURIComponent(userId)}`, {
      method: 'PUT',
      body: JSON.stringify({ prefs })
    }),

  createGroup: (userId, name, goal) =>
    request(`/api/groups?userId=${encodeURIComponent(userId)}`, {
      method: 'POST',
      body: JSON.stringify({ name, goal })
    }),

  joinGroup: (userId, code) =>
    request(`/api/groups/join?userId=${encodeURIComponent(userId)}`, {
      method: 'POST',
      body: JSON.stringify({ code })
    }),

  group: (userId, id) =>
    request(`/api/groups/${encodeURIComponent(id)}?userId=${encodeURIComponent(userId)}`),

  leaveGroup: (userId, id) =>
    request(`/api/groups/${encodeURIComponent(id)}/leave?userId=${encodeURIComponent(userId)}`, {
      method: 'POST',
      body: '{}'
    }),

  exportUrl: (userId) => `${API_BASE}/api/export?userId=${encodeURIComponent(userId)}`,

  /** Authenticated export download (the bare URL cannot carry the bearer token). */
  exportFetch: (userId) =>
    fetch(api.exportUrl(userId), { headers: authHeaders() }),

  // ── accounts ─────────────────────────────────────────────────
  register: (email, password, userId) =>
    request('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password, userId })
    }),
  login: (email, password) =>
    request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password })
    }),
  logout: () => request('/api/auth/logout', { method: 'POST', body: '{}' }),
  logoutAll: () => request('/api/auth/logout-all', { method: 'POST', body: '{}' }),
  me: () => request('/api/auth/me'),
  changePassword: (currentPassword, newPassword) =>
    request('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword })
    })
}
