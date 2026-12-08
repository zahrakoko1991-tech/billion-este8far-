import { useApp } from '../state/AppContext'
import { greeting } from '../lib/format'

export default function Header() {
  const { profile, online, pending, syncing, lastSync, flush } = useApp()

  const name = profile?.nickname || profile?.display_name
  const syncLabel = !online
    ? pending.count > 0
      ? `${pending.count} queued`
      : 'offline'
    : syncing
      ? 'syncing…'
      : pending.count > 0
        ? `${pending.count} pending`
        : lastSync
          ? 'synced'
          : 'ready'

  return (
    <header className="header">
      <div className="header__brand">
        <span className="header__crest" aria-hidden="true">
          <img src="/icon.svg" alt="" width="34" height="34" />
        </span>
        <div className="header__titles">
          <span className="header__wordmark">ROYAL ISTIGHFAR</span>
          <span className="header__greeting">
            {greeting()}
            {name ? `, ${name}` : ''}
          </span>
        </div>
      </div>

      <button
        className={`sync-pill ${online ? 'is-on' : 'is-off'} ${syncing ? 'is-busy' : ''}`}
        onClick={() => flush()}
        title={lastSync ? `Last synced ${new Date(lastSync).toLocaleTimeString()}` : 'Not synced yet'}
        aria-label={`Sync status: ${syncLabel}. Tap to sync now.`}
      >
        <span className="sync-pill__dot" aria-hidden="true" />
        <span className="sync-pill__label">{syncLabel}</span>
      </button>
    </header>
  )
}
