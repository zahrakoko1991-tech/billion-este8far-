// Soft acoustic click for the counter — synthesized (no audio assets to
// download, works offline, tiny). Gated behind the user's sound pref.
let ctx = null

function getCtx() {
  if (typeof window === 'undefined') return null
  const AC = window.AudioContext || window.webkitAudioContext
  if (!AC) return null
  if (!ctx) ctx = new AC()
  if (ctx.state === 'suspended') ctx.resume().catch(() => {})
  return ctx
}

/** Short, warm "engraved tick" — a filtered noise burst + low sine thump. */
export function playClick(enabled) {
  if (!enabled) return
  try {
    const ac = getCtx()
    if (!ac) return
    const t = ac.currentTime

    const osc = ac.createOscillator()
    const gain = ac.createGain()
    osc.type = 'triangle'
    osc.frequency.setValueAtTime(1180, t)
    osc.frequency.exponentialRampToValueAtTime(640, t + 0.045)
    gain.gain.setValueAtTime(0.0001, t)
    gain.gain.exponentialRampToValueAtTime(0.16, t + 0.004)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.07)
    osc.connect(gain).connect(ac.destination)
    osc.start(t)
    osc.stop(t + 0.09)
  } catch {
    /* audio unavailable — silent is fine */
  }
}

/** Subtle celebratory chime when a sebha cycle completes. */
export function playMilestone(enabled) {
  if (!enabled) return
  try {
    const ac = getCtx()
    if (!ac) return
    const t = ac.currentTime
    ;[880, 1174.7, 1567.9].forEach((freq, i) => {
      const osc = ac.createOscillator()
      const gain = ac.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      const start = t + i * 0.07
      gain.gain.setValueAtTime(0.0001, start)
      gain.gain.exponentialRampToValueAtTime(0.1, start + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.5)
      osc.connect(gain).connect(ac.destination)
      osc.start(start)
      osc.stop(start + 0.55)
    })
  } catch {
    /* silent fallback */
  }
}

export function vibrate(enabled, pattern = 8) {
  if (!enabled) return
  try {
    navigator.vibrate?.(pattern)
  } catch {
    /* unsupported */
  }
}
