import { useEffect, useRef, useState } from 'react'
import { useApp } from '../state/AppContext'
import SectionTitle from '../components/SectionTitle'
import ProgressFiligree from '../components/ProgressFiligree'
import { fmt, fmtCompact } from '../lib/format'

/** Animated count-up so the collective number feels alive (real data only). */
function useCountUp(target, duration = 900) {
  const [value, setValue] = useState(0)
  const raf = useRef(0)
  useEffect(() => {
    const from = value
    const delta = (target || 0) - from
    if (delta === 0) return
    const start = performance.now()
    const tick = (now) => {
      const t = Math.min(1, (now - start) / duration)
      const eased = 1 - Math.pow(1 - t, 3)
      setValue(Math.round(from + delta * eased))
      if (t < 1) raf.current = requestAnimationFrame(tick)
    }
    raf.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target])
  return value
}

export default function Community() {
  const { community, groups, refreshCommunity, online } = useApp()
  const total = useCountUp(community?.total || 0)
  const goal = community?.goal || 1_000_000_000

  useEffect(() => {
    refreshCommunity()
    const id = setInterval(refreshCommunity, 30_000)
    return () => clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const topGroups = [...(community?.groups || [])].slice(0, 6)

  return (
    <div className="screen">
      <SectionTitle eyebrow="One billion, one ummah" title="Billion Community" arabic="مجتمع المليار" />

      {/* The collective counter */}
      <div className="collective">
        <span className="collective__label">Istighfar recorded collectively</span>
        <span className="collective__value" aria-live="polite">
          {fmt(total)}
        </span>
        <span className="collective__goal">of {fmtCompact(goal)} — the Billion Covenant</span>
        <ProgressFiligree value={community?.total || 0} max={goal} compact />
        {!online && (
          <span className="collective__stale">Offline — showing last known totals</span>
        )}
      </div>

      {/* Real breakdown */}
      <div className="ribbon ribbon--wide">
        <div className="ribbon__cell">
          <span className="ribbon__value">{fmt(community?.today || 0)}</span>
          <span className="ribbon__label">Recorded today</span>
        </div>
        <div className="ribbon__cell">
          <span className="ribbon__value">{fmt(community?.contributors || 0)}</span>
          <span className="ribbon__label">Contributors</span>
        </div>
        <div className="ribbon__cell">
          <span className="ribbon__value">{fmtCompact(goal - (community?.total || 0))}</span>
          <span className="ribbon__label">Remaining</span>
        </div>
      </div>

      {/* Active groups — strictly real DB aggregates */}
      <div className="card">
        <div className="card__head">
          <span className="card__title">Active Circles</span>
          <a className="link-btn" href="#/groups">
            My groups →
          </a>
        </div>
        {topGroups.length === 0 ? (
          <p className="empty-note">
            No private circles yet. Create one with family and friends and your combined
            devotion will appear here.
          </p>
        ) : (
          <ul className="group-mini-list">
            {topGroups.map((g) => (
              <li key={g.id} className="group-mini">
                <span className="group-mini__name">{g.name}</span>
                <span className="group-mini__meta">
                  {g.members} member{g.members === 1 ? '' : 's'}
                </span>
                <span className="group-mini__total">{fmtCompact(g.total)}</span>
                <div className="group-mini__bar" aria-hidden="true">
                  <span
                    style={{ width: `${Math.min(100, ((g.total || 0) / (g.goal || 1)) * 100)}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card note-card">
        <p>
          Every number here is a live aggregate of recorded transactions — nothing is
          estimated or fabricated. Your own taps join this total the moment they sync.
        </p>
      </div>
    </div>
  )
}
