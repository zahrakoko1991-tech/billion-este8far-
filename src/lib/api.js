// Thin typed-by-convention API client. Same-origin only (no CORS knobs).
// Errors carry `.status` so the sync layer can distinguish retryable
// (network / timeout / 408 / 429 / 5xx) from permanent (4xx validation)
// failures. A request that never gets an answer has no `.status`.

// Tunable so tests can exercise timeouts quickly; production keeps 15 s.
export const apiConfig = { timeoutMs: 15_000 }

async function request(path, opts = {}) {
  // Without a timeout a half-open connection (proxy waiting on a dead
  // upstream) would hang the sync loop forever. Abort → retryable error.
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), apiConfig.timeoutMs)
  let res
  try {
    res = await fetch(path, {
      ...opts,
      signal: controller.signal,
      headers: opts.body ? { 'content-type': 'application/json' } : undefined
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

  exportUrl: (userId) => `/api/export?userId=${encodeURIComponent(userId)}`
}
