import { useEffect, useState } from 'react'
import { useApp } from '../state/AppContext'
import { api } from '../lib/api'
import SectionTitle from '../components/SectionTitle'
import Toggle from '../components/Toggle'
import { fmt, relTime } from '../lib/format'

const PRIVACY = [
  { value: 2, label: 'Show my name', hint: 'Members see your display name' },
  { value: 1, label: 'Show my nickname', hint: 'Members see your nickname (or name)' },
  { value: 0, label: 'Stay anonymous', hint: 'Members see “Anonymous”' }
]

export default function Profile() {
  const {
    userId, session, profile, prefs, saveProfile, savePrefs,
    pending, lastSync, flush, syncing, syncError, syncStatus, online, loadError, bootstrap,
    retryParked
  } = useApp()

  const [form, setForm] = useState({ displayName: '', nickname: '', privacyMode: 1 })
  const [saved, setSaved] = useState('')
  const [exportMsg, setExportMsg] = useState('')
  const [goalDraft, setGoalDraft] = useState(String(prefs.dailyGoal || 1000))

  useEffect(() => {
    if (profile) {
      setForm({
        displayName: profile.display_name || '',
        nickname: profile.nickname || '',
        privacyMode: profile.privacy_mode ?? 1
      })
    }
  }, [profile])

  useEffect(() => {
    setGoalDraft(String(prefs.dailyGoal || 1000))
  }, [prefs.dailyGoal])

  function commitGoal() {
    const n = Number(goalDraft)
    if (Number.isFinite(n) && n >= 1 && n <= 1000000) {
      if (n !== prefs.dailyGoal) savePrefs({ dailyGoal: Math.round(n) })
    } else {
      setGoalDraft(String(prefs.dailyGoal || 1000)) // revert invalid draft
    }
  }

  async function submitProfile(e) {
    e.preventDefault()
    const ok = await saveProfile(form)
    setSaved(ok ? 'Profile saved' : 'Could not save — server unreachable')
    setTimeout(() => setSaved(''), 2500)
  }

  async function toggleReminders(on) {
    if (on && 'Notification' in window && Notification.permission === 'default') {
      try {
        const res = await Notification.requestPermission()
        if (res !== 'granted') {
          setSaved('Notifications blocked by the browser')
          setTimeout(() => setSaved(''), 3000)
          return
        }
      } catch {
        /* ignore */
      }
    }
    savePrefs({ reminders: on })
  }

  async function exportData() {
    setExportMsg('')
    try {
      const res = await api.exportFetch(userId)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `royal-istighfar-export-${userId}.json`
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 4000)
      setExportMsg('Full export downloaded — your data, your hands.')
    } catch (err) {
      setExportMsg(`Export failed: ${err.message}`)
    }
  }

  return (
    <div className="screen">
      <SectionTitle eyebrow="Your chamber" title="Profile & Settings" arabic="الإعدادات" />

      {/* Identity */}
      <form className="card form-card" onSubmit={submitProfile}>
        <div className="profile-seal" aria-hidden="true">
          <img src="/icon.svg" alt="" width="52" height="52" />
        </div>
        <label className="field-label" htmlFor="p-name">
          Display name
        </label>
        <input
          id="p-name"
          className="field"
          type="text"
          maxLength={60}
          placeholder="e.g. Ibrahim"
          value={form.displayName}
          onChange={(e) => setForm({ ...form, displayName: e.target.value })}
        />
        <label className="field-label" htmlFor="p-nick">
          Nickname (shown to groups)
        </label>
        <input
          id="p-nick"
          className="field"
          type="text"
          maxLength={40}
          placeholder="e.g. Abu Yusuf"
          value={form.nickname}
          onChange={(e) => setForm({ ...form, nickname: e.target.value })}
        />

        <fieldset className="radio-set">
          <legend className="field-label">In group member lists</legend>
          {PRIVACY.map((p) => (
            <label key={p.value} className={`radio-row ${form.privacyMode === p.value ? 'is-active' : ''}`}>
              <input
                type="radio"
                name="privacy"
                value={p.value}
                checked={form.privacyMode === p.value}
                onChange={() => setForm({ ...form, privacyMode: p.value })}
              />
              <span className="radio-row__text">
                <span className="radio-row__label">{p.label}</span>
                <span className="radio-row__hint">{p.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>

        <button className="btn btn--gold" disabled={!online}>
          Save profile
        </button>
        {saved && <p className="fine-print">{saved}</p>}
      </form>

      {/* Counting preferences */}
      <div className="card">
        <div className="card__head">
          <span className="card__title">Counting</span>
        </div>
        <label className="field-label" htmlFor="p-step">
          Default step per tap
        </label>
        <select
          id="p-step"
          className="field"
          value={prefs.step}
          onChange={(e) => savePrefs({ step: Number(e.target.value) })}
        >
          {[1, 5, 10, 25, 50].map((s) => (
            <option key={s} value={s}>
              +{s}
            </option>
          ))}
        </select>

        <label className="field-label" htmlFor="p-goal">
          Daily goal
        </label>
        {/* Local draft + save on blur/Enter: avoids a PUT per keystroke
            and the transient goal=1 state while the field is empty. */}
        <input
          id="p-goal"
          className="field"
          type="number"
          min={1}
          max={1000000}
          value={goalDraft}
          onChange={(e) => setGoalDraft(e.target.value)}
          onBlur={commitGoal}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              commitGoal()
            }
          }}
        />

        <Toggle
          id="p-haptic"
          label="Haptic feedback"
          hint="Subtle vibration on each tap"
          checked={prefs.haptic}
          onChange={(v) => savePrefs({ haptic: v })}
        />
        <Toggle
          id="p-sound"
          label="Acoustic click"
          hint="A soft engraved tick (synthesized, offline)"
          checked={prefs.sound}
          onChange={(v) => savePrefs({ sound: v })}
        />
        <Toggle
          id="p-reminders"
          label="Dhikr reminders"
          hint="Daily notification to keep your streak"
          checked={prefs.reminders}
          onChange={toggleReminders}
        />
      </div>

      {/* Sync & data integrity */}
      <div className="card">
        <div className="card__head">
          <span className="card__title">Sync & data</span>
          <span className={`card__sub ${online ? '' : 'is-warn'}`}>
            {online ? 'online' : 'offline'}
          </span>
        </div>
        <ul className="totals-list">
          <li>
            <span>Queued taps awaiting sync</span>
            <strong>{fmt(pending.count)}</strong>
          </li>
          <li>
            <span>Sync state</span>
            <strong className={syncStatus === 'failed' ? 'is-warn' : ''}>{syncStatus}</strong>
          </li>
          <li>
            <span>Parked (needs attention)</span>
            <strong className={pending.parked ? 'is-warn' : ''}>{fmt(pending.parked)}</strong>
          </li>
          <li>
            <span>Last successful sync</span>
            <strong>{relTime(lastSync)}</strong>
          </li>
          <li>
            <span>Queued amount (today / total)</span>
            <strong>
              {fmt(pending.daily)} / {fmt(pending.lifetime)}
            </strong>
          </li>
        </ul>
        {syncError && <p className="fine-print is-warn">Last error: {syncError}</p>}
        <div className="action-pair action-pair--tight">
          <button className="btn btn--gold" onClick={() => flush()} disabled={syncing || !online}>
            {syncing ? 'Syncing…' : 'Sync now'}
          </button>
          {pending.parked > 0 && (
            <button className="btn btn--ghost" onClick={() => retryParked()} disabled={syncing || !online}>
              Retry {pending.parked} parked
            </button>
          )}
          <button className="btn btn--ghost" onClick={() => bootstrap()}>
            Refresh from server
          </button>
        </div>
        <p className="fine-print">
          Taps are stored in an IndexedDB queue with unique idempotency keys before they ever
          touch the network — closing the app, going offline, or a failed request can never
          lose or double-count a tap.
        </p>
      </div>

      {/* Export */}
      <div className="card note-card">
        <div className="card__head">
          <span className="card__title">Your data</span>
        </div>
        <p>
          Download a complete JSON export of your profile, settings, and every recorded
          transaction.
        </p>
        <button className="btn btn--ghost" onClick={exportData}>
          Export my data
        </button>
        {exportMsg && <p className="fine-print">{exportMsg}</p>}
      </div>

      {/* Local backup & restore (device queue) */}
      <div className="card note-card">
        <div className="card__head">
          <span className="card__title">Backup & restore</span>
        </div>
        <p>
          Save this device’s unsent contributions to a verified file, or restore one. Restore only adds
          missing records; it never deletes anything.
        </p>
        <a className="btn btn--ghost" href="#/backup">
          Open backup & restore
        </a>
      </div>

      <div className="card note-card">
        <div className="card__head">
          <span className="card__title">Account</span>
        </div>
        <p>
          {session
            ? `Signed in as ${session.email}. Your contributions sync to this account.`
            : 'Create an account or sign in to keep your contributions and groups across devices.'}
        </p>
        <a className="btn btn--ghost" href="#/account">
          {session ? 'Manage account' : 'Sign in or create account'}
        </a>
      </div>

      <div className="card note-card">
        <div className="card__head">
          <span className="card__title">About</span>
        </div>
        <p className="fine-print">
          BILLION ESTE8FAR · device identity <code>{userId}</code>
          <br />
          No passwords, no trackers, no third-party analytics. Backups: <code>npm run backup</code>.
        </p>
      </div>
    </div>
  )
}
