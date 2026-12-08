import { API_BASE } from './config'

// Thin typed-by-convention API client. Errors carry `.status` so the sync
// layer can distinguish retryable (network/429/5xx) from permanent (4xx
// validation) failures. API_BASE is '' for same-origin web deploys and an
// explicit origin inside the Android WebView (see config.js).
async function request(path, opts = {}) {
  const res = await fetch(API_BASE + path, {
    ...opts,
    headers: opts.body ? { 'content-type': 'application/json' } : undefined
  })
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

  exportUrl: (userId) => `${API_BASE}/api/export?userId=${encodeURIComponent(userId)}`
}
