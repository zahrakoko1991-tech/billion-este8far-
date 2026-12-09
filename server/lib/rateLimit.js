// Per-user fixed-window rate limiter with a hard memory bound.
//
// Memory safety:
//  - Expired windows are removed by sweep() (run on a timer by the server)
//    and before any insertion that would exceed `maxBuckets`.
//  - Hard cap: the map never holds more than `maxBuckets` keys. When full,
//    the oldest window is evicted first.
//  - Ordering: a window is re-inserted when it resets, so Map insertion
//    order is also start-time order. Expired windows are therefore always
//    at the front, and sweeping stops at the first live window.
//
// Failure mode of eviction: an evicted user's count restarts at 0. This makes
// limiting slightly more permissive under extreme load, and never blocks a
// user who is not over the limit. It is a deliberate trade for bounded memory.

export function createRateLimiter({
  windowMs = 60_000,
  max = 3000,
  maxBuckets = 50_000,
  now = () => Date.now()
} = {}) {
  const buckets = new Map() // key -> { start, count }

  function sweep(t = now()) {
    let removed = 0
    for (const [k, b] of buckets) {
      if (t - b.start <= windowMs) break // everything after this is newer
      buckets.delete(k)
      removed += 1
    }
    return removed
  }

  function evictOldest() {
    const oldest = buckets.keys().next()
    if (oldest.done) return false
    buckets.delete(oldest.value)
    return true
  }

  /** Count `n` items for `key`. Returns true if the total is within `max`. */
  function hit(key, n = 1) {
    const t = now()
    const existing = buckets.get(key)
    if (existing && t - existing.start <= windowMs) {
      existing.count += n
      return existing.count <= max
    }
    if (existing) {
      // Window expired: restart it, moving the key to the end (newest).
      buckets.delete(key)
    } else {
      // New key: make room first, preferring expired windows.
      sweep(t)
      while (buckets.size >= maxBuckets && evictOldest()) {
        /* keep evicting until there is room */
      }
    }
    buckets.set(key, { start: t, count: n })
    return n <= max
  }

  return {
    hit,
    sweep,
    size: () => buckets.size,
    keys: () => [...buckets.keys()], // insertion order (oldest first)
    has: (key) => buckets.has(key),
    get: (key) => buckets.get(key),
    maxBuckets,
    windowMs
  }
}
