// Account screen (Arabic, RTL): sign in, create an account, and manage the
// signed-in session. All requests go through the account API; nothing here is
// stored except the session token (see AppContext).
import { useEffect, useState } from 'react'
import { useApp } from '../state/AppContext'
import { adminApi } from '../lib/compete'

const MIN_PASSWORD = 10

/** Turns an API or network error into a clear Arabic message. */
export function arabicAuthError(err, context = 'login') {
  const msg = String(err?.message || '')
  if (msg === 'PENDING_SYNC') {
    return 'لديك مساهمات لم تُرفع بعد إلى الخادم. انتظر حتى تكتمل المزامنة ثم حاول مرة أخرى.'
  }
  if (!err?.status) return 'تعذّر الوصول إلى الخادم. تحقق من الاتصال بالإنترنت وحاول مرة أخرى.'
  switch (err.status) {
    case 429:
      return 'محاولات كثيرة. انتظر دقيقة ثم حاول مرة أخرى.'
    case 401:
      if (context === 'password') return 'كلمة المرور الحالية غير صحيحة.'
      if (context === 'session') return 'انتهت جلستك. سجّل الدخول مرة أخرى.'
      return 'البريد الإلكتروني أو كلمة المرور غير صحيحة.'
    case 403:
      return 'هذا الحساب موقوف. تواصل مع الدعم.'
    case 409:
      if (/device/i.test(msg)) return 'هذا الجهاز مرتبط بحساب بالفعل.'
      return 'هذا البريد الإلكتروني مسجل بالفعل. سجّل الدخول بدلًا من ذلك.'
    case 400:
      if (/valid email/i.test(msg)) return 'أدخل بريدًا إلكترونيًا صحيحًا.'
      if (/at least/i.test(msg)) return `كلمة المرور يجب ألا تقل عن ${MIN_PASSWORD} أحرف.`
      if (/letter and a digit/i.test(msg)) return 'كلمة المرور يجب أن تحتوي على حرف ورقم على الأقل.'
      return 'تعذّر إتمام الطلب. تحقق من البيانات المدخلة.'
    default:
      return 'حدث خطأ غير متوقع. حاول مرة أخرى.'
  }
}

