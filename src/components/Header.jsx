import { useApp } from '../state/AppContext'
import { greeting } from '../lib/format'

const LABELS = {
  pending: 'pending',
  syncing: 'syncing…',
  synced: 'synced',
  failed: 'failed'
}

export default function Header() {
  const { profile, online, pending, syncStatus, syncState, lastSync, flush } = useApp()

  const name = profile?.nickname || profile?.display_name
  // Offline is a connectivity fact; the four sync states describe the queue.
  const status = syncStatus
  const syncLabel = !online
    ? pending.count > 0
      ? `${pending.count} pending · offline`
      : 'offline'
    : LABELS[status]
  const retryHint =
    syncState?.nextRetryAt && status === 'failed'
      ? ` Next automatic retry ${new Date(syncState.nextRetryAt).toLocaleTimeString()}.`
      : ''
  const titleText = lastSync
    ? `Last synced ${new Date(lastSync).toLocaleTimeString()}`
    : 'Not synced yet'

  return (
    <header className="header">
      <div className="header__brand">
        <span className="header__crest" aria-hidden="true">
          <img src="/icon.svg" alt="" width="34" height="34" />
        </span>
        <div className="header__titles">
          <span className="header__wordmark">BILLION ESTE8FAR</span>
          <span className="header__greeting">
            {greeting()}
            {name ? `, ${name}` : ''}
          </span>
        </div>
      </div>

      <button
        className={`sync-pill is-${status} ${online ? 'is-on' : 'is-off'}`}
        onClick={() => flush()}
        title={`${titleText}${retryHint}`}
        aria-label={`Sync status: ${syncLabel}.${retryHint} Tap to sync now.`}
      >
        <span className="sync-pill__dot" aria-hidden="true" />
        <span className="sync-pill__label">{syncLabel}</span>
      </button>
    </header>
  )
}
