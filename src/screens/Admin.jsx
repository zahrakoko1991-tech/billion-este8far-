// Admin dashboard (Arabic RTL). Visible only when the server confirms the
// account is an admin (is_admin, set by the owner's local script). The server
// checks the flag again on every call; this screen only hides controls.
import { useCallback, useEffect, useState } from 'react'
import { useApp } from '../state/AppContext'
import { adminApi, competeApi, competeErrorAr, statusAr, DAY_MS } from '../lib/compete'
import { fmt } from '../lib/format'

const FLAG_KIND_AR = {
  future_timestamp: 'وقت مستقبلي في الجهاز',
  burst_per_minute: 'كمية كبيرة في دقيقة',
  daily_volume: 'كمية كبيرة في اليوم'
}

export default function Admin() {
  const { session } = useApp()
  const [me, setMe] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!session) return
    adminApi
      .me()
      .then(setMe)
      .catch((err) => setError(competeErrorAr(err)))
  }, [session])

  if (!session) {
    return (
      <div className="card empty-card">
        <p className="empty-note">لوحة المشرف تحتاج إلى تسجيل الدخول بحساب مشرف.</p>
        <a className="btn btn--gold" href="#/account">تسجيل الدخول</a>
      </div>
    )
  }
  if (error) return <p className="form-error" role="alert">{error}</p>
  if (!me) return <p className="empty-note">جارٍ التحميل…</p>
  if (!me.isAdmin) {
    return (
      <div className="card empty-card">
        <p className="empty-note">هذه الصفحة للمشرفين فقط.</p>
      </div>
    )
  }
  return <Dashboard />
}

