import { useEffect, useState } from 'react'
import { useApp } from './state/AppContext'
import Header from './components/Header'
import BottomNav from './components/BottomNav'
import Home from './screens/Home'
import Sebha from './screens/Sebha'
import Community from './screens/Community'
import Achievements from './screens/Achievements'
import Groups from './screens/Groups'
import Profile from './screens/Profile'
import BackupCenter from './screens/BackupCenter'
import Account from './screens/Account'
import Competitions from './screens/Competitions'
import Notifications from './screens/Notifications'
import Admin from './screens/Admin'

const ROUTES = {
  '/': Home,
  '/sebha': Sebha,
  '/community': Community,
  '/achievements': Achievements,
  '/groups': Groups,
  '/profile': Profile,
  '/backup': BackupCenter,
  '/account': Account,
  '/competitions': Competitions,
  '/notifications': Notifications,
  '/admin': Admin
}

function parseHash() {
  const h = window.location.hash.replace(/^#/, '').split('?')[0]
  return ROUTES[h] ? h : '/'
}

export default function App() {
  const { ready, loadError, bootstrap, syncState, online, pending, retryParked } = useApp()
  const [route, setRoute] = useState(parseHash)

  useEffect(() => {
    const onHash = () => setRoute(parseHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const Screen = ROUTES[route]

  if (!ready) {
    return (
      <div className="boot-screen" role="status" aria-live="polite">
        <div className="boot-crest" aria-hidden="true">
          <img src="/icon.svg" alt="" width="88" height="88" />
        </div>
        <p className="boot-word">BILLION ESTE8FAR</p>
        <div className="boot-rule" aria-hidden="true" />
      </div>
    )
  }

  return (
    <div className={`app-shell ${online ? 'is-online' : 'is-offline'}`}>
      <Header />

      {!online && (
        <div className="net-banner" role="status">
          <span className="net-dot" aria-hidden="true" />
          Offline — your taps are safe in the local queue
          {pending.count > 0 && (
            <span className="net-count">{pending.count} waiting to sync</span>
          )}
        </div>
      )}
      {online && syncState.status === 'failed' && syncState.parked > 0 && (
        <div className="net-banner net-banner--warn" role="alert">
          <span className="net-dot" aria-hidden="true" />
          {syncState.parked} contribution{syncState.parked === 1 ? '' : 's'} need attention — kept safely on this device.{' '}
          <button className="link-btn" onClick={() => retryParked()}>
            Retry them
          </button>
        </div>
      )}
      {online && syncState.status === 'failed' && syncState.lastError && (
        <div className="net-banner net-banner--warn" role="status">
          <span className="net-dot" aria-hidden="true" />
          Sync failed: {syncState.lastError}. Your {pending.count} pending contribution
          {pending.count === 1 ? ' is' : 's are'} safe — retrying automatically (attempt {syncState.attempt}).
        </div>
      )}
      {loadError && (
        <div className="net-banner net-banner--warn" role="alert">
          Could not reach the server ({loadError}).{' '}
          <button className="link-btn" onClick={() => bootstrap()}>
            Retry
          </button>
        </div>
      )}

      <main className="app-main" id="main">
        <Screen />
      </main>

      <BottomNav route={route} />
    </div>
  )
}
