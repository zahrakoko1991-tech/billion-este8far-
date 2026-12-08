import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../lib/api'
import { qEnqueue, qAll, qRemove, qUpdate, qFlushable, qSums } from '../lib/syncQueue'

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
const FLUSH_DEBOUNCE_MS = 400
const FLUSH_INTERVAL_MS = 10_000
const MAX_ATTEMPTS = 5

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
  const [lastSync, setLastSync] = useState(null)
  const [syncing, setSyncing] = useState(false)
  const [syncError, setSyncError] = useState(null)

  const flushTimer = useRef(null)
  const flushing = useRef(false)
  const prefsRef = useRef(prefs)
  prefsRef.current = prefs

  // ── pending recompute (source of truth = the queue itself) ──
  const recomputePending = useCallback(async () => {
    try {
      setPending(await qSums())
    } catch {
      /* queue unreadable — keep last known state */
    }
  }, [])

  // ── flush: push queued taps with idempotent batch POST ──────
  const flush = useCallback(async () => {
    if (flushing.current) return
    if (typeof navigator !== 'undefined' && !navigator.onLine) return
    flushing.current = true
    setSyncing(true)
    try {
      const items = await qFlushable()
      if (items.length === 0) {
        setSyncError(null)
        return
      }
      // Chunks of 200 keep requests small and limit blast radius on failure.
      for (let i = 0; i < items.length; i += 200) {
        const chunk = items.slice(i, i + 200)
        const payload = chunk.map(({ id, amount, source, dhikr, groupId, createdAt }) => ({
          id,
          amount,
          source,
          dhikr: dhikr || '',
          groupId: groupId || null,
          createdAt
        }))
        try {
          const res = await api.increments(userId, payload)
          // Server has durably recorded them (applied OR duplicate — both
          // mean "done"): remove locally, then reconcile authoritative
          // totals + pending in ONE batched update (no double-count frame).
          await qRemove(payload.map((p) => p.id))
          const newPending = await qSums()
          setStats((s) => ({ ...s, daily: res.daily, lifetime: res.lifetime }))
          setPending(newPending)
          setLastSync(Date.now())
          setSyncError(null)
        } catch (err) {
          if (err.status && err.status < 500 && err.status !== 429) {
            // Permanent client-side problem with these items: retry each one
            // individually, park only the specific poison item so one bad
            // record never blocks the rest of the queue (zero data loss).
            let lastRes = null
            let retryableErr = null
            for (const p of payload) {
              try {
                const res = await api.increments(userId, [p])
                await qRemove([p.id])
                lastRes = res
              } catch (inner) {
                if (inner.status && inner.status < 500 && inner.status !== 429) {
                  const prev = (await qAll()).find((x) => x.id === p.id)
                  const attempts = (prev?.attempts || 0) + 1
                  await qUpdate(p.id, { attempts, parked: attempts >= MAX_ATTEMPTS })
                } else {
                  // retryable — stop this chunk, keep the rest of the queue
                  retryableErr = inner.message
                  break
                }
              }
            }
            if (lastRes) {
              const newPending = await qSums()
              setStats((s) => ({ ...s, daily: lastRes.daily, lifetime: lastRes.lifetime }))
              setPending(newPending)
              setLastSync(Date.now())
            }
            setSyncError(retryableErr)
          } else {
            // Network / 429 / 5xx: keep everything, retry on interval.
            setSyncError(err.message)
            break
          }
        }
      }
    } catch (err) {
      setSyncError(err.message)
    } finally {
      flushing.current = false
      setSyncing(false)
      await recomputePending()
    }
  }, [userId, recomputePending])

  const scheduleFlush = useCallback(() => {
    if (flushTimer.current) clearTimeout(flushTimer.current)
    flushTimer.current = setTimeout(() => {
      flushTimer.current = null
      flush()
    }, FLUSH_DEBOUNCE_MS)
  }, [flush])

  // ── tap: optimistic increment → durable queue → sync ────────
  const tap = useCallback(
    async ({ source = 'counter', amount, dhikr = '', groupId } = {}) => {
      const step = amount ?? prefsRef.current.step ?? 1
      const clamped = Math.min(500, Math.max(1, Math.round(step)))
      const item = {
        id: crypto.randomUUID(),
        amount: clamped,
        source,
        dhikr,
        groupId: groupId ?? prefsRef.current.activeGroup ?? null,
        createdAt: Date.now(),
        attempts: 0,
        parked: false
      }
      // 1. Optimistic: pending (queue) reflects the tap before any I/O.
      //    Display total = server stats + pending, so it is correct both
      //    in-session AND after a reload before the queue flushes.
      setPending((p) => ({
        ...p,
        daily: p.daily + clamped,
        lifetime: p.lifetime + clamped,
        count: p.count + 1
      }))
      // 2. Durable: written to IndexedDB before we ack the tap.
      try {
        await qEnqueue(item)
      } catch {
        setSyncError('Local queue unavailable — tap may not persist')
      }
      // 3. Sync (debounced batch).
      scheduleFlush()
    },
    [scheduleFlush]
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
    await recomputePending()
  }, [userId, recomputePending])

  useEffect(() => {
    bootstrap()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ── connectivity listeners ──────────────────────────────────
  useEffect(() => {
    const on = () => {
      setOnline(true)
      flush()
    }
    const off = () => setOnline(false)
    const onVisible = () => {
      if (document.visibilityState === 'visible') flush()
    }
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    document.addEventListener('visibilitychange', onVisible)
    const interval = setInterval(() => {
      if (pendingRefHasItems.current) flush()
    }, FLUSH_INTERVAL_MS)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
      document.removeEventListener('visibilitychange', onVisible)
      clearInterval(interval)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flush])

  const pendingRefHasItems = useRef(false)
  pendingRefHasItems.current = pending.count > 0

  // ── profile / settings writers (optimistic + server confirm) ─
  const saveProfile = useCallback(
    async (next) => {
      setProfile((p) => ({ ...(p || {}), ...next }))
      try {
        const res = await api.saveProfile(userId, next)
        setProfile(res.profile)
        return true
      } catch (err) {
        setSyncError(err.message)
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
        setSyncError(err.message)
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
      lastSync,
      syncing,
      syncError,
      tap,
      flush,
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
      online, pending, lastSync, syncing, syncError, tap, flush, bootstrap,
      saveProfile, savePrefs, createGroup, joinGroup, leaveGroup, loadGroup,
      refreshCommunity, refreshGroups
    ]
  )

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp() {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp must be used inside <AppProvider>')
  return ctx
}
