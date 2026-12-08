import { fmt, fmtCompact, pct } from '../lib/format'

/**
 * Architectural filigree progress bar: inset obsidian track, multi-stop
 * gold fill with a travelling sheen, diamond end-caps, engraved label.
 */
export default function ProgressFiligree({
  value,
  max,
  label,
  caption,
  compact = false,
  size = 'md'
}) {
  const p = pct(value, max)
  const remaining = Math.max(0, (max || 0) - (value || 0))

  return (
    <div className={`filigree filigree--${size}`}>
      {(label || caption) && (
        <div className="filigree__head">
          {label && <span className="filigree__label">{label}</span>}
          {caption && <span className="filigree__caption">{caption}</span>}
        </div>
      )}
      <div
        className="filigree__track"
        role="progressbar"
        aria-valuenow={Math.round(p)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label || 'Progress'}
      >
        <span className="filigree__fill" style={{ width: `${p}%` }} />
        <span className="filigree__cap filigree__cap--l" aria-hidden="true" />
        <span className="filigree__cap filigree__cap--r" aria-hidden="true" />
      </div>
      <div className="filigree__foot">
        <span className="filigree__pct">
          {p < 0.01 && value > 0 ? '<0.01' : p.toFixed(p < 1 ? 2 : 1)}%
        </span>
        <span className="filigree__nums">
          {compact ? fmtCompact(value) : fmt(value)} / {compact ? fmtCompact(max) : fmt(max)}
        </span>
      </div>
      {remaining > 0 && caption === undefined && (
        <span className="filigree__remaining">{fmtCompact(remaining)} to go</span>
      )}
    </div>
  )
}
