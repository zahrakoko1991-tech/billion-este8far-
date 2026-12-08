// Number & date formatting helpers.

const nf = new Intl.NumberFormat('en-US')

export function fmt(n) {
  return nf.format(Math.round(n || 0))
}

/** Compact form for tight spaces: 1.2M, 987k, 431 */
export function fmtCompact(n) {
  const v = Number(n) || 0
  if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(v % 1_000_000_000 === 0 ? 0 : 2)}B`
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(v % 1_000_000 === 0 ? 0 : 1)}M`
  if (v >= 10_000) return `${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}k`
  return nf.format(v)
}

export function pct(part, whole) {
  if (!whole) return 0
  return Math.min(100, (part / whole) * 100)
}

export function greeting(date = new Date()) {
  const h = date.getHours()
  if (h < 5) return 'Peaceful night'
  if (h < 12) return 'Blessed morning'
  if (h < 17) return 'Blessed afternoon'
  if (h < 21) return 'Blessed evening'
  return 'Peaceful night'
}

export function relTime(ts) {
  if (!ts) return 'never'
  const diff = Date.now() - ts
  if (diff < 60_000) return 'just now'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`
  return `${Math.floor(diff / 86_400_000)}d ago`
}

export function dayLabel(dayStr) {
  const d = new Date(dayStr + 'T00:00:00Z')
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })
}
