// Anti-fraud signals. These RECORD suspicious patterns and place a ranking hold
// after repeated signals. They never delete, reject, or alter a contribution:
// a held person keeps their totals and is only left out of rankings until an
// admin clears the hold.
import crypto from 'node:crypto'

export const RULES = {
  futureSkewMs: 60_000, // client clock more than 60s ahead of the server
  burstPerMinute: 3000, // amount received from one account in 60s
  dailyLimit: 100_000, // amount received from one account in a UTC day
  dedupeMs: 60 * 60 * 1000, // do not re-flag the same kind within an hour
  holdAfterOpenFlags: 3, // flags in the last 24h that place a ranking hold
  holdWindowMs: 24 * 60 * 60 * 1000
}

/**
 * Runs inside the ingest transaction, after the rows are written, so the sums
 * include the current batch. `items` are the normalized rows (with createdAt).
 */
export function afterIngest(d, userId, items, now) {
  if (!items.length) return
  const candidates = []

  if (items.some((t) => t.createdAt > now + RULES.futureSkewMs)) {
    candidates.push(['future_timestamp', { items: items.length }])
  }

  // Server receipt time, not the client's clock, decides burst and daily volume.
  const minuteSum = Number(
    d.prepare('SELECT COALESCE(SUM(amount), 0) AS s FROM transactions WHERE user_id = ? AND received_at >= ?')
      .get(userId, now - 60_000).s
  )
  if (minuteSum > RULES.burstPerMinute) {
    candidates.push(['burst_per_minute', { amount: minuteSum }])
  }

  const dayStart = Math.floor(now / 86_400_000) * 86_400_000
  const daySum = Number(
    d.prepare('SELECT COALESCE(SUM(amount), 0) AS s FROM transactions WHERE user_id = ? AND received_at >= ?')
      .get(userId, dayStart).s
  )
  if (daySum > RULES.dailyLimit) candidates.push(['daily_volume', { amount: daySum }])

  for (const [kind, detail] of candidates) {
    const recent = d
      .prepare('SELECT 1 FROM fraud_flags WHERE user_id = ? AND kind = ? AND created_at >= ?')
      .get(userId, kind, now - RULES.dedupeMs)
    if (recent) continue
    d.prepare(
      `INSERT INTO fraud_flags (id, user_id, kind, detail, created_at) VALUES (?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), userId, kind, JSON.stringify(detail), now)
  }

  if (candidates.length) {
    const open = Number(
      d.prepare(
        `SELECT COUNT(*) AS c FROM fraud_flags WHERE user_id = ? AND status = 'open' AND created_at >= ?`
      ).get(userId, now - RULES.holdWindowMs).c
    )
    if (open >= RULES.holdAfterOpenFlags) {
      const r = d.prepare('UPDATE users SET ranking_hold = 1 WHERE id = ? AND ranking_hold = 0').run(userId)
      if (Number(r.changes) === 1) {
        d.prepare(
          `INSERT INTO audit_log (id, created_at, actor_id, action, group_id, target_id, detail)
           VALUES (?, ?, NULL, 'antifraud.hold', NULL, ?, ?)`
        ).run(crypto.randomUUID(), now, userId, JSON.stringify({ openFlags: open }))
      }
    }
  }
}
