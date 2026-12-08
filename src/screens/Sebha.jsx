import { useMemo, useRef, useState } from 'react'
import { useApp } from '../state/AppContext'
import SectionTitle from '../components/SectionTitle'
import ProgressFiligree from '../components/ProgressFiligree'
import { fmt } from '../lib/format'
import { playClick, playMilestone, vibrate } from '../lib/sound'

/** Curated authentic Adhkar presets with target cycles. */
const PRESETS = [
  {
    id: 'istighfar',
    name: 'Istighfar',
    arabic: 'أَسْتَغْفِرُ اللَّهَ',
    translit: 'Astaghfirullah',
    note: 'The seeking of forgiveness'
  },
  {
    id: 'tasbih',
    name: 'Tasbih',
    arabic: 'سُبْحَانَ اللَّهِ',
    translit: 'Subḥān Allāh',
    note: 'Glory be to Allah'
  },
  {
    id: 'tahmid',
    name: 'Tahmid',
    arabic: 'الْحَمْدُ لِلَّهِ',
    translit: 'Al-ḥamdu lillāh',
    note: 'All praise belongs to Allah'
  },
  {
    id: 'takbir',
    name: 'Takbir',
    arabic: 'اللَّهُ أَكْبَرُ',
    translit: 'Allāhu akbar',
    note: 'Allah is the Greatest'
  },
  {
    id: 'salawat',
    name: 'Salawāt',
    arabic: 'اللَّهُمَّ صَلِّ عَلَى مُحَمَّدٍ',
    translit: 'Allāhumma ṣalli ʿalā Muḥammad',
    note: 'Blessings upon the Prophet ﷺ'
  },
  {
    id: 'custom',
    name: 'Custom Dhikr',
    arabic: 'ذكر مخصص',
    translit: 'Your own dhikr',
    note: 'Write a personal formula'
  }
]

const TARGETS = [
  { value: 33, label: '33' },
  { value: 100, label: '100' },
  { value: 1000, label: '1000' },
  { value: 0, label: 'Open' }
]

const THEMES = [
  { id: 'onyx', label: 'Obsidian & Gold' },
  { id: 'jade', label: 'Dark Emerald Jade' },
  { id: 'pearl', label: 'Pearl Ivory' }
]

const BEAD_COUNT = 33

export default function Sebha() {
  const { prefs, savePrefs, tap } = useApp()
  const [presetId, setPresetId] = useState('istighfar')
  const [customText, setCustomText] = useState('')
  const [count, setCount] = useState(0)
  const [cycles, setCycles] = useState(0)
  const [pulse, setPulse] = useState(0)
  const countRef = useRef(0)

  const preset = PRESETS.find((p) => p.id === presetId) || PRESETS[0]
  const target = prefs.sebhaTarget ?? 33
  const dhikr = presetId === 'custom' ? customText : preset.translit
  const remaining = target === 0 ? null : Math.max(0, target - count)

  const beads = useMemo(
    () =>
      Array.from({ length: BEAD_COUNT }, (_, i) => {
        const angle = (i / BEAD_COUNT) * Math.PI * 2 - Math.PI / 2
        return { i, x: 50 + 42 * Math.cos(angle), y: 50 + 42 * Math.sin(angle) }
      }),
    []
  )

  function advance() {
    const next = countRef.current + 1
    countRef.current = next
    setCount(next)

    // Every bead is a real, durable transaction (idempotent queue).
    tap({ source: 'sebha', amount: 1, dhikr })

    const hitTarget = target > 0 && next >= target
    if (hitTarget) {
      countRef.current = 0
      setCount(0)
      setCycles((c) => c + 1)
      setPulse((p) => p + 1)
      playMilestone(prefs.sound)
      vibrate(prefs.haptic, [12, 40, 12, 40, 20])
    } else {
      playClick(prefs.sound)
      vibrate(prefs.haptic, 6)
    }
  }

  const activeBead = count % BEAD_COUNT

  return (
    <div className="screen">
      <SectionTitle eyebrow="Tasbeeh Studio" title="Digital Sebha" arabic="السبحة الرقمية" />

      {/* Preset chooser */}
      <div className="preset-row" role="tablist" aria-label="Dhikr presets">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            role="tab"
            aria-selected={presetId === p.id}
            className={`chip ${presetId === p.id ? 'is-active' : ''}`}
            onClick={() => setPresetId(p.id)}
          >
            {p.name}
          </button>
        ))}
      </div>

      {presetId === 'custom' && (
        <input
          className="field"
          type="text"
          maxLength={120}
          placeholder="Write your dhikr…"
          value={customText}
          onChange={(e) => setCustomText(e.target.value)}
          aria-label="Custom dhikr"
        />
      )}

      {/* Bead ring */}
      <div className={`sebha sebha--${prefs.sebhaTheme}`}>
        <button
          className="sebha__ring"
          onClick={advance}
          aria-label={`Record one bead of ${dhikr || preset.name}`}
        >
          <svg viewBox="0 0 100 100" className="sebha__svg" aria-hidden="true">
            <circle cx="50" cy="50" r="42" className="sebha__thread" />
            {beads.map((b) => (
              <circle
                key={b.i}
                cx={b.x}
                cy={b.y}
                r={b.i === activeBead ? 4.6 : 3.4}
                className={`sebha__bead ${b.i === activeBead ? 'is-active' : ''} ${
                  target > 0 && b.i < count % BEAD_COUNT ? 'is-done' : ''
                }`}
              />
            ))}
          </svg>
          <span className="sebha__center">
            <span className="sebha__arabic" lang="ar">
              {preset.arabic}
            </span>
            <span className="sebha__count">{fmt(count)}</span>
            <span className="sebha__sub">
              {target === 0 ? 'open count' : `${remaining} to cycle`}
              {cycles > 0 && ` · ${cycles} cycle${cycles > 1 ? 's' : ''}`}
            </span>
          </span>
          {pulse > 0 && <span key={pulse} className="sebha__pulse" aria-hidden="true" />}
        </button>
      </div>

      {/* Target cycles */}
      <div className="step-select" role="radiogroup" aria-label="Target cycle">
        {TARGETS.map((t) => (
          <button
            key={t.value}
            role="radio"
            aria-checked={prefs.sebhaTarget === t.value}
            className={`step-select__btn ${prefs.sebhaTarget === t.value ? 'is-active' : ''}`}
            onClick={() => savePrefs({ sebhaTarget: t.value })}
          >
            {t.label}
          </button>
        ))}
      </div>

      {target > 0 && (
        <div className="card">
          <ProgressFiligree
            value={count}
            max={target}
            label="Current cycle"
            caption={`${fmt(count)} / ${fmt(target)}`}
            size="sm"
          />
        </div>
      )}

      {/* Bead themes */}
      <div className="theme-row" role="radiogroup" aria-label="Bead theme">
        {THEMES.map((t) => (
          <button
            key={t.id}
            role="radio"
            aria-checked={prefs.sebhaTheme === t.id}
            className={`theme-swatch theme-swatch--${t.id} ${
              prefs.sebhaTheme === t.id ? 'is-active' : ''
            }`}
            onClick={() => savePrefs({ sebhaTheme: t.id })}
          >
            <span className="theme-swatch__dot" aria-hidden="true" />
            {t.label}
          </button>
        ))}
      </div>

      <p className="fine-print">
        {preset.note} — every bead is recorded as a real, offline-safe transaction and counts
        toward your lifetime and community totals.
      </p>
    </div>
  )
}
