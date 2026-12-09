import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../lib/api'
import { qEnqueue, qAll, qRemove, qUpdate, qFlushable, qSums } from '../lib/syncQueue'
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
  const [userId] = useState(getOrCreateUserId)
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
        queue: { all: qAll, flushable: qFlushable, remove: qRemove, update: qUpdate, sums: qSums },
        api,
        isOnline: () => (typeof navigator !== 'undefined' ? navigator.onLine : true),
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
    [userId]
  )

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
        setActionError('Local storage unavailable — this tap may not persist')
        return
      }
      await engine.refresh()
      engine.schedule()
    },
    [engine]
  )

  // ── initial load ────────────────────────────────────────────
  const bootstrap = useCallback(async () => {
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
  }, [userId, engine])

  useEffect(() => {
    bootstrap().then(() => engine.flush()) // resume anything queued before this load
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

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
      try {
        const res = await api.saveProfile(userId, next)
        setProfile(res.profile)
        return true
      } catch (err) {
        setActionError(err.message)
        return false
      }
    },
    [userId]
  )

  const savePrefs = useCallback(
    async (next) => {
      const merged = { ...prefsRef.current, ...next }
      setPrefs(merged)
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
    [userId, bootstrap]
  )

  // ── group actions ───────────────────────────────────────────
  const refreshGroups = useCallback(async () => {
    try {
      const data = await api.bootstrap(userId)
      setGroups(data.groups)
      setCommunity(data.community)
    } catch {
      /* offline — keep current view */
    }
  }, [userId])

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
    try {
      setCommunity(await api.community())
    } catch {
      /* offline */
    }
  }, [])

  // Compatibility surface: `syncing`, `syncError`, `lastSync` keep their
  // meaning for existing screens; `syncState` carries the full picture.
  const syncing = syncState.busy
  const syncError = syncState.lastError || actionError || null
  const lastSync = syncState.lastSyncAt

  const value = useMemo(
    () => ({
      userId,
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
      userId, ready, loadError, profile, prefs, stats, community, groups,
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
