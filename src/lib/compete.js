// API client for competitions, rankings, notifications and the admin dashboard.
// Every call goes through the shared request() (bearer token, timeout, session
// handling). The server decides every permission; the UI only hides controls.
import { request } from './api'

const enc = encodeURIComponent
const json = (body) => JSON.stringify(body ?? {})

export const competeApi = {
  list: () => request('/api/competitions'),
  detail: (id) => request(`/api/competitions/${enc(id)}`),
  join: (id) => request(`/api/competitions/${enc(id)}/join`, { method: 'POST', body: '{}' }),
  leave: (id) => request(`/api/competitions/${enc(id)}/leave`, { method: 'POST', body: '{}' }),
  createInGroup: (groupId, body) =>
    request(`/api/groups/${enc(groupId)}/competitions`, { method: 'POST', body: json(body) }),
  rankings: (period) => request(`/api/rankings?period=${enc(period)}`),
  friendRankings: (period) => request(`/api/rankings/friends?period=${enc(period)}`)
}

export const notifyApi = {
  list: () => request('/api/notifications'),
  markAll: () => request('/api/notifications/read', { method: 'POST', body: json({ all: true }) })
}

export const adminApi = {
  me: () => request('/api/auth/me'),
  overview: () => request('/api/admin/overview'),
  flags: (status = 'open') => request(`/api/admin/flags?status=${enc(status)}`),
  reviewFlag: (id, status) => request(`/api/admin/flags/${enc(id)}`, { method: 'POST', body: json({ status }) }),
  holds: () => request('/api/admin/holds'),
  setHold: (userId, held) =>
    request(`/api/admin/users/${enc(userId)}/hold`, { method: 'POST', body: json({ held }) }),
  createGlobal: (body) => request('/api/admin/competitions', { method: 'POST', body: json(body) }),
  cancelGlobal: (id) => request(`/api/admin/competitions/${enc(id)}/cancel`, { method: 'POST', body: '{}' }),
  audit: () => request('/api/admin/audit')
}

const STATUS_AR = {
  upcoming: 'قادمة',
  running: 'جارية',
  ended: 'منتهية',
  cancelled: 'ملغاة'
}
export const statusAr = (s) => STATUS_AR[s] || s

const KIND_AR = {
  'friend.request': 'طلب صداقة جديد',
  'friend.accepted': 'تم قبول طلب الصداقة',
  'group.invite': 'دعوة للانضمام إلى حلقة',
  'group.request': 'طلب انضمام جديد لحلقتك',
  'group.request_decided': 'تم البت في طلب انضمامك',
  'group.role': 'تغيّر دورك في الحلقة',
  'group.removed': 'أُزلت من حلقة',
  'group.owner': 'أصبحت مالك حلقة',
  'competition.new': 'مسابقة جديدة في حلقتك'
}
export const kindAr = (k) => KIND_AR[k] || 'تنبيه'

/** Arabic line for a notification. Uses only the allowlisted data fields. */
export function notificationText(n) {
  const d = n.data || {}
  switch (n.kind) {
    case 'friend.request':
      return `أرسل ${d.label || 'مستخدم'} طلب صداقة.`
    case 'friend.accepted':
      return `${d.label || 'مستخدم'} صار صديقك.`
    case 'group.invite':
      return `دعاك ${d.label || 'أحد الأعضاء'} للانضمام إلى «${d.groupName || 'حلقة'}».`
    case 'group.request':
      return `طلب ${d.label || 'مستخدم'} الانضمام إلى «${d.groupName || 'حلقتك'}».`
    case 'group.request_decided':
      return d.approved
        ? `قُبل طلبك للانضمام إلى «${d.groupName || 'الحلقة'}».`
        : `لم يُقبل طلبك للانضمام إلى «${d.groupName || 'الحلقة'}».`
    case 'group.role':
      return `أصبح دورك في «${d.groupName || 'الحلقة'}»: ${d.role === 'admin' ? 'مشرف' : 'عضو'}.`
    case 'group.removed':
      return `أُزلت من «${d.groupName || 'الحلقة'}».`
    case 'group.owner':
      return `نُقلت ملكية «${d.groupName || 'الحلقة'}» إليك.`
    case 'competition.new':
      return `مسابقة جديدة: «${d.title || ''}» في «${d.groupName || 'حلقتك'}».`
    default:
      return 'تنبيه جديد.'
  }
}

/** Arabic message for a failed competition, notification or admin call. */
export function competeErrorAr(err) {
  if (!err?.status) return 'تعذّر الوصول إلى الخادم. تحقق من الاتصال وحاول مرة أخرى.'
  switch (err.status) {
    case 401:
      return 'يلزم تسجيل الدخول لإتمام هذا الإجراء.'
    case 403:
      return 'ليس لديك صلاحية لهذا الإجراء.'
    case 404:
      return 'لم يتم العثور على العنصر، أو لم يعد متاحًا.'
    case 409:
      return 'هذا الإجراء غير متاح الآن، أو تم بالفعل. حدّث الصفحة.'
    case 429:
      return 'محاولات كثيرة. انتظر دقيقة ثم حاول مرة أخرى.'
    case 400:
      return arabicHint(err.message) || 'تحقق من البيانات المدخلة.'
    default:
      return 'حدث خطأ غير متوقع. حاول مرة أخرى.'
  }
}

function arabicHint(msg = '') {
  if (/at least 3/i.test(msg)) return 'العنوان يجب ألا يقل عن ثلاثة أحرف.'
  if (/at least one hour/i.test(msg)) return 'المسابقة تستمر ساعة على الأقل.'
  if (/90 days/i.test(msg)) return 'المسابقة لا تتجاوز 90 يومًا.'
  if (/End must be after/i.test(msg)) return 'تاريخ النهاية يجب أن يكون بعد البداية.'
  if (/Start cannot be in the past/i.test(msg)) return 'لا يمكن أن تبدأ المسابقة في الماضي.'
  return null
}

export const DAY_MS = 86_400_000
