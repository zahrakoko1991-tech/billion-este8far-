// Circles (groups): browse, create, join, manage. Arabic RTL. Every action calls
// the real API; the server enforces roles and the UI only shows what a role may do.
import { useCallback, useEffect, useState } from 'react'
import { useApp } from '../state/AppContext'
import SectionTitle from '../components/SectionTitle'
import ProgressFiligree from '../components/ProgressFiligree'
import FriendsPanel, { InvitesPanel } from './Friends'
import { groupApi, socialApi, groupErrorAr } from '../lib/social'
import { fmt } from '../lib/format'

const ROLE_AR = { owner: 'المالك', admin: 'مشرف', member: 'عضو' }
const ACTION_AR = {
  'group.create': 'أُنشئت الحلقة',
  'group.update': 'عُدّلت بيانات الحلقة',
  'group.delete': 'حُذفت الحلقة',
  'group.code_rotated': 'تغيّر رمز الدعوة',
  'member.join': 'انضم',
  'member.leave': 'غادر',
  'member.remove': 'أُزيل',
  'role.change': 'تغيّر الدور',
  'owner.transfer': 'نُقلت الملكية',
  'request.create': 'طلب الانضمام',
  'request.approve': 'قُبل طلب انضمام',
  'request.reject': 'رُفض طلب انضمام',
  'invite.create': 'أُرسلت دعوة',
  'invite.revoke': 'أُلغيت دعوة'
}
const JOIN_MODE_AR = { open: 'انضمام مباشر', approval: 'بموافقة المشرف' }
const VIS_AR = { private: 'خاصة (بالدعوة فقط)', public: 'عامة (تظهر للجميع)' }

export default function Groups() {
  const { userId, session, groups, prefs, savePrefs, refreshGroups } = useApp()
  const [tab, setTab] = useState('circles') // circles | friends | invites
  const [view, setView] = useState('list') // list | create | join | detail
  const [detailId, setDetailId] = useState(null)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [invitesCount, setInvitesCount] = useState(0)

  const loadInviteCount = useCallback(async () => {
    if (!session) return setInvitesCount(0)
    try {
      const r = await socialApi.myInvitations()
      setInvitesCount(r.invitations.length)
    } catch {
      /* offline: keep the last count */
    }
  }, [session])

  useEffect(() => {
    loadInviteCount()
  }, [loadInviteCount])

  // Deep link: #/groups?code=XXXXXX opens the join form with the code filled in.
  const [joinCode, setJoinCode] = useState('')
  useEffect(() => {
    const m = window.location.hash.match(/code=([A-Z0-9]{6})/i)
    if (m) {
      setJoinCode(m[1].toUpperCase())
      setView('join')
    }
  }, [])

  function openCircle(id) {
    setError('')
    setNotice('')
    setDetailId(id)
    setView('detail')
  }

  function backToList() {
    setError('')
    setNotice('')
    setDetailId(null)
    setView('list')
    refreshGroups()
  }

  return (
    <div className="screen">
      <SectionTitle eyebrow="العائلة والأصدقاء" title="الحلقات" arabic="والأصدقاء" />

      <nav className="tabs" role="tablist" aria-label="أقسام الحلقات">
        <button
          role="tab"
          aria-selected={tab === 'circles'}
          className={`tab ${tab === 'circles' ? 'is-active' : ''}`}
          onClick={() => setTab('circles')}
        >
          الحلقات
        </button>
        <button
          role="tab"
          aria-selected={tab === 'friends'}
          className={`tab ${tab === 'friends' ? 'is-active' : ''}`}
          onClick={() => setTab('friends')}
        >
          الأصدقاء
        </button>
        <button
          role="tab"
          aria-selected={tab === 'invites'}
          className={`tab ${tab === 'invites' ? 'is-active' : ''}`}
          onClick={() => setTab('invites')}
        >
          الدعوات{invitesCount > 0 && <span className="tab__badge">{invitesCount}</span>}
        </button>
      </nav>

      {error && (
        <div className="inline-error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="inline-notice" role="status">
          {notice}
        </div>
      )}

      {tab === 'friends' && <FriendsPanel session={session} onChanged={loadInviteCount} />}

      {tab === 'invites' && (
        <InvitesPanel
          session={session}
          onAnswered={() => {
            loadInviteCount()
            refreshGroups()
          }}
          onOpenCircle={(id) => {
            setTab('circles')
            openCircle(id)
          }}
        />
      )}

      {tab === 'circles' && view === 'list' && (
        <CircleList
          groups={groups}
          prefs={prefs}
          userId={userId}
          onOpen={openCircle}
          onCreate={() => setView('create')}
          onJoin={() => setView('join')}
          onJoined={(id) => openCircle(id)}
          setError={setError}
          setNotice={setNotice}
        />
      )}

      {tab === 'circles' && view === 'create' && (
        <CreateCircle
          userId={userId}
          onCancel={() => setView('list')}
          onCreated={async (g) => {
            await refreshGroups()
            openCircle(g.id)
          }}
          setError={setError}
        />
      )}

      {tab === 'circles' && view === 'join' && (
        <JoinCircle
          userId={userId}
          initialCode={joinCode}
          onCancel={() => setView('list')}
          onJoined={async (g) => {
            await refreshGroups()
            openCircle(g.id)
          }}
          onRequested={() => {
            setNotice('أُرسل طلب الانضمام. سيظهر لك هنا عند قبوله.')
            setView('list')
          }}
          setError={setError}
        />
      )}

      {tab === 'circles' && view === 'detail' && detailId && (
        <CircleDetail
          key={detailId}
          groupId={detailId}
          userId={userId}
          session={session}
          prefs={prefs}
          savePrefs={savePrefs}
          onBack={backToList}
          setError={setError}
          setNotice={setNotice}
        />
      )}
    </div>
  )
}

