// API client for friends, blocks and groups. Every call goes through the same
// request() as the rest of the app, so timeouts, bearer tokens and the
// "session lost" handling all apply. The server decides every permission;
// the UI only hides controls the user cannot use.
import { request } from './api'

const enc = encodeURIComponent
const json = (body) => JSON.stringify(body ?? {})
const withUser = (userId) => `?userId=${enc(userId)}`

export const socialApi = {
  overview: () => request('/api/social'),
  rotateCode: () => request('/api/social/friend-code/rotate', { method: 'POST', body: '{}' }),
  sendRequest: (code) => request('/api/friends/requests', { method: 'POST', body: json({ code }) }),
  accept: (userId) => request(`/api/friends/requests/${enc(userId)}/accept`, { method: 'POST', body: '{}' }),
  decline: (userId) => request(`/api/friends/requests/${enc(userId)}/decline`, { method: 'POST', body: '{}' }),
  cancelRequest: (userId) => request(`/api/friends/requests/${enc(userId)}`, { method: 'DELETE' }),
  unfriend: (userId) => request(`/api/friends/${enc(userId)}`, { method: 'DELETE' }),
  block: (userId) => request('/api/blocks', { method: 'POST', body: json({ userId }) }),
  unblock: (userId) => request(`/api/blocks/${enc(userId)}`, { method: 'DELETE' }),
  myInvitations: () => request('/api/invitations'),
  answerInvitation: (id, decision) =>
    request(`/api/invitations/${enc(id)}/${decision}`, { method: 'POST', body: '{}' })
}

export const groupApi = {
  list: (u) => request(`/api/groups${withUser(u)}`),
  discover: (u) => request(`/api/groups/discover${withUser(u)}`),
  create: (u, body) => request(`/api/groups${withUser(u)}`, { method: 'POST', body: json(body) }),
  get: (u, id) => request(`/api/groups/${enc(id)}${withUser(u)}`),
  update: (u, id, body) => request(`/api/groups/${enc(id)}${withUser(u)}`, { method: 'PATCH', body: json(body) }),
  remove: (u, id) => request(`/api/groups/${enc(id)}${withUser(u)}`, { method: 'DELETE' }),
  joinByCode: (u, code) => request(`/api/groups/join${withUser(u)}`, { method: 'POST', body: json({ code }) }),
  joinById: (u, id) => request(`/api/groups/${enc(id)}/join${withUser(u)}`, { method: 'POST', body: '{}' }),
  leave: (u, id) => request(`/api/groups/${enc(id)}/leave${withUser(u)}`, { method: 'POST', body: '{}' }),
  members: (u, id) => request(`/api/groups/${enc(id)}/members${withUser(u)}`),
  activity: (u, id) => request(`/api/groups/${enc(id)}/activity${withUser(u)}`),
  stats: (u, id) => request(`/api/groups/${enc(id)}/stats${withUser(u)}`),
  rotateCode: (u, id) => request(`/api/groups/${enc(id)}/invite-code/rotate${withUser(u)}`, { method: 'POST', body: '{}' }),
  setRole: (u, id, memberId, role) =>
    request(`/api/groups/${enc(id)}/members/${enc(memberId)}/role${withUser(u)}`, { method: 'PUT', body: json({ role }) }),
  transfer: (u, id, targetUserId) =>
    request(`/api/groups/${enc(id)}/transfer${withUser(u)}`, { method: 'POST', body: json({ targetUserId }) }),
  removeMember: (u, id, memberId) =>
    request(`/api/groups/${enc(id)}/members/${enc(memberId)}${withUser(u)}`, { method: 'DELETE' }),
  requests: (u, id) => request(`/api/groups/${enc(id)}/requests${withUser(u)}`),
  decideRequest: (u, id, requestId, approve) =>
    request(`/api/groups/${enc(id)}/requests/${enc(requestId)}/decision${withUser(u)}`, {
      method: 'POST',
      body: json({ approve })
    }),
  cancelMyRequest: (u, id) => request(`/api/groups/${enc(id)}/requests/mine${withUser(u)}`, { method: 'DELETE' }),
  invitations: (u, id) => request(`/api/groups/${enc(id)}/invitations${withUser(u)}`),
  invite: (u, id, targetUserId) =>
    request(`/api/groups/${enc(id)}/invitations${withUser(u)}`, { method: 'POST', body: json({ targetUserId }) }),
  revokeInvite: (u, id, inviteId) =>
    request(`/api/groups/${enc(id)}/invitations/${enc(inviteId)}/revoke${withUser(u)}`, { method: 'POST', body: '{}' })
}

/** Arabic message for a failed social or group call. Falls back to a generic line. */
export function groupErrorAr(err) {
  if (!err?.status) return 'تعذّر الوصول إلى الخادم. تحقق من الاتصال وحاول مرة أخرى.'
  switch (err.status) {
    case 401:
      return 'يلزم تسجيل الدخول لإتمام هذا الإجراء.'
    case 403:
      return 'دورك في الحلقة لا يسمح بهذا الإجراء.'
    case 404:
      return 'لم يتم العثور على العنصر، أو لم يعد متاحًا.'
    case 409:
      return 'هذا الإجراء تم بالفعل أو تعارض مع تغيير آخر. حدّث الصفحة.'
    case 429:
      return 'محاولات كثيرة. انتظر دقيقة ثم حاول مرة أخرى.'
    case 400:
      return arabicHint(err.message) || 'تحقق من البيانات المدخلة.'
    default:
      return 'حدث خطأ غير متوقع. حاول مرة أخرى.'
  }
}

function arabicHint(msg) {
  if (/at least 2/i.test(msg)) return 'اسم الحلقة يجب ألا يقل عن حرفين.'
  if (/6 characters/i.test(msg)) return 'رمز الدعوة يتكون من 6 أحرف.'
  if (/10 characters/i.test(msg)) return 'رمز الصداقة يتكون من 10 أحرف.'
  if (/yourself/i.test(msg)) return 'لا يمكنك إضافة نفسك.'
  return null
}