function AuthForms() {
  const { signIn } = useApp()
  const [mode, setMode] = useState('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const isRegister = mode === 'register'

  async function submit(e) {
    e.preventDefault()
    setError('')
    if (!email.trim()) return setError('أدخل البريد الإلكتروني.')
    if (!password) return setError('أدخل كلمة المرور.')
    if (isRegister && password.length < MIN_PASSWORD) {
      return setError(`كلمة المرور يجب ألا تقل عن ${MIN_PASSWORD} أحرف.`)
    }
    setBusy(true)
    try {
      await signIn(mode, email.trim(), password)
      setPassword('')
      window.location.hash = '#/'
    } catch (err) {
      setError(arabicAuthError(err, 'login'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card auth-card" aria-labelledby="auth-title">
      <div className="auth-tabs" role="tablist" aria-label="اختر الإجراء">
        <button
          type="button"
          role="tab"
          aria-selected={!isRegister}
          className={`auth-tab ${!isRegister ? 'is-active' : ''}`}
          onClick={() => {
            setMode('login')
            setError('')
          }}
        >
          تسجيل الدخول
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={isRegister}
          className={`auth-tab ${isRegister ? 'is-active' : ''}`}
          onClick={() => {
            setMode('register')
            setError('')
          }}
        >
          إنشاء حساب
        </button>
      </div>

      <h2 id="auth-title" className="auth-title">
        {isRegister ? 'أنشئ حسابك' : 'مرحبًا بعودتك'}
      </h2>
      <p className="auth-lead">
        {isRegister
          ? 'سينشئ الحساب هوية آمنة جديدة لحفظ مساهماتك ومجموعاتك. المساهمات السابقة غير الموثقة ستبقى محليًا على هذا الجهاز ولن تُنقل إلى الحساب.'
          : 'سجّل الدخول لاستعادة مساهمات هذا الحساب ومجموعاته. العد دون تسجيل دخول يبقى محليًا ولا يُرفع إلى السحابة.'}
      </p>

      <form className="auth-form" onSubmit={submit} noValidate>
        <label className="auth-label" htmlFor="auth-email">
          البريد الإلكتروني
        </label>
        <input
          id="auth-email"
          className="field auth-input"
          type="email"
          dir="ltr"
          inputMode="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />

        <label className="auth-label" htmlFor="auth-password">
          كلمة المرور
        </label>
        <input
          id="auth-password"
          className="field auth-input"
          type="password"
          dir="ltr"
          autoComplete={isRegister ? 'new-password' : 'current-password'}
          minLength={isRegister ? MIN_PASSWORD : undefined}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        {isRegister && (
          <p className="auth-hint">
            {MIN_PASSWORD} أحرف على الأقل، وتحتوي على حرف ورقم.
          </p>
        )}

        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}

        <button type="submit" className="btn btn--gold auth-submit" disabled={busy}>
          {busy ? 'جارٍ التنفيذ…' : isRegister ? 'إنشاء الحساب' : 'تسجيل الدخول'}
        </button>
      </form>
    </section>
  )
}

function SignedIn() {
  const { session, signOut, signOutEverywhere, changePassword } = useApp()
  const [isAdmin, setIsAdmin] = useState(false)
  useEffect(() => {
    adminApi.me().then((m) => setIsAdmin(Boolean(m.isAdmin))).catch(() => setIsAdmin(false))
  }, [])
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')

  async function run(key, fn, done) {
    setBusy(key)
    setError('')
    setNotice('')
    try {
      await fn()
      if (done) setNotice(done)
    } catch (err) {
      setError(arabicAuthError(err, key === 'password' ? 'password' : 'session'))
    } finally {
      setBusy('')
    }
  }

  async function submitPassword(e) {
    e.preventDefault()
    if (next.length < MIN_PASSWORD) return setError(`كلمة المرور الجديدة يجب ألا تقل عن ${MIN_PASSWORD} أحرف.`)
    await run(
      'password',
      async () => {
        const r = await changePassword(current, next)
        setCurrent('')
        setNext('')
        setNotice(
          r.otherSessionsRevoked > 0
            ? `تم تغيير كلمة المرور. تم تسجيل الخروج من ${r.otherSessionsRevoked} جلسة أخرى.`
            : 'تم تغيير كلمة المرور.'
        )
      },
      null
    )
  }

  return (
    <>
      <section className="card auth-card" aria-labelledby="account-title">
        <h2 id="account-title" className="auth-title">حسابك</h2>
        <dl className="auth-facts">
          <dt>البريد الإلكتروني</dt>
          <dd dir="ltr">{session.email}</dd>
          <dt>تنتهي الجلسة في</dt>
          <dd>{new Date(session.expiresAt).toLocaleDateString('ar-EG')}</dd>
        </dl>

        <nav className="quick-links" aria-label="أقسام الحساب">
          <a className="btn btn--ghost" href="#/competitions">المسابقات</a>
          <a className="btn btn--ghost" href="#/notifications">الإشعارات</a>
          {isAdmin && (
            <a className="btn btn--gold" href="#/admin">لوحة المشرف</a>
          )}
        </nav>

        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="auth-notice" role="status">
            {notice}
          </p>
        )}

        <div className="auth-actions">
          <button
            type="button"
            className="btn btn--ghost"
            disabled={!!busy}
            onClick={() => run('out', () => signOut(), null)}
          >
            {busy === 'out' ? 'جارٍ الخروج…' : 'تسجيل الخروج من هذا الجهاز'}
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            disabled={!!busy}
            onClick={() => run('all', () => signOutEverywhere(), null)}
          >
            {busy === 'all' ? 'جارٍ الخروج…' : 'تسجيل الخروج من كل الأجهزة'}
          </button>
        </div>
      </section>

      <section className="card auth-card" aria-labelledby="password-title">
        <h2 id="password-title" className="auth-title">تغيير كلمة المرور</h2>
        <form className="auth-form" onSubmit={submitPassword}>
          <label className="auth-label" htmlFor="pw-current">كلمة المرور الحالية</label>
          <input
            id="pw-current"
            className="field auth-input"
            type="password"
            dir="ltr"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            required
          />
          <label className="auth-label" htmlFor="pw-next">كلمة المرور الجديدة</label>
          <input
            id="pw-next"
            className="field auth-input"
            type="password"
            dir="ltr"
            autoComplete="new-password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            required
          />
          <p className="auth-hint">
            بعد التغيير يتم تسجيل الخروج من كل الأجهزة الأخرى.
          </p>
          <button type="submit" className="btn btn--gold auth-submit" disabled={!!busy}>
            {busy === 'password' ? 'جارٍ الحفظ…' : 'حفظ كلمة المرور الجديدة'}
          </button>
        </form>
      </section>
    </>
  )
}

export default function Account() {
  const { session } = useApp()
  return (
    <div className="screen auth-screen" dir="rtl" lang="ar">
      <header className="auth-head">
        <p className="auth-eyebrow">BILLION ESTE8FAR</p>
        <h1 className="auth-page-title">الحساب</h1>
      </header>
      {session ? <SignedIn /> : <AuthForms />}
      <p className="auth-fine">
        <a href="#/profile">الإعدادات</a> · <a href="/privacy.html">سياسة الخصوصية</a> ·{' '}
        <a href="/terms.html">شروط الاستخدام</a>
      </p>
    </div>
  )
}
