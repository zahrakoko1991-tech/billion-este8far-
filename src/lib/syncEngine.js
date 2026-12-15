// Sync engine: pushes durable local contributions ("taps") to the server.
//
// Pure JavaScript with no React or DOM dependencies, so it runs in the
// browser and in Node tests. All I/O is injected (queue adapter, API,
// clock, timers).
//
// Guarantees
//  1. Nothing is deleted before the server confirms it. An item leaves the
//     queue only when the server acknowledges the batch with
//     applied + duplicates === items sent. Until then it stays in the
//     durable queue, across crashes, reloads and offline periods.
//  2. Exactly once. Each tap keeps its client UUID across every retry, and
//     the server's INSERT … ON CONFLICT(id) DO NOTHING absorbs any resend.
//     A response lost after the server committed is therefore harmless.
//  3. Retryable failures (network, timeout, 408/425/429, 5xx, malformed
//     acknowledgement) back off exponentially with jitter and never
//     hammer a struggling server.
//  4. Permanent 4xx failures are isolated per item. A poison item is
//     parked after maxAttempts and kept, never dropped. parked items can
//     be re-armed by the user (retryParked).
//
// Per-contribution states shown in the UI:
//   pending  — queued, not yet sent (or waiting for a retry)
//   syncing  — in the current request
//   synced   — confirmed by the server (the item is then removed locally;
//              the server holds the record)
//   failed   — retryable failure awaiting its backoff, or parked

export const SYNC_STATUS = Object.freeze({
  PENDING: 'pending',
  SYNCING: 'syncing',
  SYNCED: 'synced',
  FAILED: 'failed'
})

export const DEFAULT_BACKOFF = Object.freeze({
  baseMs: 2_000,
  factor: 2,
  maxMs: 300_000, // 5 min ceiling
  jitter: 0.2 // ±20 % so many devices don't retry in lockstep
})

/** Delay before retry number `attempt` (1-based): base·factor^(attempt-1), capped, jittered. */
export function backoffDelay(attempt, cfg = DEFAULT_BACKOFF, random = Math.random) {
  const n = Math.max(1, attempt)
  const raw = Math.min(cfg.maxMs, cfg.baseMs * cfg.factor ** (n - 1))
  const spread = raw * cfg.jitter * (random() * 2 - 1)
  return Math.max(cfg.baseMs, Math.round(raw + spread))
}

/** Network failures, timeouts, 408/425/429 and 5xx are retryable. Other 4xx are permanent. */
export function isRetryable(err) {
  const s = err?.status
  if (!s) return true
  return s === 408 || s === 425 || s === 429 || s >= 500
}

export function describeError(err) {
  const s = err?.status
  if (!s) return 'Could not reach the server'
  if (s === 429) return 'Server is busy (HTTP 429)'
  if (s >= 500) return `Server unavailable (HTTP ${s})`
  return err.message || `Request rejected (HTTP ${s})`
}

/** Throws unless the server's acknowledgement covers every item sent. */
export function assertAck(res, sent) {
  const ok =
    res &&
    typeof res.applied === 'number' &&
    typeof res.duplicates === 'number' &&
    res.applied + res.duplicates === sent
  if (!ok) throw new Error('Malformed server acknowledgement')
}

function toWire({ id, amount, source, dhikr, groupId, createdAt }) {
  return { id, amount, source, dhikr: dhikr || '', groupId: groupId || null, createdAt }
}

const EMPTY_COUNTS = { daily: 0, lifetime: 0, count: 0, parked: 0 }

/**
 * @param {object} opts
 * @param {string} opts.userId
 * @param {{all, flushable, remove, update, sums}} opts.queue   durable queue adapter
 * @param {{increments: Function}} opts.api
 * @param {(state: object) => void} [opts.onChange]
 * @param {() => boolean} [opts.isOnline]
 * @param {() => boolean} [opts.canSync] Authenticated session gate
 */
