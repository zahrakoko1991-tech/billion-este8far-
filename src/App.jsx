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

const ROUTES = {
  '/': Home,
  '/sebha': Sebha,
  '/community': Community,
  '/achievements': Achievements,
  '/groups': Groups,
  '/profile': Profile
}

function parseHash() {
  const h = window.location.hash.replace(/^#/, '').split('?')[0]
  return ROUTES[h] ? h : '/'
}

export default function App() {
  const { ready, loadError, bootstrap, syncError, online, pending } = useApp()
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
        <p className="boot-word">ROYAL ISTIGHFAR</p>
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
      {online && syncError && (
        <div className="net-banner net-banner--warn" role="status">
          <span className="net-dot" aria-hidden="true" />
          Sync issue: {syncError} — will retry automatically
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
