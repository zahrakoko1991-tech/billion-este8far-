import { useEffect, useRef, useState } from 'react'
import { useApp } from '../state/AppContext'
import SectionTitle from '../components/SectionTitle'
import { fmt } from '../lib/format'
import { browserBackupAdapter } from '../lib/backupAdapter'
import {
  exportLocalBackup,
  parseBackupText,
  verifyBackup,
  planRestore,
  restoreBackup,
  MAX_BACKUP_BYTES
} from '../lib/backup'

const APP_VERSION = '1.0.0'

function downloadText(filename, text) {
  const blob = new Blob([text], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

const IDENTITY_TEXT = {
  match: 'Same device identity as this device.',
  adopt: 'This device has no identity yet; it will take the backup’s identity.',
  mismatch: 'This backup belongs to a DIFFERENT device identity. Restore is blocked to keep taps attributed correctly.',
  none: 'Backup has no device identity.'
}

export default function BackupCenter() {
  const { refreshQueue, pending, online, flush } = useApp()
  const fileRef = useRef(null)

  const [localSummary, setLocalSummary] = useState(null)
  const [exp, setExp] = useState(null) // export outcome
  const [busy, setBusy] = useState('') // '', 'export', 'verify', 'restore'
  const [file, setFile] = useState(null) // { name, size }
  const [loaded, setLoaded] = useState(null) // { doc, verification, plan }
  const [confirmed, setConfirmed] = useState(false)
  const [restoreOutcome, setRestoreOutcome] = useState(null)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState(null)

  async function refreshLocal() {
    const records = await browserBackupAdapter.snapshot()
    setLocalSummary({
      records: records.length,
      totalAmount: records.reduce((a, r) => a + (Number(r.amount) || 0), 0)
    })
  }

  useEffect(() => {
    refreshLocal().catch(() => setLocalSummary(null))
  }, [pending.count])

  async function runExport() {
    setBusy('export')
    setError('')
    setExp(null)
    try {
      const result = await exportLocalBackup(browserBackupAdapter, { appVersion: APP_VERSION })
      setExp(result)
      if (result.success) downloadText(result.filename, result.json)
      else setError(result.error)
    } catch (err) {
      setError(`Export failed: ${err.message}. Nothing was changed.`)
    } finally {
      setBusy('')
    }
  }

  async function onPickFile(e) {
    const picked = e.target.files?.[0]
    setLoaded(null)
    setConfirmed(false)
    setRestoreOutcome(null)
    setError('')
    if (!picked) {
      setFile(null)
      return
    }
    setFile({ name: picked.name, size: picked.size })
    if (picked.size > MAX_BACKUP_BYTES) {
      setError('This file is too large to be a backup. Nothing was read.')
      return
    }
    setBusy('verify')
    try {
      const text = await picked.text()
      const { doc, error: parseError } = parseBackupText(text)
      if (parseError) {
        setError(`${parseError}. Nothing was changed.`)
        return
      }
      const verification = await verifyBackup(doc)
      const localRecords = await browserBackupAdapter.snapshot()
      const localUserId = await browserBackupAdapter.readLocal('ri_user_id')
      const plan = verification.ok && doc.records
        ? planRestore({ backup: doc, localRecords, localUserId })
        : null
      setLoaded({ doc, verification, plan })
    } catch (err) {
      setError(`Could not read the backup: ${err.message}`)
    } finally {
      setBusy('')
    }
  }

  async function runRestore() {
    if (!loaded?.verification.ok || !loaded.plan?.canRestore || !confirmed) return
    setBusy('restore')
    setError('')
    setProgress(null)
    try {
      const before = await browserBackupAdapter.snapshot()
      const result = await restoreBackup(browserBackupAdapter, loaded.doc, {
        onProgress: (p) => setProgress(p)
      })
      setRestoreOutcome({ ...result, localBeforeAmount: before.length, syncStarted: false })
      await refreshQueue()
      await refreshLocal()
      // Restored records are ordinary queue items. Send them now if we can;
      // otherwise the engine's normal online/visibility triggers send them.
      if (online && result.verified.missing === 0) {
        setRestoreOutcome((o) => ({ ...o, syncStarted: true }))
        await flush()
        await refreshQueue()
        await refreshLocal()
      }
    } catch (err) {
      const p = err.partial
      setError(
        `Restore stopped: ${err.message}.` +
          (p ? ` ${p.added} record(s) were already added and are kept. ` : ' ') +
          'Nothing was deleted. Run the restore again; records already added will be skipped.'
      )
      await refreshQueue()
      await refreshLocal()
    } finally {
      setBusy('')
      setProgress(null)
    }
  }

  const canRestore = Boolean(loaded?.verification.ok && loaded.plan?.canRestore && confirmed && busy === '')

  return (
    <div className="screen">
      <SectionTitle eyebrow="Safety" title="Backup & restore" arabic="النسخ الاحتياطي" />

      {/* Current local state */}
      <div className="card">
        <div className="card__head">
          <span className="card__title">On this device now</span>
        </div>
        <ul className="totals-list">
          <li>
            <span>Queued contributions</span>
            <strong>{localSummary ? fmt(localSummary.records) : '…'}</strong>
          </li>
          <li>
            <span>Total amount</span>
            <strong>{localSummary ? fmt(localSummary.totalAmount) : '…'}</strong>
          </li>
        </ul>
        <p className="fine-print">Nothing on this screen deletes or clears local data.</p>
      </div>

      {/* Export */}
      <div className="card">
        <div className="card__head">
          <span className="card__title">1. Export a backup</span>
        </div>
        <p>
          Creates a JSON file with every queued contribution (ID, amount, time), your device identity,
          and a checksum. The file is verified before the download starts.
        </p>
        <button className="btn btn--gold" onClick={runExport} disabled={busy !== ''}>
          {busy === 'export' ? 'Exporting…' : 'Export backup'}
        </button>
        {exp?.success && (
          <div className="fine-print" role="status">
            <p>
              Verified ✓ — {fmt(exp.counts.records)} record(s), total {fmt(exp.counts.totalAmount)}.
            </p>
            <p>
              File: <code>{exp.filename}</code>
              <br />
              Checksum (SHA-256): <code>{exp.counts.checksum.slice(0, 16)}…</code>
            </p>
          </div>
        )}
      </div>

      {/* Verify and restore */}
      <div className="card">
        <div className="card__head">
          <span className="card__title">2. Verify and restore a backup</span>
        </div>
        <p>
          Choose a backup file. It is checked first; nothing is written until you confirm. Restore only
          adds records that are missing here.
        </p>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          onChange={onPickFile}
          disabled={busy !== ''}
          aria-label="Choose backup file"
        />
        {file && <p className="fine-print">Selected: {file.name} ({Math.round(file.size / 1024)} KB)</p>}
        {busy === 'verify' && <p className="fine-print">Verifying…</p>}

        {loaded && (
          <div className="fine-print" role="region" aria-label="Backup verification">
            <ul className="totals-list">
              <li>
                <span>Verification</span>
                <strong className={loaded.verification.ok ? '' : 'is-warn'}>
                  {loaded.verification.ok ? 'Passed ✓' : 'Failed ✗'}
                </strong>
              </li>
              <li>
                <span>Exported</span>
                <strong>{loaded.verification.summary.exportedAt ?? '—'}</strong>
              </li>
              <li>
                <span>Records in file</span>
                <strong>{fmt(loaded.verification.summary.records)}</strong>
              </li>
              <li>
                <span>Total amount in file</span>
                <strong>{fmt(loaded.verification.summary.totalAmount)}</strong>
              </li>
              <li>
                <span>Unique IDs</span>
                <strong>{fmt(loaded.verification.summary.uniqueIds)}</strong>
              </li>
              <li>
                <span>Checksum</span>
                <strong className={loaded.verification.summary.checksumOk ? '' : 'is-warn'}>
                  {loaded.verification.summary.checksumOk ? 'Matches ✓' : 'Mismatch ✗'}
                </strong>
              </li>
            </ul>

            {loaded.verification.errors.length > 0 && (
              <ul className="is-warn">
                {loaded.verification.errors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            )}

            {loaded.plan && (
              <>
                <p>
                  Already on this device: <strong>{fmt(loaded.plan.alreadyPresent.length)}</strong>
                  <br />
                  Will be added: <strong>{fmt(loaded.plan.toAdd.length)}</strong> (amount{' '}
                  {fmt(loaded.plan.addAmount)})
                  <br />
                  Conflicts (same ID, different content — local copy kept):{' '}
                  <strong>{fmt(loaded.plan.conflicts.length)}</strong>
                  <br />
                  Identity: {IDENTITY_TEXT[loaded.plan.identity]}
                </p>

                {loaded.plan.canRestore && (
                  <>
                    <label className="radio-row">
                      <input
                        type="checkbox"
                        checked={confirmed}
                        onChange={(e) => setConfirmed(e.target.checked)}
                      />
                      <span className="radio-row__text">
                        <span className="radio-row__label">
                          I understand this adds {fmt(loaded.plan.toAdd.length)} missing record(s) and
                          deletes or changes nothing already on this device.
                        </span>
                      </span>
                    </label>
                    <button className="btn btn--gold" onClick={runRestore} disabled={!canRestore}>
                      {busy === 'restore'
                        ? `Restoring… ${progress ? `${fmt(progress.done)} / ${fmt(progress.total)}` : ''}`
                        : `Restore ${fmt(loaded.plan.toAdd.length)} record(s)`}
                    </button>
                  </>
                )}
                {loaded.plan.toAdd.length === 0 && loaded.verification.ok && (
                  <p>Nothing to restore: every record in this file is already on this device.</p>
                )}
              </>
            )}
          </div>
        )}

        {restoreOutcome && (
          <div className="fine-print" role="status">
            <p>
              Restore complete. Added {fmt(restoreOutcome.added)}; skipped {fmt(restoreOutcome.existing)} already
              present.
            </p>
            <p>
              {restoreOutcome.syncStarted
                ? 'Sync started now for the restored records.'
                : online
                  ? 'Restored records will sync automatically.'
                  : 'Offline: restored records will sync when the connection returns.'}
            </p>
            <p>
              Verified on device: {fmt(restoreOutcome.verified.present)} present, {fmt(restoreOutcome.verified.missing)}{' '}
              missing, {fmt(restoreOutcome.verified.conflicts)} conflicts.
              {restoreOutcome.lostFromBefore === 0
                ? ' No existing record was removed.'
                : ` WARNING: ${restoreOutcome.lostFromBefore} existing record(s) are no longer present.`}
            </p>
          </div>
        )}

        {error && (
          <p className="fine-print is-warn" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  )
}
