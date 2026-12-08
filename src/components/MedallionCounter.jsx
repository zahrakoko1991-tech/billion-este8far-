import { useCallback, useEffect, useRef, useState } from 'react'
import { fmt } from '../lib/format'
import { playClick, vibrate } from '../lib/sound'

/**
 * Sculptural Black-Onyx & Champagne-Gold medallion counter.
 * - Multi-stop conic metallic rim + specular face + engraved rotating ring.
 * - Tactile press physics (depth depression), gold ripple per tap.
 * - Optimistic increment handled by the caller (instant, zero-latency).
 */
export default function MedallionCounter({
  value,
  step = 1,
  sound = false,
  haptic = true,
  disabled = false,
  onTap
}) {
  const [ripples, setRipples] = useState([])
  const [pressing, setPressing] = useState(false)
  const seq = useRef(0)
  const lastTap = useRef(0)

  const fire = useCallback(
    (clientX, clientY, rect) => {
      if (disabled) return
      // Ignore ultra-fast double-fires from touch+click emulation (< 40ms).
      const now = performance.now()
      if (now - lastTap.current < 40) return
      lastTap.current = now

      const id = ++seq.current
      const x = clientX - rect.left
      const y = clientY - rect.top
      setRipples((r) => [...r, { id, x, y }])
      setTimeout(() => setRipples((r) => r.filter((k) => k.id !== id)), 650)

      vibrate(haptic, step >= 10 ? [6, 30, 6] : 8)
      playClick(sound)
      onTap?.()
    },
    [disabled, haptic, sound, step, onTap]
  )

  const handlePointer = (e) => {
    const rect = e.currentTarget.getBoundingClientRect()
    fire(e.clientX, e.clientY, rect)
  }

  // Keyboard accessibility: Space/Enter on the focused medallion.
  const handleKey = (e) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault()
      const rect = e.currentTarget.getBoundingClientRect()
      fire(rect.left + rect.width / 2, rect.top + rect.height / 2, rect)
    }
  }

  useEffect(() => {
    const up = () => setPressing(false)
    window.addEventListener('pointerup', up)
    return () => window.removeEventListener('pointerup', up)
  }, [])

  return (
    <div className="medallion-stage">
      <div
        className={`medallion ${pressing ? 'is-pressing' : ''} ${disabled ? 'is-disabled' : ''}`}
        role="button"
        tabIndex={0}
        aria-label={`Record Istighfar, adds ${step}`}
        onPointerDown={(e) => {
          setPressing(true)
          handlePointer(e)
        }}
        onKeyDown={handleKey}
        onContextMenu={(e) => e.preventDefault()}
      >
        {/* engraved outer ring (slow rotation = living metal) */}
        <span className="medallion__ring medallion__ring--outer" aria-hidden="true" />
        <span className="medallion__ring medallion__ring--inner" aria-hidden="true" />

        <div className="medallion__face">
          <span className="medallion__specular" aria-hidden="true" />
          <span className="medallion__label" aria-hidden="true">
            استغفار
          </span>
          <span className="medallion__value" aria-hidden="true">
            {fmt(value)}
          </span>
          <span className="medallion__unit" aria-hidden="true">
            today
          </span>
          {ripples.map((r) => (
            <span
              key={r.id}
              className="medallion__ripple"
              style={{ left: r.x, top: r.y }}
              aria-hidden="true"
            />
          ))}
        </div>
      </div>

      <p className="medallion__hint" aria-hidden="true">
        tap to record · +{step}
      </p>
    </div>
  )
}
