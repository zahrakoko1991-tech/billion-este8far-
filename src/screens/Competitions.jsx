// Competitions and rankings (Arabic RTL). Competitions rank contributions in a
// time window. They are for encouragement only: no prize, no money, and no
// reward is ever linked to religious merit.
import { useCallback, useEffect, useState } from 'react'
import { useApp } from '../state/AppContext'
import { competeApi, statusAr, competeErrorAr, DAY_MS } from '../lib/compete'
import { groupApi } from '../lib/social'
import { fmt } from '../lib/format'

const PERIODS = [
  { id: 'week', label: 'أسبوع' },
  { id: 'month', label: 'شهر' },
  { id: 'all', label: 'الكل' }
]

function SignInCard() {
  return (
    <div className="card empty-card">
      <p className="empty-note">المسابقات والترتيب تحتاج إلى حساب. سجّل الدخول لتشارك.</p>
      <a className="btn btn--gold" href="#/account">
        تسجيل الدخول
      </a>
    </div>
  )
}

export default function Competitions() {
  const { session } = useApp()
  const [tab, setTab] = useState('contests') // contests | rankings
  if (!session) return <SignInCard />
  return (
    <section className="screen" aria-labelledby="comp-title">
      <h2 id="comp-title" className="screen__title">المسابقات</h2>
      <p className="fine-print">
        مسابقات للتشجيع والمتابعة فقط. لا توجد جوائز مالية، ولا ترتبط النتائج بالأجر أو بقيمة العبادة.
      </p>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'contests'} className={`tab ${tab === 'contests' ? 'tab--on' : ''}`} onClick={() => setTab('contests')}>
          المسابقات
        </button>
        <button role="tab" aria-selected={tab === 'rankings'} className={`tab ${tab === 'rankings' ? 'tab--on' : ''}`} onClick={() => setTab('rankings')}>
          الترتيب
        </button>
      </div>
      {tab === 'contests' ? <Contests /> : <Rankings />}
    </section>
  )
}

function Contests() {
  const [items, setItems] = useState(null)
  const [openId, setOpenId] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const r = await competeApi.list()
      setItems(r.competitions)
      setError('')
    } catch (err) {
      setError(competeErrorAr(err))
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  async function act(fn, done) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await fn()
      if (done) setNotice(done)
      await load()
      return true
    } catch (err) {
      setError(competeErrorAr(err))
      return false
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {error && <p className="form-error" role="alert">{error}</p>}
      {notice && <p className="form-notice" role="status">{notice}</p>}
      <CreateGroupContest onCreated={(msg) => { setNotice(msg); load() }} />
      {items === null && !error && <p className="empty-note">جارٍ التحميل…</p>}
      {items && items.length === 0 && <p className="empty-note">لا توجد مسابقات جارية الآن.</p>}
      {items?.map((c) => (
        <article key={c.id} className="card group-card">
          <div className="card__head">
            <h3 className="card__title">{c.title}</h3>
            <span className="member__role">{statusAr(c.status)}</span>
          </div>
          <p className="card__sub">
            {c.scope === 'global' ? 'مسابقة عامة' : `حلقة: ${c.groupName || ''}`} · {fmt(c.entrants)} مشارك
          </p>
          {c.description && <p className="fine-print">{c.description}</p>}
          <p className="fine-print">
            من {new Date(c.startsAt).toLocaleDateString('ar-EG')} إلى {new Date(c.endsAt).toLocaleDateString('ar-EG')}
          </p>
          <div className="action-pair">
            {c.joined ? (
              <button className="btn btn--ghost btn--small" disabled={busy} onClick={() => act(() => competeApi.leave(c.id), 'تم الانسحاب من المسابقة.')}>
                الانسحاب
              </button>
            ) : (
              c.status !== 'ended' && (
                <button className="btn btn--gold btn--small" disabled={busy} onClick={() => act(() => competeApi.join(c.id), 'انضممت إلى المسابقة.')}>
                  الانضمام
                </button>
              )
            )}
            <button className="btn btn--ghost btn--small" onClick={() => setOpenId(openId === c.id ? null : c.id)} aria-expanded={openId === c.id}>
              {openId === c.id ? 'إخفاء الترتيب' : 'عرض الترتيب'}
            </button>
          </div>
          {openId === c.id && <Standing id={c.id} />}
        </article>
      ))}
    </>
  )
}

function Standing({ id }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    competeApi
      .detail(id)
      .then((r) => setData(r.competition))
      .catch((err) => setError(competeErrorAr(err)))
  }, [id])
  if (error) return <p className="form-error" role="alert">{error}</p>
  if (!data) return <p className="empty-note">جارٍ التحميل…</p>
  return (
    <div className="ranking">
      <p className="fine-print">
        مجموعك: {fmt(data.mine.total)}
        {data.mine.rank ? ` · ترتيبك: ${data.mine.rank}` : ' · لست في الترتيب بعد'}
      </p>
      <RankList rows={data.ranking} empty="لا توجد مساهمات مسجلة في هذه المسابقة بعد." />
    </div>
  )
}

