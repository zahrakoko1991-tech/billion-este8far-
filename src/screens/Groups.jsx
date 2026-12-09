import { useEffect, useState } from 'react'
import { useApp } from '../state/AppContext'
import SectionTitle from '../components/SectionTitle'
import ProgressFiligree from '../components/ProgressFiligree'
import { fmt, fmtCompact } from '../lib/format'

export default function Groups() {
  const {
    groups, prefs, loadGroup, createGroup, joinGroup, leaveGroup, savePrefs
  } = useApp()
  const [view, setView] = useState('list') // list | detail | create | join
  const [detail, setDetail] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({ name: '', goal: 100000, code: '' })

  async function openDetail(id) {
    setError('')
    setBusy(true)
    try {
      setDetail(await loadGroup(id))
      setView('detail')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function submitCreate(e) {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      const g = await createGroup(form.name, Number(form.goal) || 100000)
      setDetail(g)
      setView('detail')
      setForm({ ...form, name: '' })
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function submitJoin(e) {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      const g = await joinGroup(form.code.trim().toUpperCase())
      setDetail(g)
      setView('detail')
      setForm({ ...form, code: '' })
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function doLeave() {
    setError('')
    setBusy(true)
    try {
      await leaveGroup(detail.id)
      setDetail(null)
      setView('list')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  function toggleActive() {
    const next = prefs.activeGroup === detail?.id ? null : detail?.id
    savePrefs({ activeGroup: next })
  }

  async function copyInvite() {
    const url = `${window.location.origin}/#/groups?code=${detail.inviteCode}`
    try {
      await navigator.clipboard.writeText(url)
      setDetail({ ...detail, copied: true })
      setTimeout(() => setDetail((d) => d && { ...d, copied: false }), 2000)
    } catch {
      /* clipboard blocked — code is visible anyway */
    }
  }

  // Deep-link: #/groups?code=XXXXXX pre-fills the join form.
  useEffect(() => {
    const m = window.location.hash.match(/code=([A-Z0-9]{6})/i)
    if (m) {
      setForm((f) => ({ ...f, code: m[1].toUpperCase() }))
      setView('join')
    }
  }, [])

  return (
    <div className="screen">
      <SectionTitle eyebrow="Family & friends" title="Private Circles" arabic="حلقات خاصة" />

      {error && (
        <div className="inline-error" role="alert">
          {error}
        </div>
      )}

      {view === 'list' && (
        <>
          {groups.length === 0 ? (
            <div className="card empty-card">
              <p className="empty-note">
                No circles yet. Create one for your family or friends — or join with an
                invite code. Contributions respect each member's privacy choice.
              </p>
            </div>
          ) : (
            <ul className="group-list">
              {groups.map((g) => (
                <li key={g.id}>
                  <button className="group-card" onClick={() => openDetail(g.id)}>
                    <span className="group-card__top">
                      <span className="group-card__name">{g.name}</span>
                      {g.invite_code && <span className="group-card__code">{g.invite_code}</span>}
                    </span>
                    <ProgressFiligree value={g.total} max={g.goal} size="sm" compact />
                    <span className="group-card__meta">
                      {g.members} member{g.members === 1 ? '' : 's'} · you: {fmt(g.my_total)}
                      {prefs.activeGroup === g.id && (
                        <span className="group-card__active">counting here</span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="action-pair">
            <button className="btn btn--gold" onClick={() => setView('create')}>
              Create circle
            </button>
            <button className="btn btn--ghost" onClick={() => setView('join')}>
              Join with code
            </button>
          </div>
        </>
      )}

      {view === 'create' && (
        <form className="card form-card" onSubmit={submitCreate}>
          <h3 className="form-card__title">Create a private circle</h3>
          <label className="field-label" htmlFor="g-name">
            Name
          </label>
          <input
            id="g-name"
            className="field"
            type="text"
            maxLength={60}
            required
            placeholder="e.g. Family of Ibrahim"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
          <label className="field-label" htmlFor="g-goal">
            Shared goal
          </label>
          <input
            id="g-goal"
            className="field"
            type="number"
            min={1}
            max={1000000000}
            value={form.goal}
            onChange={(e) => setForm({ ...form, goal: e.target.value })}
          />
          <div className="action-pair">
            <button className="btn btn--gold" disabled={busy}>
              {busy ? 'Creating…' : 'Create'}
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => setView('list')}>
              Back
            </button>
          </div>
        </form>
      )}

      {view === 'join' && (
        <form className="card form-card" onSubmit={submitJoin}>
          <h3 className="form-card__title">Join with invite code</h3>
          <label className="field-label" htmlFor="g-code">
            6-character code
          </label>
          <input
            id="g-code"
            className="field field--code"
            type="text"
            maxLength={6}
            required
            autoCapitalize="characters"
            placeholder="ABC123"
            value={form.code}
            onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
          />
          <div className="action-pair">
            <button className="btn btn--gold" disabled={busy}>
              {busy ? 'Joining…' : 'Join'}
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => setView('list')}>
              Back
            </button>
          </div>
        </form>
      )}

      {view === 'detail' && detail && (
        <>
          <div className="card">
            <div className="card__head">
              <span className="card__title">{detail.name}</span>
              {detail.inviteCode && (
                <button className="chip chip--copy" onClick={copyInvite}>
                  {detail.copied ? 'Copied ✓' : `Code ${detail.inviteCode}`}
                </button>
              )}
            </div>
            <ProgressFiligree value={detail.total} max={detail.goal} label="Circle progress" compact />
            <div className="action-pair action-pair--tight">
              <button
                className={`btn ${prefs.activeGroup === detail.id ? 'btn--emerald' : 'btn--ghost'}`}
                onClick={toggleActive}
              >
                {prefs.activeGroup === detail.id ? '✓ Counting for this circle' : 'Count for this circle'}
              </button>
              <button className="btn btn--ghost" onClick={doLeave} disabled={busy}>
                Leave
              </button>
            </div>
          </div>

          <div className="card">
            <div className="card__head">
              <span className="card__title">Members</span>
              <span className="card__sub">{detail.members.length}</span>
            </div>
            <ul className="member-list">
              {detail.members.map((m) => (
                <li key={m.userId} className={`member ${m.isViewer ? 'is-you' : ''}`}>
                  <span className="member__seal" aria-hidden="true">
                    {m.anonymous ? '◇' : '✦'}
                  </span>
                  <span className="member__name">
                    {m.label}
                    {m.isViewer && ' (you)'}
                    {m.role === 'owner' && <span className="member__role">keeper</span>}
                  </span>
                  <span className="member__total">{fmt(m.total)}</span>
                </li>
              ))}
            </ul>
            <p className="fine-print">
              Each member chooses whether their name, nickname, or anonymity is shown —
              enforced server-side, not just in the UI.
            </p>
          </div>

          <button className="btn btn--ghost" onClick={() => setView('list')}>
            ← All circles
          </button>
        </>
      )}
    </div>
  )
}