// ── list and discovery ───────────────────────────────────────

function CircleList({ groups, prefs, userId, onOpen, onCreate, onJoin, onJoined, setError, setNotice }) {
  const [discover, setDiscover] = useState([])
  const [loadingDiscover, setLoadingDiscover] = useState(false)
  const [busyId, setBusyId] = useState(null)

  useEffect(() => {
    let alive = true
    setLoadingDiscover(true)
    groupApi
      .discover(userId)
      .then((r) => alive && setDiscover(r.groups))
      .catch(() => alive && setDiscover([]))
      .finally(() => alive && setLoadingDiscover(false))
    return () => {
      alive = false
    }
  }, [userId])

  async function joinPublic(g) {
    setError('')
    setBusyId(g.id)
    try {
      const r = await groupApi.joinById(userId, g.id)
      if (r.status === 'requested') {
        setNotice('أُرسل طلب الانضمام. بانتظار موافقة المشرف.')
        setDiscover((list) => list.filter((x) => x.id !== g.id))
      } else {
        onJoined(g.id)
      }
    } catch (err) {
      setError(groupErrorAr(err))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <>
      {groups.length === 0 ? (
        <div className="card empty-card">
          <p className="empty-note">
            لا توجد حلقات بعد. أنشئ حلقة لعائلتك أو أصدقائك، أو انضم برمز دعوة. المساهمات تحترم
            خصوصية كل عضو.
          </p>
        </div>
      ) : (
        <ul className="group-list">
          {groups.map((g) => (
            <li key={g.id}>
              <button className="group-card" onClick={() => onOpen(g.id)}>
                <span className="group-card__top">
                  <span className="group-card__name">{g.name}</span>
                  <span className="group-card__role">{ROLE_AR[g.role] || 'عضو'}</span>
                </span>
                <ProgressFiligree value={g.total} max={g.goal} size="sm" compact />
                <span className="group-card__meta">
                  {g.members} عضو · مساهمتك: {fmt(g.my_total)}
                  {prefs.activeGroup === g.id && <span className="group-card__active">تُحسب هنا</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="action-pair">
        <button className="btn btn--gold" onClick={onCreate}>
          إنشاء حلقة
        </button>
        <button className="btn btn--ghost" onClick={onJoin}>
          الانضمام برمز
        </button>
      </div>

      <div className="card">
        <div className="card__head">
          <span className="card__title">حلقات عامة</span>
          <span className="card__sub">{loadingDiscover ? '…' : discover.length}</span>
        </div>
        {!loadingDiscover && discover.length === 0 && (
          <p className="fine-print">لا توجد حلقات عامة متاحة الآن. الحلقات الخاصة لا تظهر هنا أبدًا.</p>
        )}
        <ul className="member-list">
          {discover.map((g) => (
            <li key={g.id} className="member">
              <span className="member__seal" aria-hidden="true">✦</span>
              <span className="member__name">
                {g.name}
                <span className="member__role">{g.joinMode === 'open' ? JOIN_MODE_AR.open : JOIN_MODE_AR.approval}</span>
                <span className="member__meta">{g.memberCount} عضو</span>
              </span>
              <button className="btn btn--ghost btn--small" disabled={busyId === g.id} onClick={() => joinPublic(g)}>
                {busyId === g.id ? '…' : g.joinMode === 'open' ? 'انضمام' : 'طلب انضمام'}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </>
  )
}

function CreateCircle({ userId, onCancel, onCreated, setError }) {
  const [form, setForm] = useState({
    name: '',
    description: '',
    goal: 100000,
    visibility: 'private',
    joinMode: 'open'
  })
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      const r = await groupApi.create(userId, {
        name: form.name.trim(),
        description: form.description.trim(),
        goal: Number(form.goal) || 100000,
        visibility: form.visibility,
        joinMode: form.joinMode
      })
      await onCreated(r.group)
    } catch (err) {
      setError(groupErrorAr(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="card form-card" onSubmit={submit}>
      <h3 className="form-card__title">إنشاء حلقة</h3>
      <label className="field-label" htmlFor="g-name">اسم الحلقة</label>
      <input
        id="g-name"
        className="field"
        type="text"
        maxLength={60}
        required
        placeholder="مثال: عائلة إبراهيم"
        value={form.name}
        onChange={(e) => setForm({ ...form, name: e.target.value })}
      />
      <label className="field-label" htmlFor="g-desc">وصف (اختياري)</label>
      <input
        id="g-desc"
        className="field"
        type="text"
        maxLength={300}
        value={form.description}
        onChange={(e) => setForm({ ...form, description: e.target.value })}
      />
      <label className="field-label" htmlFor="g-goal">الهدف المشترك</label>
      <input
        id="g-goal"
        className="field"
        type="number"
        min={1}
        max={1000000000}
        value={form.goal}
        onChange={(e) => setForm({ ...form, goal: e.target.value })}
      />
      <label className="field-label" htmlFor="g-vis">الظهور</label>
      <select id="g-vis" className="field" value={form.visibility} onChange={(e) => setForm({ ...form, visibility: e.target.value })}>
        <option value="private">{VIS_AR.private}</option>
        <option value="public">{VIS_AR.public}</option>
      </select>
      <label className="field-label" htmlFor="g-join">طريقة الانضمام</label>
      <select id="g-join" className="field" value={form.joinMode} onChange={(e) => setForm({ ...form, joinMode: e.target.value })}>
        <option value="open">{JOIN_MODE_AR.open}</option>
        <option value="approval">{JOIN_MODE_AR.approval}</option>
      </select>
      <p className="fine-print">
        الحلقة الخاصة لا تظهر في القوائم العامة، ويُدعى إليها الأعضاء برمز الدعوة أو من قائمة الأصدقاء.
      </p>
      <div className="action-pair">
        <button className="btn btn--gold" disabled={busy}>
          {busy ? 'جارٍ الإنشاء…' : 'إنشاء'}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel}>
          رجوع
        </button>
      </div>
    </form>
  )
}

function JoinCircle({ userId, initialCode, onCancel, onJoined, onRequested, setError }) {
  const [code, setCode] = useState(initialCode || '')
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      const r = await groupApi.joinByCode(userId, code.trim().toUpperCase())
      if (r.status === 'requested') return onRequested()
      await onJoined(r.group)
    } catch (err) {
      setError(groupErrorAr(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="card form-card" onSubmit={submit}>
      <h3 className="form-card__title">الانضمام برمز الدعوة</h3>
      <label className="field-label" htmlFor="g-code">رمز من 6 أحرف</label>
      <input
        id="g-code"
        className="field field--code"
        type="text"
        maxLength={6}
        required
        autoCapitalize="characters"
        placeholder="ABC123"
        value={code}
        onChange={(e) => setCode(e.target.value.toUpperCase())}
      />
      <div className="action-pair">
        <button className="btn btn--gold" disabled={busy}>
          {busy ? 'جارٍ الانضمام…' : 'انضمام'}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel}>
          رجوع
        </button>
      </div>
    </form>
  )
}

// ── one circle ───────────────────────────────────────────────

function CircleDetail({ groupId, userId, session, prefs, savePrefs, onBack, setError, setNotice }) {
  const [group, setGroup] = useState(null)
  const [stats, setStats] = useState(null)
  const [activity, setActivity] = useState([])
  const [requests, setRequests] = useState([])
  const [invites, setInvites] = useState([])
  const [friends, setFriends] = useState([])
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [copied, setCopied] = useState(false)
  const [inviteTarget, setInviteTarget] = useState('')

  const role = group?.myRole
  const canManage = role === 'owner' || role === 'admin'
  const isOwner = role === 'owner'

  const load = useCallback(async () => {
    const g = await groupApi.get(userId, groupId)
    setGroup(g.group)
    const [s, a] = await Promise.all([groupApi.stats(userId, groupId), groupApi.activity(userId, groupId)])
    setStats(s.stats)
    setActivity(a.activity)
    if (g.group.myRole === 'owner' || g.group.myRole === 'admin') {
      const [rq, iv] = await Promise.all([groupApi.requests(userId, groupId), groupApi.invitations(userId, groupId)])
      setRequests(rq.requests)
      setInvites(iv.invitations)
    } else {
      setRequests([])
      setInvites([])
    }
    if (session && (g.group.myRole === 'owner' || g.group.myRole === 'admin')) {
      try {
        const o = await socialApi.overview()
        setFriends(o.friends)
      } catch {
        setFriends([])
      }
    }
  }, [userId, groupId, session])

  useEffect(() => {
    load().catch((err) => setError(groupErrorAr(err)))
  }, [load, setError])

  // Runs a change, then reloads. Returns true only if the server accepted it.
  // Any error becomes an Arabic message; a 404 means the circle is gone for us.
  async function act(fn, successMsg = '') {
    setError('')
    setNotice('')
    setBusy(true)
    try {
      await fn()
      if (successMsg) setNotice(successMsg)
      await load().catch(() => {})
      return true
    } catch (err) {
      setError(groupErrorAr(err))
      if (err?.status === 404) onBack()
      return false
    } finally {
      setBusy(false)
    }
  }

  if (!group) {
    return (
      <div className="card empty-card">
        <p className="empty-note">جارٍ التحميل…</p>
      </div>
    )
  }

  const activeHere = prefs.activeGroup === group.id
  const memberIds = new Set(group.members.map((m) => m.userId))
  const invitable = friends.filter((f) => !memberIds.has(f.userId))
  const maxDaily = Math.max(1, ...((stats?.daily || []).map((d) => d.total)))

  return (
    <>
      <div className="card">
        <div className="card__head">
          <span className="card__title">{group.name}</span>
          <span className="group-card__role">{ROLE_AR[role] || 'عضو'}</span>
        </div>
        {group.description && <p className="fine-print">{group.description}</p>}
        <p className="fine-print">
          {VIS_AR[group.visibility]} · {JOIN_MODE_AR[group.joinMode]}
        </p>
        <ProgressFiligree value={group.total} max={group.goal} label="تقدم الحلقة" compact />

        {isOwner && group.inviteCode && (
          <div className="invite-row">
            <span className="invite-row__label">رمز الدعوة</span>
            <span className="invite-row__code" dir="ltr">{group.inviteCode}</span>
            <button
              className="btn btn--ghost btn--small"
              onClick={async () => {
                const url = `${window.location.origin}/#/groups?code=${group.inviteCode}`
                try {
                  await navigator.clipboard.writeText(url)
                  setCopied(true)
                  setTimeout(() => setCopied(false), 2000)
                } catch {
                  /* clipboard blocked: the code is shown above */
                }
              }}
            >
              {copied ? 'تم النسخ ✓' : 'نسخ الرابط'}
            </button>
            <button
              className="btn btn--ghost btn--small"
              disabled={busy}
              onClick={() => act(() => groupApi.rotateCode(userId, groupId), 'تم تغيير رمز الدعوة. الرمز القديم لم يعد صالحًا.')}
            >
              تغيير الرمز
            </button>
          </div>
        )}

        <div className="action-pair action-pair--tight">
          <button
            className={`btn ${activeHere ? 'btn--emerald' : 'btn--ghost'}`}
            onClick={() => savePrefs({ activeGroup: activeHere ? null : group.id })}
          >
            {activeHere ? '✓ تُحسب مساهماتي لهذه الحلقة' : 'احسب مساهماتي لهذه الحلقة'}
          </button>
          {!isOwner && (
            <button className="btn btn--ghost" disabled={busy} onClick={async () => { if (await act(() => groupApi.leave(userId, groupId), 'غادرت الحلقة.')) onBack() }}>
              مغادرة
            </button>
          )}
        </div>
      </div>

      {stats && (
        <div className="card">
          <div className="card__head">
            <span className="card__title">إحصاءات الحلقة</span>
          </div>
          <dl className="stat-grid">
            <div><dt>الإجمالي</dt><dd>{fmt(stats.total)}</dd></div>
            <div><dt>مساهمتي</dt><dd>{fmt(stats.mine)}</dd></div>
            <div><dt>الأعضاء</dt><dd>{stats.members}</dd></div>
            <div><dt>نشطون (7 أيام)</dt><dd>{stats.activeMembersLast7Days}</dd></div>
            <div><dt>متوسط العضو</dt><dd>{fmt(stats.averagePerMember)}</dd></div>
          </dl>
          <div className="bar-chart" aria-label="المساهمات خلال 14 يومًا">
            {(stats.daily || []).map((d) => (
              <span key={d.day} className="bar-chart__bar" title={`${d.day}: ${fmt(d.total)}`} style={{ height: `${Math.max(6, (d.total / maxDaily) * 100)}%` }} />
            ))}
            {(stats.daily || []).length === 0 && <span className="fine-print">لا توجد مساهمات في آخر 14 يومًا.</span>}
          </div>
        </div>
      )}

      <div className="card">
        <div className="card__head">
          <span className="card__title">الأعضاء</span>
          <span className="card__sub">{group.members.length}</span>
        </div>
        <ul className="member-list">
          {group.members.map((m) => (
            <li key={m.userId} className={`member ${m.isViewer ? 'is-you' : ''}`}>
              <span className="member__seal" aria-hidden="true">{m.anonymous ? '◇' : '✦'}</span>
              <span className="member__name">
                {m.label}
                {m.isViewer && ' (أنت)'}
                <span className="member__role">{ROLE_AR[m.role]}</span>
              </span>
              <span className="member__total">{fmt(m.total)}</span>
              {!m.isViewer && m.role !== 'owner' && (
                <MemberActions
                  member={m}
                  isOwner={isOwner}
                  canManage={canManage}
                  busy={busy}
                  onRole={(role) => act(() => groupApi.setRole(userId, groupId, m.userId, role), 'تم تحديث الدور.')}
                  onTransfer={() => act(() => groupApi.transfer(userId, groupId, m.userId), 'نُقلت ملكية الحلقة إليه.')}
                  onRemove={() => act(() => groupApi.removeMember(userId, groupId, m.userId), 'أُزيل العضو.')}
                />
              )}
            </li>
          ))}
        </ul>
        <p className="fine-print">كل عضو يختار ظهور اسمه أو لقبه أو إخفاءه، ويُطبَّق ذلك على الخادم.</p>
      </div>

      {canManage && (
        <div className="card">
          <div className="card__head">
            <span className="card__title">طلبات الانضمام</span>
            <span className="card__sub">{requests.length}</span>
          </div>
          {requests.length === 0 && <p className="fine-print">لا توجد طلبات معلقة.</p>}
          <ul className="member-list">
            {requests.map((r) => (
              <li key={r.id} className="member">
                <span className="member__seal" aria-hidden="true">?</span>
                <span className="member__name">{r.label}</span>
                <button className="btn btn--gold btn--small" disabled={busy} onClick={() => act(() => groupApi.decideRequest(userId, groupId, r.id, true), 'تم قبول الطلب.')}>
                  قبول
                </button>
                <button className="btn btn--ghost btn--small" disabled={busy} onClick={() => act(() => groupApi.decideRequest(userId, groupId, r.id, false), 'تم رفض الطلب.')}>
                  رفض
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {canManage && (
        <div className="card">
          <div className="card__head">
            <span className="card__title">دعوة صديق</span>
          </div>
          {!session && <p className="fine-print">سجّل الدخول من حسابك لدعوة الأصدقاء.</p>}
          {session && invitable.length === 0 && (
            <p className="fine-print">لا يوجد أصدقاء غير أعضاء لدعوتهم. أضف أصدقاء من تبويب الأصدقاء.</p>
          )}
          {session && invitable.length > 0 && (
            <div className="action-pair action-pair--tight">
              <select className="field" aria-label="اختر صديقًا" value={inviteTarget} onChange={(e) => setInviteTarget(e.target.value)}>
                <option value="">اختر صديقًا</option>
                {invitable.map((f) => (
                  <option key={f.userId} value={f.userId}>{f.label}</option>
                ))}
              </select>
              <button
                className="btn btn--gold"
                disabled={busy || !inviteTarget}
                onClick={() => act(async () => {
                  await groupApi.invite(userId, groupId, inviteTarget)
                  setInviteTarget('')
                }, 'أُرسلت الدعوة.')}
              >
                إرسال دعوة
              </button>
            </div>
          )}
          {invites.length > 0 && (
            <>
              <p className="fine-print">دعوات بانتظار الرد</p>
              <ul className="member-list">
                {invites.map((i) => (
                  <li key={i.id} className="member">
                    <span className="member__seal" aria-hidden="true">◦</span>
                    <span className="member__name">{i.label}</span>
                    <button className="btn btn--ghost btn--small" disabled={busy} onClick={() => act(() => groupApi.revokeInvite(userId, groupId, i.id), 'أُلغيت الدعوة.')}>
                      إلغاء
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      <div className="card">
        <div className="card__head">
          <span className="card__title">نشاط الحلقة</span>
        </div>
        {activity.length === 0 && <p className="fine-print">لا يوجد نشاط مسجَّل بعد.</p>}
        <ul className="activity-list">
          {activity.map((a, i) => (
            <li key={`${a.at}-${i}`} className="activity-list__item">
              <span className="activity-list__text">
                {a.actor} · {ACTION_AR[a.action] || 'تحديث'}{a.target && a.target !== a.actor ? ` · ${a.target}` : ''}
              </span>
              <span className="activity-list__time">{new Date(a.at).toLocaleDateString('ar-EG')}</span>
            </li>
          ))}
        </ul>
      </div>

      {canManage && (
        <EditCircle
          group={group}
          isOwner={isOwner}
          editing={editing}
          setEditing={setEditing}
          busy={busy}
          onSave={async (body) => { if (await act(() => groupApi.update(userId, groupId, body), 'تم حفظ التعديلات.')) setEditing(false) }}
        />
      )}

      {isOwner && (
        <div className="card danger-card">
          {!confirmDelete ? (
            <button className="btn btn--ghost" onClick={() => setConfirmDelete(true)}>
              حذف الحلقة
            </button>
          ) : (
            <div className="action-pair action-pair--tight">
              <span className="fine-print">سيتم إخفاء الحلقة عن الجميع. تبقى المساهمات المسجلة في السجل.</span>
              <button className="btn btn--ghost" disabled={busy} onClick={async () => { if (await act(() => groupApi.remove(userId, groupId), 'حُذفت الحلقة.')) onBack() }}>
                تأكيد الحذف
              </button>
              <button className="btn btn--ghost" onClick={() => setConfirmDelete(false)}>
                تراجع
              </button>
            </div>
          )}
        </div>
      )}

      <button className="btn btn--ghost" onClick={onBack}>
        → كل الحلقات
      </button>
    </>
  )
}

function MemberActions({ member, isOwner, canManage, busy, onRole, onTransfer, onRemove }) {
  const [confirm, setConfirm] = useState(null) // null | 'transfer' | 'remove'
  if (!canManage) return null
  return (
    <span className="member__actions">
      {isOwner && member.role === 'member' && (
        <button className="btn btn--ghost btn--small" disabled={busy} onClick={() => onRole('admin')}>
          ترقية لمشرف
        </button>
      )}
      {isOwner && member.role === 'admin' && (
        <button className="btn btn--ghost btn--small" disabled={busy} onClick={() => onRole('member')}>
          إلغاء الإشراف
        </button>
      )}
      {isOwner && confirm !== 'transfer' && (
        <button className="btn btn--ghost btn--small" disabled={busy} onClick={() => setConfirm('transfer')}>
          نقل الملكية
        </button>
      )}
      {confirm !== 'remove' && (
        <button className="btn btn--ghost btn--small" disabled={busy} onClick={() => setConfirm('remove')}>
          إزالة
        </button>
      )}
      {confirm === 'transfer' && (
        <button className="btn btn--gold btn--small" disabled={busy} onClick={() => { setConfirm(null); onTransfer() }}>
          تأكيد النقل
        </button>
      )}
      {confirm === 'remove' && (
        <button className="btn btn--gold btn--small" disabled={busy} onClick={() => { setConfirm(null); onRemove() }}>
          تأكيد الإزالة
        </button>
      )}
      {confirm && (
        <button className="btn btn--ghost btn--small" onClick={() => setConfirm(null)}>
          تراجع
        </button>
      )}
    </span>
  )
}

function EditCircle({ group, isOwner, editing, setEditing, busy, onSave }) {
  const [form, setForm] = useState(null)
  useEffect(() => {
    if (editing) {
      setForm({
        name: group.name,
        description: group.description || '',
        goal: group.goal,
        visibility: group.visibility,
        joinMode: group.joinMode
      })
    }
  }, [editing, group])

  if (!editing) {
    return (
      <div className="card">
        <button className="btn btn--ghost" onClick={() => setEditing(true)}>
          تعديل بيانات الحلقة
        </button>
      </div>
    )
  }
  if (!form) return null

  function submit(e) {
    e.preventDefault()
    const body = { name: form.name.trim(), description: form.description.trim(), goal: Number(form.goal) || group.goal }
    if (isOwner) {
      body.visibility = form.visibility
      body.joinMode = form.joinMode
    }
    onSave(body)
  }

  return (
    <form className="card form-card" onSubmit={submit}>
      <h3 className="form-card__title">تعديل الحلقة</h3>
      <label className="field-label" htmlFor="e-name">الاسم</label>
      <input id="e-name" className="field" maxLength={60} required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
      <label className="field-label" htmlFor="e-desc">الوصف</label>
      <input id="e-desc" className="field" maxLength={300} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
      <label className="field-label" htmlFor="e-goal">الهدف المشترك</label>
      <input id="e-goal" className="field" type="number" min={1} max={1000000000} value={form.goal} onChange={(e) => setForm({ ...form, goal: e.target.value })} />
      {isOwner && (
        <>
          <label className="field-label" htmlFor="e-vis">الظهور</label>
          <select id="e-vis" className="field" value={form.visibility} onChange={(e) => setForm({ ...form, visibility: e.target.value })}>
            <option value="private">{VIS_AR.private}</option>
            <option value="public">{VIS_AR.public}</option>
          </select>
          <label className="field-label" htmlFor="e-join">طريقة الانضمام</label>
          <select id="e-join" className="field" value={form.joinMode} onChange={(e) => setForm({ ...form, joinMode: e.target.value })}>
            <option value="open">{JOIN_MODE_AR.open}</option>
            <option value="approval">{JOIN_MODE_AR.approval}</option>
          </select>
        </>
      )}
      <div className="action-pair">
        <button className="btn btn--gold" disabled={busy}>حفظ</button>
        <button type="button" className="btn btn--ghost" onClick={() => setEditing(false)}>إلغاء</button>
      </div>
    </form>
  )
}
