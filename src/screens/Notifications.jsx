// In-app notifications (Arabic RTL). Only allowlisted fields are shown; invite
// codes are never part of a notification.
import { useCallback, useEffect, useState } from 'react'
import { useApp } from '../state/AppContext'
import { notifyApi, notificationText, kindAr, competeErrorAr } from '../lib/compete'

export default function Notifications() {
  const { session } = useApp()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setData(await notifyApi.list())
      setError('')
    } catch (err) {
      setError(competeErrorAr(err))
    }
  }, [])

  useEffect(() => {
    if (session) load()
  }, [session, load])

  if (!session) {
    return (
      <div className="card empty-card">
        <p className="empty-note">الإشعارات تحتاج إلى حساب. سجّل الدخول لتراها.</p>
        <a className="btn btn--gold" href="#/account">تسجيل الدخول</a>
      </div>
    )
  }

  async function markAll() {
    setBusy(true)
    try {
      setData(await notifyApi.markAll())
    } catch (err) {
      setError(competeErrorAr(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="screen" aria-labelledby="notif-title">
      <h2 id="notif-title" className="screen__title">الإشعارات</h2>
      {error && <p className="form-error" role="alert">{error}</p>}
      {!data && !error && <p className="empty-note">جارٍ التحميل…</p>}
      {data && (
        <>
          <div className="action-pair">
            <span className="fine-print">غير المقروءة: {data.unread}</span>
            {data.unread > 0 && (
              <button className="btn btn--ghost btn--small" disabled={busy} onClick={markAll}>
                تحديد الكل كمقروء
              </button>
            )}
            <button className="btn btn--ghost btn--small" onClick={load}>تحديث</button>
          </div>
          {data.items.length === 0 && <p className="empty-note">لا توجد إشعارات.</p>}
          <ul className="notice-list">
            {data.items.map((n) => (
              <li key={n.id} className={`notice ${n.readAt ? '' : 'notice--unread'}`}>
                <span className="member__role">{kindAr(n.kind)}</span>
                <p>{notificationText(n)}</p>
                <time className="fine-print" dateTime={new Date(n.createdAt).toISOString()}>
                  {new Date(n.createdAt).toLocaleString('ar-EG')}
                </time>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