function Dashboard() {
  const [overview, setOverview] = useState(null)
  const [flags, setFlags] = useState(null)
  const [holds, setHolds] = useState(null)
  const [globals, setGlobals] = useState([])
  const [audit, setAudit] = useState([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const [o, f, h, c, a] = await Promise.all([
        adminApi.overview(),
        adminApi.flags('open'),
        adminApi.holds(),
        competeApi.list(),
        adminApi.audit()
      ])
      setOverview(o)
      setFlags(f.flags)
      setHolds(h.holds)
      setGlobals(c.competitions.filter((x) => x.scope === 'global' && (x.status === 'running' || x.status === 'upcoming')))
      setAudit(a.audit)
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
      setNotice(done)
      await load()
    } catch (err) {
      setError(competeErrorAr(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="screen" aria-labelledby="admin-title">
      <h2 id="admin-title" className="screen__title">لوحة المشرف</h2>
      {error && <p className="form-error" role="alert">{error}</p>}
      {notice && <p className="form-notice" role="status">{notice}</p>}

      {overview && (
        <div className="stat-grid">
          <Stat label="المستخدمون" value={overview.users} />
          <Stat label="الحسابات" value={overview.accounts} />
          <Stat label="الحلقات" value={overview.liveGroups} />
          <Stat label="مسابقات جارية" value={overview.activeCompetitions} />
          <Stat label="إشارات مفتوحة" value={overview.openFlags} />
          <Stat label="مستخدمون مُستبعدون من الترتيب" value={overview.heldUsers} />
        </div>
      )}

      <h3 className="card__title">إشارات تحتاج مراجعة</h3>
      <p className="fine-print">
        الإشارات لا تحذف ولا ترفض أي مساهمة. تراكم ثلاث إشارات خلال 24 ساعة يستبعد الحساب من الترتيب فقط حتى تراجعه.
      </p>
      {flags && flags.length === 0 && <p className="empty-note">لا توجد إشارات مفتوحة.</p>}
      {flags?.map((f) => (
        <div key={f.id} className="card">
          <p>
            <strong>{f.label}</strong> · {FLAG_KIND_AR[f.kind] || f.kind}
          </p>
          <p className="fine-print">{new Date(f.createdAt).toLocaleString('ar-EG')}</p>
          <div className="action-pair">
            <button className="btn btn--ghost btn--small" disabled={busy} onClick={() => act(() => adminApi.reviewFlag(f.id, 'dismissed'), 'تم تجاهل الإشارة.')}>
              تجاهل (إنذار كاذب)
            </button>
            <button className="btn btn--gold btn--small" disabled={busy} onClick={() => act(() => adminApi.reviewFlag(f.id, 'confirmed'), 'تم تأكيد الإشارة واستبعاد الحساب من الترتيب.')}>
              تأكيد وإيقاف من الترتيب
            </button>
          </div>
        </div>
      ))}

      <h3 className="card__title">مستبعدون من الترتيب</h3>
      {holds && holds.length === 0 && <p className="empty-note">لا يوجد مستبعدون.</p>}
      {holds?.map((h) => (
        <div key={h.userId} className="card">
          <p>{h.label}</p>
          <button className="btn btn--ghost btn--small" disabled={busy} onClick={() => act(() => adminApi.setHold(h.userId, false), 'أُعيد الحساب إلى الترتيب.')}>
            إعادة إلى الترتيب
          </button>
        </div>
      ))}

      <CreateGlobal disabled={busy} onCreated={(msg) => { setNotice(msg); load() }} />

      <h3 className="card__title">مسابقات عامة جارية</h3>
      {globals.length === 0 && <p className="empty-note">لا توجد مسابقات عامة جارية.</p>}
      {globals.map((c) => (
        <div key={c.id} className="card">
          <p>
            <strong>{c.title}</strong> · {statusAr(c.status)} · {fmt(c.entrants)} مشارك
          </p>
          <button className="btn btn--ghost btn--small" disabled={busy} onClick={() => act(() => adminApi.cancelGlobal(c.id), 'أُلغيت المسابقة.')}>
            إلغاء المسابقة
          </button>
        </div>
      ))}

      <h3 className="card__title">سجل الإجراءات</h3>
      {audit.length === 0 && <p className="empty-note">لا توجد إجراءات بعد.</p>}
      <ul className="notice-list">
        {audit.map((a, i) => (
          <li key={i} className="notice">
            <span className="fine-print">{new Date(a.at).toLocaleString('ar-EG')}</span>
            <p>{a.action}{a.target ? ` · ${a.target}` : ''}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Stat({ label, value }) {
  return (
    <div className="stat">
      <span className="stat__value">{fmt(value)}</span>
      <span className="stat__label">{label}</span>
    </div>
  )
}

function CreateGlobal({ disabled, onCreated }) {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [days, setDays] = useState(7)
  const [localError, setLocalError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    setLocalError('')
    if (title.trim().length < 3) return setLocalError('العنوان يجب ألا يقل عن ثلاثة أحرف.')
    if (!Number.isInteger(days) || days < 1 || days > 90) return setLocalError('المدة بين يوم و90 يومًا.')
    setBusy(true)
    try {
      const now = Date.now()
      await adminApi.createGlobal({ title: title.trim(), description: description.trim(), startsAt: now, endsAt: now + days * DAY_MS })
      setTitle('')
      setDescription('')
      onCreated('تم إنشاء المسابقة العامة.')
    } catch (err) {
      setLocalError(competeErrorAr(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="card form-card" onSubmit={submit} aria-label="إنشاء مسابقة عامة">
      <h3 className="form-card__title">مسابقة عامة جديدة</h3>
      <label className="field-label" htmlFor="ag-title">العنوان</label>
      <input id="ag-title" className="field" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} />
      <label className="field-label" htmlFor="ag-desc">وصف (اختياري)</label>
      <input id="ag-desc" className="field" value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} />
      <label className="field-label" htmlFor="ag-days">المدة بالأيام</label>
      <input id="ag-days" className="field" type="number" min={1} max={90} value={days} onChange={(e) => setDays(Number(e.target.value))} />
      {localError && <p className="form-error" role="alert">{localError}</p>}
      <button className="btn btn--gold" disabled={disabled || busy}>إنشاء</button>
    </form>
  )
}