export function createSyncEngine({
  userId,
  queue,
  api,
  onChange = () => {},
  isOnline = () => true,
  canSync = () => true,
  chunkSize = 200,
  maxAttempts = 5,
  backoff = DEFAULT_BACKOFF,
  debounceMs = 400,
  random = Math.random,
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (h) => clearTimeout(h)
}) {
  const state = {
    busy: false, // a request loop is running
    attempt: 0, // consecutive retryable failures
    nextRetryAt: null,
    lastError: null, // user-facing text of the last retryable failure
    lastSyncAt: null,
    syncedTotal: 0, // contributions confirmed by the server this session
    server: null, // latest authoritative { daily, lifetime } from the server
    counts: { ...EMPTY_COUNTS }
  }
  let current = null
  let retryTimer = null
  let debounceTimer = null
  let disposed = false

  function status() {
    if (state.busy) return SYNC_STATUS.SYNCING
    if (state.lastError || state.counts.parked > 0) return SYNC_STATUS.FAILED
    if (state.counts.count > 0) return SYNC_STATUS.PENDING
    return SYNC_STATUS.SYNCED
  }

  function snapshot() {
    return {
      status: status(),
      pending: state.counts.count - state.counts.parked,
      parked: state.counts.parked,
      queued: { ...state.counts },
      lastError: state.lastError,
      lastSyncAt: state.lastSyncAt,
      nextRetryAt: state.nextRetryAt,
      attempt: state.attempt,
      syncedTotal: state.syncedTotal,
      server: state.server,
      busy: state.busy
    }
  }

  function emit() {
    if (!disposed) onChange(snapshot())
  }

  async function refreshCounts() {
    state.counts = await queue.sums()
  }

  function scheduleRetry() {
    if (retryTimer) clearTimer(retryTimer)
    retryTimer = null
    if (state.nextRetryAt == null || disposed) return
    const wait = Math.max(0, state.nextRetryAt - now())
    retryTimer = setTimer(() => {
      retryTimer = null
      flush()
    }, wait)
  }

  function recordRetryable(err) {
    state.attempt += 1
    state.nextRetryAt = now() + backoffDelay(state.attempt, backoff, random)
    state.lastError = describeError(err)
    scheduleRetry()
  }

  function recordSuccess(res, count) {
    state.attempt = 0
    state.nextRetryAt = null
    state.lastError = null
    state.lastSyncAt = now()
    state.syncedTotal += count
    if (typeof res.daily === 'number' && typeof res.lifetime === 'number') {
      state.server = { daily: res.daily, lifetime: res.lifetime }
    }
  }

  /** Send one chunk. Returns 'ok' when every item was resolved, 'retry' to stop. */
  async function sendChunk(chunk) {
    const payload = chunk.map(toWire)
    try {
      const res = await api.increments(userId, payload)
      assertAck(res, payload.length)
      await queue.remove(payload.map((p) => p.id))
      recordSuccess(res, payload.length)
      return 'ok'
    } catch (err) {
      if (isRetryable(err)) {
        recordRetryable(err)
        return 'retry'
      }
    }

    // Permanent rejection of the batch: one bad item must not block the
    // rest, so retry each item alone and park only the offenders.
    for (const item of chunk) {
      try {
        const res = await api.increments(userId, [toWire(item)])
        assertAck(res, 1)
        await queue.remove([item.id])
        recordSuccess(res, 1)
      } catch (err) {
        if (isRetryable(err)) {
          recordRetryable(err)
          return 'retry'
        }
        const attempts = (item.attempts || 0) + 1
        await queue.update(item.id, {
          attempts,
          parked: attempts >= maxAttempts,
          lastError: describeError(err)
        })
      }
    }
    return 'ok'
  }

  async function run() {
    // Each item is attempted at most once per flush pass. Items that were
    // rejected but not yet parked stay queued for the next pass, so this
    // loop always terminates.
    const attemptedThisPass = new Set()
    try {
      for (;;) {
        const items = (await queue.flushable()).filter((i) => !attemptedThisPass.has(i.id)) // oldest first
        if (items.length === 0) break
        const chunk = items.slice(0, chunkSize)
        for (const i of chunk) attemptedThisPass.add(i.id)
        const outcome = await sendChunk(chunk)
        await refreshCounts()
        emit() // progress after every chunk
        if (outcome === 'retry') break
      }
    } catch (err) {
      // Local queue read/write failed. Items are still durable; back off.
      recordRetryable(err)
    } finally {
      state.busy = false
      await refreshCounts().catch(() => {})
      emit()
    }
  }

  /**
   * Push queued contributions now.
   * Automatic triggers (timers, taps) respect the backoff schedule.
   * `force: true` (user pressed sync, connectivity came back) resets it.
   */
  function flush({ force = false } = {}) {
    if (disposed) return Promise.resolve(snapshot())
    if (current) return current
    if (force) {
      state.attempt = 0
      state.nextRetryAt = null
    } else if (state.nextRetryAt != null && now() < state.nextRetryAt) {
      scheduleRetry()
      return Promise.resolve(snapshot())
    }
    if (!canSync() || !isOnline()) {
      return refreshCounts().then(() => {
        emit()
        return snapshot()
      })
    }
    state.busy = true
    emit()
    current = run().finally(() => {
      current = null
    })
    return current.then(() => snapshot())
  }

  /** Debounced flush after a local tap. */
  function schedule() {
    if (debounceTimer) clearTimer(debounceTimer)
    debounceTimer = setTimer(() => {
      debounceTimer = null
      flush()
    }, debounceMs)
  }

  /** Re-arm parked (permanently rejected) items and retry them. Nothing is deleted. */
  async function retryParked() {
    const all = await queue.all()
    for (const item of all) {
      if (item.parked) await queue.update(item.id, { parked: false, attempts: 0, lastError: null })
    }
    return flush({ force: true })
  }

  /** Read the queue counts without sending (initial load). */
  async function refresh() {
    await refreshCounts()
    emit()
    return snapshot()
  }

  /** Stop timers and callbacks (unmount). The queue itself is untouched. */
  function dispose() {
    disposed = true
    if (retryTimer) clearTimer(retryTimer)
    if (debounceTimer) clearTimer(debounceTimer)
    retryTimer = null
    debounceTimer = null
  }

  /** Re-enable after dispose(). React StrictMode mounts, unmounts and remounts. */
  function resume() {
    disposed = false
  }

  return {
    flush,
    schedule,
    retryParked,
    refresh,
    dispose,
    resume,
    getState: snapshot
  }
}
