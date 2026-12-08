import { useApp } from '../state/AppContext'
import MedallionCounter from '../components/MedallionCounter'
import ProgressFiligree from '../components/ProgressFiligree'
import SectionTitle from '../components/SectionTitle'
import { fmt, fmtCompact, pct } from '../lib/format'

const STEPS = [1, 5, 10]

export default function Home() {
  const { stats, pending, prefs, community, groups, tap, savePrefs } = useApp()

  // Display truth = server-authoritative totals + not-yet-flushed queue.
  const daily = stats.daily + pending.daily
  const lifetime = stats.lifetime + pending.lifetime
  const goal = prefs.dailyGoal || 1000
  const dayPct = pct(daily, goal)
  const activeGroup = groups.find((g) => g.id === prefs.activeGroup) || null

  const nextMilestone = [100, 500, 1000, 5000, 10_000, 50_000, 100_000, 1_000_000].find(
    (m) => m > lifetime
  )

  return (
    <div className="screen">
      <SectionTitle
        eyebrow={activeGroup ? `Counting for ${activeGroup.name}` : 'Your devotion'}
        title="The Medallion"
        arabic="المسبحة"
        right={
          <span className="streak-chip" title="Current daily streak">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true">
              <path d="M13 2c.5 4-2.5 5.5-2.5 8.5a3.5 3.5 0 0 0 7 0c0-1.2-.4-2.3-1-3.2 2.9 1.3 5 4.2 5 7.7A7.5 7.5 0 0 1 6.5 15c0-4.5 4-6.5 6.5-13z" />
            </svg>
            {stats.currentStreak}d
          </span>
        }
      />

      <MedallionCounter
        value={daily}
        step={prefs.step}
        sound={prefs.sound}
        haptic={prefs.haptic}
        onTap={() => tap({ source: 'counter' })}
      />

      {/* +1 / +5 / +10 selector — engraved segmented control */}
      <div className="step-select" role="radiogroup" aria-label="Count per tap">
        {STEPS.map((s) => (
          <button
            key={s}
            role="radio"
            aria-checked={prefs.step === s}
            className={`step-select__btn ${prefs.step === s ? 'is-active' : ''}`}
            onClick={() => savePrefs({ step: s })}
          >
            +{s}
          </button>
        ))}
      </div>

      {/* Live metrics ribbon */}
      <div className="ribbon" aria-label="Live metrics">
        <div className="ribbon__cell">
          <span className="ribbon__value">{fmtCompact(daily)}</span>
          <span className="ribbon__label">Today</span>
        </div>
        <div className="ribbon__cell">
          <span className="ribbon__value">{fmtCompact(lifetime)}</span>
          <span className="ribbon__label">Lifetime</span>
        </div>
        <div className="ribbon__cell">
          <span className="ribbon__value">{fmtCompact(lifetime)}</span>
          <span className="ribbon__label">My share</span>
        </div>
        <div className="ribbon__cell">
          <span className="ribbon__value">{fmtCompact(community?.contributors || 0)}</span>
          <span className="ribbon__label">Servants</span>
        </div>
      </div>

      {/* Daily achievement card */}
      <div className="card achievement-card">
        <div className="achievement-card__head">
          <span className="achievement-card__title">Daily Resolution</span>
          <span className="achievement-card__arabic" lang="ar">إتقان اليوم</span>
        </div>
        <ProgressFiligree
          value={daily}
          max={goal}
          size="sm"
          caption={`${fmt(Math.max(0, goal - daily))} until today's goal`}
        />
        <div className="achievement-card__foot">
          <span>
            <strong>{Math.round(dayPct)}%</strong> of {fmt(goal)}
          </span>
          {nextMilestone && (
            <span>
              Next honor at <strong>{fmtCompact(nextMilestone)}</strong>
            </span>
          )}
        </div>
      </div>

      {/* Billion-goal global progress — architectural filigree style */}
      <div className="card global-card">
        <div className="global-card__head">
          <span className="global-card__title">The Billion Covenant</span>
          <span className="global-card__arabic" lang="ar">عهد المليار</span>
        </div>
        <ProgressFiligree
          value={community?.total || 0}
          max={community?.goal || 1_000_000_000}
          label="Global Istighfar"
          compact
        />
        <div className="global-card__foot">
          <span>{fmt(community?.today || 0)} recorded today</span>
          <a className="link-btn" href="#/community">
            Enter the community →
          </a>
        </div>
      </div>
    </div>
  )
}
