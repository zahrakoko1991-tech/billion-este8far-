import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { api, setAuthToken, onAuthLost } from '../lib/api'
import { qEnqueue, qAll, qRemove, qUpdate, qFlushableFor, qSumsFor } from '../lib/syncQueue'
import { createSyncEngine, SYNC_STATUS } from '../lib/syncEngine'

const AppContext = createContext(null)

export const DEFAULT_PREFS = {
  step: 1,
  dailyGoal: 1000,
  sound: false,
  haptic: true,
  reminders: false,
  activeGroup: null,
  sebhaTarget: 33,
  sebhaTheme: 'onyx'
}

const USER_KEY = 'ri_user_id'
const SESSION_KEY = 'bi_session'
const SAFETY_TICK_MS = 10_000 // backstop only; the engine enforces backoff

/** Stable device-local identity. Generated once, persisted forever —
 *  changing it would orphan the user's counts, so it's never rotated. */
function getOrCreateUserId() {
  try {
    let id = localStorage.getItem(USER_KEY)
    if (id && /^[A-Za-z0-9_-]{8,64}$/.test(id)) return id
    id = `ri-${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`
    localStorage.setItem(USER_KEY, id)
    return id
  } catch {
    return `ri-${Math.random().toString(36).slice(2, 14)}${Date.now().toString(36)}`
  }
}

/** Saved sign-in, or null. An expired or malformed session is discarded here. */
function loadSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const sess = JSON.parse(raw)
    if (!sess?.token || !sess?.userId || !(sess.expiresAt > Date.now())) {
      localStorage.removeItem(SESSION_KEY)
      return null
    }
    return sess
  } catch {
    return null
  }
}
function saveSession(sess) {
  try {
    if (sess) localStorage.setItem(SESSION_KEY, JSON.stringify(sess))
    else localStorage.removeItem(SESSION_KEY)
  } catch {
    /* storage unavailable: the session lasts for this page only */
  }
}

const EMPTY_SYNC = {
  status: SYNC_STATUS.PENDING,
  pending: 0,
  parked: 0,
  lastError: null,
  lastSyncAt: null,
  nextRetryAt: null,
  attempt: 0,
  syncedTotal: 0,
  busy: false
}

