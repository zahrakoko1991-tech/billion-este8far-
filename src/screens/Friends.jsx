// Friends and group invitations (Arabic RTL). Friends are added only by a
// friend code, so there is no user search. A block is silent: the blocked
// person is never told, and their requests simply fail as "not found".
import { useCallback, useEffect, useState } from 'react'
import { socialApi, groupErrorAr } from '../lib/social'

function SignInCard() {
  return (
    <div className="card empty-card">
      <p className="empty-note">
        الأصدقاء والدعوات تحتاج إلى حساب. سجّل الدخول أو أنشئ حسابًا لتتمكن من إضافة أصدقائك.
      </p>
      <a className="btn btn--gold" href="#/account">
        تسجيل الدخول
      </a>
    </div>
  )
}

export default function FriendsPanel({ session, onChanged }) {
  const [data, setData] = useState(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)

  const load = useCallback(async () => {
    setData(await socialApi.overview())
  }, [])

  useEffect(() => {
    if (!session) return
    load().catch((err) => setError(groupErrorAr(err)))
  }, [session, load])

  if (!session) return <SignInCard />

  // Shared runner: reloads after a change; returns true on success.
  async function act(fn, msg = '') {
    setError('')
    setNotice('')
    setBusy(true)
    try {
      await fn()
      if (msg) setNotice(msg)
      await load()
      onChanged?.()
      return true
    } catch (err) {
      setError(groupErrorAr(err))
      return false
    } finally {
      setBusy(false)
    }
  }

  if (!data) {
    return (
      <div className="card empty-card">
        <p className="empty-note">جارٍ التحميل…</p>
      </div>
    )
  }

  async function addByCode(e) {
    e.preventDefault()
    const clean = code.trim().toUpperCase()
    if (await act(() => socialApi.sendRequest(clean), 'أُرسل طلب الصداقة.')) setCode('')
  }

  return (
    <>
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

      <div className="card">
        <div className="card__head">
          <span className="card__title">رمز الصداقة</span>
        </div>
        <p className="fine-print">شارك هذا الرمز مع من تعرفه. لا يمكن البحث عن الأشخاص بالاسم.</p>
        <div className="invite-row">
          <span className="invite-row__code" dir="ltr">{data.friendCode}</span>
          <button
            className="btn btn--ghost btn--small"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(data.friendCode)
                setCopied(true)
                setTimeout(() => setCopied(false), 2000)
              } catch {
                /* clipboard blocked: the code is shown above */
              }
            }}
          >
            {copied ? 'تم النسخ ✓' : 'نسخ'}
          </button>
          <button
            className="btn btn--ghost btn--small"
            disabled={busy}
            onClick={() => act(() => socialApi.rotateCode(), 'تم تغيير الرمز. الرمز القديم لم يعد صالحًا.')}
          >
            تغيير الرمز
          </button>
        </div>
      </div>

      <form className="card form-card" onSubmit={addByCode}>
        <h3 className="form-card__title">إضافة صديق</h3>
        <label className="field-label" htmlFor="f-code">رمز الصداقة (10 أحرف)</label>
        <input
          id="f-code"
          className="field field--code"
          type="text"
          maxLength={10}
          required
          autoCapitalize="characters"
          dir="ltr"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
        />
        <div className="action-pair">
          <button className="btn btn--gold" disabled={busy || code.trim().length !== 10}>
            إرسال طلب
          </button>
        </div>
      </form>

      {data.incoming.length > 0 && (
        <div className="card">
          <div className="card__head">
            <span className="card__title">طلبات واردة</span>
            <span className="card__sub">{data.incoming.length}</span>
          </div>
          <ul className="member-list">
            {data.incoming.map((r) => (
              <li key={r.userId} className="member">
                <span className="member__seal" aria-hidden="true">+</span>
                <span className="member__name">{r.label}</span>
                <button className="btn btn--gold btn--small" disabled={busy} onClick={() => act(() => socialApi.accept(r.userId), 'أصبحتما صديقين.')}>
                  قبول
                </button>
                <button className="btn btn--ghost btn--small" disabled={busy} onClick={() => act(() => socialApi.decline(r.userId))}>
                  رفض
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {data.outgoing.length > 0 && (
        <div className="card">
          <div className="card__head">
            <span className="card__title">طلبات أرسلتها</span>
            <span className="card__sub">{data.outgoing.length}</span>
          </div>
          <ul className="member-list">
            {data.outgoing.map((r) => (
              <li key={r.userId} className="member">
                <span className="member__seal" aria-hidden="true">…</span>
                <span className="member__name">{r.label}<span className="member__role">بانتظار الرد</span></span>
                <button className="btn btn--ghost btn--small" disabled={busy} onClick={() => act(() => socialApi.cancelRequest(r.userId), 'أُلغي الطلب.')}>
                  إلغاء
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="card">
        <div className="card__head">
          <span className="card__title">الأصدقاء</span>
          <span className="card__sub">{data.friends.length}</span>
        </div>
        {data.friends.length === 0 && <p className="fine-print">لا يوجد أصدقاء بعد.</p>}
        <ul className="member-list">
          {data.friends.map((f) => (
            <li key={f.userId} className="member">
              <span className="member__seal" aria-hidden="true">✦</span>
              <span className="member__name">{f.label}</span>
              <button className="btn btn--ghost btn--small" disabled={busy} onClick={() => act(() => socialApi.unfriend(f.userId), 'أُزيل الصديق.')}>
                إزالة
              </button>
              <button className="btn btn--ghost btn--small" disabled={busy} onClick={() => act(() => socialApi.block(f.userId), 'تم الحظر.')}>
                حظر
              </button>
            </li>
          ))}
        </ul>
      </div>

      {data.blocked.length > 0 && (
        <div className="card">
          <div className="card__head">
            <span className="card__title">المحظورون</span>
            <span className="card__sub">{data.blocked.length}</span>
          </div>
          <ul className="member-list">
            {data.blocked.map((b) => (
              <li key={b.userId} className="member">
                <span className="member__seal" aria-hidden="true">◇</span>
                <span className="member__name">{b.label}</span>
                <button className="btn btn--ghost btn--small" disabled={busy} onClick={() => act(() => socialApi.unblock(b.userId), 'أُلغي الحظر.')}>
                  إلغاء الحظر
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  )
}

export function InvitesPanel({ session, onAnswered, onOpenCircle }) {
  const [list, setList] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setList((await socialApi.myInvitations()).invitations)
  }, [])

  useEffect(() => {
    if (!session) return
    load().catch((err) => setError(groupErrorAr(err)))
  }, [session, load])

  if (!session) return <SignInCard />
  if (!list) {
    return (
      <div className="card empty-card">
        <p className="empty-note">جارٍ التحميل…</p>
      </div>
    )
  }

  async function answer(inv, decision) {
    setError('')
    setBusy(true)
    try {
      await socialApi.answerInvitation(inv.id, decision)
      await load()
      onAnswered?.()
      if (decision === 'accept') onOpenCircle?.(inv.groupId)
    } catch (err) {
      setError(groupErrorAr(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {error && (
        <div className="inline-error" role="alert">
          {error}
        </div>
      )}
      {list.length === 0 && (
        <div className="card empty-card">
          <p className="empty-note">لا توجد دعوات بانتظار ردك.</p>
        </div>
      )}
      {list.map((inv) => (
        <div key={inv.id} className="card invite-card">
          <div className="card__head">
            <span className="card__title">{inv.groupName}</span>
          </div>
          {inv.description && <p className="fine-print">{inv.description}</p>}
          <p className="fine-print">دعاك {inv.invitedBy}</p>
          <div className="action-pair">
            <button className="btn btn--gold" disabled={busy} onClick={() => answer(inv, 'accept')}>
              قبول الدعوة
            </button>
            <button className="btn btn--ghost" disabled={busy} onClick={() => answer(inv, 'decline')}>
              رفض
            </button>
          </div>
        </div>
      ))}
    </>
  )
}