function RankList({ rows, empty }) {
  if (!rows || rows.length === 0) return <p className="empty-note">{empty}</p>
  return (
    <ol className="rank-list">
      {rows.map((r) => (
        <li key={r.token} className={`rank-row ${r.isYou ? 'rank-row--you' : ''}`}>
          <span className="rank-row__pos">{r.rank}</span>
          <span className="rank-row__name">
            {r.label}
            {r.isYou ? ' (أنت)' : ''}
          </span>
          <span className="rank-row__total">{fmt(r.total)}</span>
        </li>
      ))}
    </ol>
  )
}

function Rankings() {
  const [scope, setScope] = useState('global') // global | friends
  const [period, setPeriod] = useState('week')
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    setData(null)
    setError('')
    const call = scope === 'friends' ? competeApi.friendRankings(period) : competeApi.rankings(period)
    call
      .then((r) => live && setData(r))
      .catch((err) => live && setError(competeErrorAr(err)))
    return () => {
      live = false
    }
  }, [scope, period])

  return (
    <>
      <div className="tabs" role="tablist" aria-label="نطاق الترتيب">
        <button className={`tab ${scope === 'global' ? 'tab--on' : ''}`} aria-selected={scope === 'global'} onClick={() => setScope('global')}>
          عام
        </button>
        <button className={`tab ${scope === 'friends' ? 'tab--on' : ''}`} aria-selected={scope === 'friends'} onClick={() => setScope('friends')}>
          الأصدقاء
        </button>
      </div>
      <div className="tabs" role="tablist" aria-label="الفترة">
        {PERIODS.map((p) => (
          <button key={p.id} className={`tab ${period === p.id ? 'tab--on' : ''}`} aria-selected={period === p.id} onClick={() => setPeriod(p.id)}>
            {p.label}
          </button>
        ))}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      {!data && !error && <p className="empty-note">جارٍ التحميل…</p>}
      {data && (
        <>
          <p className="fine-print">
            مجموعك في هذه الفترة: {fmt(data.you.total)}
            {data.you.rank ? ` · ترتيبك: ${data.you.rank}` : ''}
          </p>
          <RankList rows={data.top} empty={scope === 'friends' ? 'لا يوجد أصدقاء بمساهمات في هذه الفترة.' : 'لا توجد مساهمات في هذه الفترة بعد.'} />
        </>
      )}
    </>
  )
}

/** Shown only when the user owns or administers at least one group. */
function CreateGroupContest({ onCreated }) {
  const { userId } = useApp()
  const [groups, setGroups] = useState([])
  const [open, setOpen] = useState(false)
  const [groupId, setGroupId] = useState('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [days, setDays] = useState(7)
  const [busy, setBusy] = useState(false)
  const [localError, setLocalError] = useState('')

  useEffect(() => {
    groupApi
      .list(userId)
      .then((r) => {
        const managed = (r.groups || []).filter((g) => g.role === 'owner' || g.role === 'admin')
        setGroups(managed)
        if (managed[0]) setGroupId(managed[0].id)
      })
      .catch(() => setGroups([]))
  }, [userId])

  if (groups.length === 0) return null

  async function submit(e) {
    e.preventDefault()
    setLocalError('')
    if (title.trim().length < 3) return setLocalError('العنوان يجب ألا يقل عن ثلاثة أحرف.')
    if (!Number.isInteger(days) || days < 1 || days > 90) return setLocalError('المدة بين يوم و90 يومًا.')
    setBusy(true)
    try {
      const now = Date.now()
      await competeApi.createInGroup(groupId, {
        title: title.trim(),
        description: description.trim(),
        startsAt: now,
        endsAt: now + days * DAY_MS
      })
      setTitle('')
      setDescription('')
      setOpen(false)
      onCreated('تم إنشاء مسابقة الحلقة.')
    } catch (err) {
      setLocalError(competeErrorAr(err))
    } finally {
      setBusy(false)
    }
  }

  if (!open) {
    return (
      <button className="btn btn--gold" onClick={() => setOpen(true)}>
        مسابقة جديدة لحلقتي
      </button>
    )
  }
  return (
    <form className="card form-card" onSubmit={submit} aria-label="إنشاء مسابقة لحلقة">
      <h3 className="form-card__title">مسابقة جديدة</h3>
      <label className="field-label" htmlFor="cg-group">الحلقة</label>
      <select id="cg-group" className="field" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
        {groups.map((g) => (
          <option key={g.id} value={g.id}>{g.name}</option>
        ))}
      </select>
      <label className="field-label" htmlFor="cg-title">العنوان</label>
      <input id="cg-title" className="field" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} />
      <label className="field-label" htmlFor="cg-desc">وصف قصير (اختياري)</label>
      <input id="cg-desc" className="field" value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} />
      <label className="field-label" htmlFor="cg-days">المدة بالأيام</label>
      <input id="cg-days" className="field" type="number" min={1} max={90} value={days} onChange={(e) => setDays(Number(e.target.value))} />
      {localError && <p className="form-error" role="alert">{localError}</p>}
      <div className="action-pair">
        <button className="btn btn--gold" disabled={busy}>إنشاء</button>
        <button type="button" className="btn btn--ghost" onClick={() => setOpen(false)}>إلغاء</button>
      </div>
    </form>
  )
}