export function AppProvider({ children }) {
  // Device identity: always present, used when nobody is signed in.
  const [deviceId] = useState(getOrCreateUserId)
  // Account session: when present, the account's user id is the active one.
  const [session, setSession] = useState(loadSession)
  const userId = session?.userId ?? deviceId
  // Set during render so the first request after sign-in already carries it.
  setAuthToken(session?.token ?? null)
  const [ready, setReady] = useState(false)
  const [loadError, setLoadError] = useState(null)
  const [profile, setProfile] = useState(null)
  const [prefs, setPrefs] = useState(DEFAULT_PREFS)
  const [stats, setStats] = useState({
    daily: 0,
    lifetime: 0,
    currentStreak: 0,
    bestStreak: 0,
    series: []
  })
  const [community, setCommunity] = useState(null)
  const [groups, setGroups] = useState([])
  const [online, setOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true)
  const [pending, setPending] = useState({ daily: 0, lifetime: 0, count: 0, parked: 0 })
  const [syncState, setSyncState] = useState(EMPTY_SYNC)
  const [actionError, setActionError] = useState(null)

  const prefsRef = useRef(prefs)
  prefsRef.current = prefs

  // ── sync engine (single instance per identity) ─────────────
  const engine = useMemo(
    () =>
      createSyncEngine({
        userId,
        queue: { all: qAll, flushable: () => qFlushableFor(userId), remove: qRemove, update: qUpdate, sums: () => qSumsFor(userId) },
        api,
        isOnline: () => (typeof navigator !== 'undefined' ? navigator.onLine : true),
        canSync: () => Boolean(session?.token),
        onChange: (s) => {
          setPending({
            daily: s.queued.daily,
            lifetime: s.queued.lifetime,
            count: s.queued.count,
            parked: s.queued.parked
          })
          if (s.server) {
            setStats((prev) => ({ ...prev, daily: s.server.daily, lifetime: s.server.lifetime }))
          }
          if (s.syncedTotal && s.lastError === null) setActionError(null)
          setSyncState({
            status: s.status,
            pending: s.pending,
            parked: s.parked,
            lastError: s.lastError,
            lastSyncAt: s.lastSyncAt,
            nextRetryAt: s.nextRetryAt,
            attempt: s.attempt,
            syncedTotal: s.syncedTotal,
            busy: s.busy
          })
        }
      }),
    [userId, Boolean(session?.token)]
  )

  // The server refused the session (expired, or revoked on another device).
  useEffect(() => {
    onAuthLost(() => {
      saveSession(null)
      setSession(null)
    })
    return () => onAuthLost(null)
  }, [])

  // StrictMode runs cleanup then re-runs effects in development; resume()
  // makes that cycle safe instead of leaving a dead engine behind.
  useEffect(() => {
    engine.resume()
    return () => engine.dispose()
  }, [engine])

  // User-initiated sync: ignores backoff so "Sync now" always tries.
  const flush = useCallback(() => engine.flush({ force: true }), [engine])

  // ── tap: durable queue first, then debounced sync ───────────
  const tap = useCallback(
    async ({ source = 'counter', amount, dhikr = '', groupId } = {}) => {
      const step = amount ?? prefsRef.current.step ?? 1
      const clamped = Math.min(500, Math.max(1, Math.round(step)))
      const item = {
        id: crypto.randomUUID(), // idempotency key, reused on every retry
        ownerId: userId, // local queue partition; never sent as server identity
        amount: clamped,
        source,
        dhikr,
        groupId: groupId ?? prefsRef.current.activeGroup ?? null,
        createdAt: Date.now(),
        attempts: 0,
        parked: false
      }
      // Durable first; the display is then read back from the queue so a
      // tap is never shown twice or dropped by a racing flush.
      try {
        await qEnqueue(item)
      } catch {
        setActionError('Local storage unavailable — this tap was not recorded')
        return
      }
      await engine.refresh()
      engine.schedule()
    },
    [engine, userId]
  )

  // ── initial load ────────────────────────────────────────────
  const bootstrap = useCallback(async () => {
    if (!session?.token) {
      // Guest mode is local-only. Historical anonymous rows remain untouched
      // on the server and the local queue is never uploaded to another account.
      setProfile(null)
      setGroups([])
      setCommunity(null)
      setStats({ daily: 0, lifetime: 0, currentStreak: 0, bestStreak: 0, series: [] })
      setLoadError(null)
      setReady(true)
      await engine.refresh()
      return
    }
    try {
      const data = await api.bootstrap(userId)
      setProfile(data.profile)
      setPrefs({ ...DEFAULT_PREFS, ...data.prefs })
      setStats(data.stats)
      setCommunity(data.community)
      setGroups(data.groups)
      setLoadError(null)
    } catch (err) {
      setLoadError(err.message)
    } finally {
      setReady(true)
    }
    await engine.refresh()
  }, [userId, engine, session?.token])

  useEffect(() => {
    bootstrap().then(() => engine.flush()) // resume only this identity's queued items
  }, [bootstrap, engine])

  // ── connectivity + backstop ticks ───────────────────────────
  const pendingRef = useRef(false)
  pendingRef.current = pending.count > 0

  useEffect(() => {
    const onOnline = () => {
      setOnline(true)
      engine.flush({ force: true }) // connectivity returned: retry now
    }
    const onOffline = () => setOnline(false)
    const onVisible = () => {
      if (document.visibilityState === 'visible') engine.flush()
    }
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    document.addEventListener('visibilitychange', onVisible)
    const interval = setInterval(() => {
      if (pendingRef.current) engine.flush()
    }, SAFETY_TICK_MS)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      document.removeEventListener('visibilitychange', onVisible)
      clearInterval(interval)
    }
  }, [engine])

  const retryParked = useCallback(() => engine.retryParked(), [engine])
  // Re-read the queue after a restore or other out-of-band change.
  const refreshQueue = useCallback(() => engine.refresh(), [engine])

  // ── profile / settings writers (optimistic + server confirm) ─
  const saveProfile = useCallback(
    async (next) => {
      setProfile((p) => ({ ...(p || {}), ...next }))
      if (!session?.token) return true
      try {
        const res = await api.saveProfile(userId, next)
        setProfile(res.profile)
        return true
      } catch (err) {
        setActionError(err.message)
        return false
      }
    },
    [userId, Boolean(session?.token)]
  )

  const savePrefs = useCallback(
    async (next) => {
      const merged = { ...prefsRef.current, ...next }
      setPrefs(merged)
      if (!session?.token) return true
      try {
        const res = await api.saveSettings(userId, merged)
        setPrefs({ ...DEFAULT_PREFS, ...res.prefs })
        return true
      } catch (err) {
        setActionError(err.message)
        // Re-sync truth from server on rejection.
        bootstrap()
        return false
      }
    },
    [userId, bootstrap, Boolean(session?.token)]
  )

  // ── group actions ───────────────────────────────────────────
  const refreshGroups = useCallback(async () => {
    if (!session?.token) return
    try {
      const data = await api.bootstrap(userId)
      setGroups(data.groups)
      setCommunity(data.community)
    } catch {
      /* offline — keep current view */
    }
  }, [userId, Boolean(session?.token)])

  const createGroup = useCallback(
    async (name, goal) => {
      const res = await api.createGroup(userId, name, goal)
      await refreshGroups()
      return res.group
    },
    [userId, refreshGroups]
  )

  const joinGroup = useCallback(
    async (code) => {
      const res = await api.joinGroup(userId, code)
      await refreshGroups()
      return res.group
    },
    [userId, refreshGroups]
  )

  const leaveGroup = useCallback(
    async (id) => {
      await api.leaveGroup(userId, id)
      const merged = { ...prefsRef.current }
      if (merged.activeGroup === id) {
        merged.activeGroup = null
        setPrefs(merged)
        try {
          await api.saveSettings(userId, merged)
        } catch {
          /* server will reject group-attributed taps anyway if membership gone */
        }
      }
      await refreshGroups()
    },
    [userId, refreshGroups]
  )

  const loadGroup = useCallback(
    async (id) => (await api.group(userId, id)).group,
    [userId]
  )

  const refreshCommunity = useCallback(async () => {
    if (!session?.token) return
    try {
      setCommunity(await api.community())
    } catch {
      /* offline */
    }
  }, [Boolean(session?.token)])

  // Compatibility surface: `syncing`, `syncError`, `lastSync` keep their
  // meaning for existing screens; `syncState` carries the full picture.
  const syncing = syncState.busy
  const syncError = syncState.lastError || actionError || null
  const lastSync = syncState.lastSyncAt

  // ── accounts ────────────────────────────────────────────────
  // Registration starts a fresh server identity. Guest counters and queued
  // anonymous records stay device-local and are never moved to this account.
  const signIn = useCallback(
    async (mode, email, password) => {
      const r =
        mode === 'register'
          ? await api.register(email, password)
          : await api.login(email, password)
      const next = { token: r.token, userId: r.userId, email: r.email, expiresAt: r.expiresAt }
      saveSession(next)
      setSession(next)
      return next
    },
    []
  )

  // Sign-out is refused while contributions are unsynced: they would otherwise
  // be attributed to whoever signs in next on this device.
  const signOut = useCallback(async () => {
    if ((pending.count ?? 0) > 0) throw new Error('PENDING_SYNC')
    try {
      await api.logout()
    } catch {
      /* already revoked or unreachable: clearing locally is still correct */
    }
    saveSession(null)
    setSession(null)
  }, [pending.count])

  const signOutEverywhere = useCallback(async () => {
    if ((pending.count ?? 0) > 0) throw new Error('PENDING_SYNC')
    try {
      await api.logoutAll()
    } catch {
      /* local session is cleared regardless */
    }
    saveSession(null)
    setSession(null)
  }, [pending.count])

  const changePassword = useCallback((currentPassword, newPassword) => {
    return api.changePassword(currentPassword, newPassword)
  }, [])

  const value = useMemo(
    () => ({
      userId,
      session,
      signIn,
      signOut,
      signOutEverywhere,
      changePassword,
      ready,
      loadError,
      profile,
      prefs,
      stats,
      community,
      groups,
      online,
      pending,
      syncState,
      syncStatus: syncState.status,
      lastSync,
      syncing,
      syncError,
      tap,
      flush,
      retryParked,
      refreshQueue,
      bootstrap,
      saveProfile,
      savePrefs,
      createGroup,
      joinGroup,
      leaveGroup,
      loadGroup,
      refreshCommunity,
      refreshGroups
    }),
    [
      userId, session, signIn, signOut, signOutEverywhere, changePassword,
      ready, loadError, profile, prefs, stats, community, groups,
      online, pending, syncState, lastSync, syncing, syncError, tap, flush,
      retryParked, refreshQueue, bootstrap, saveProfile, savePrefs, createGroup, joinGroup,
      leaveGroup, loadGroup, refreshCommunity, refreshGroups
    ]
  )

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp() {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp must be used inside <AppProvider>')
  return ctx
}
