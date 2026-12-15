import { useEffect, useState } from 'react'
import { useApp } from '../state/AppContext'
import { api } from '../lib/api'
import SectionTitle from '../components/SectionTitle'
import ProgressFiligree from '../components/ProgressFiligree'
import { dayLabel, fmt, fmtCompact } from '../lib/format'

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S']

export default function Achievements() {
  const { userId, stats, prefs, profile, pending } = useApp()
  const [ach, setAch] = useState(null)
  const [shareMsg, setShareMsg] = useState('')

  useEffect(() => {
    api
      .achievements(userId)
      .then(setAch)
      .catch(() => setAch(null))
  }, [userId, stats.lifetime])

  const series = ach?.series || stats.series || []
  // Server truth + not-yet-flushed queue (same rule as Home).
  const queued = pending.lifetime
  const daily = (ach?.daily ?? stats.daily ?? 0) + pending.daily
  const weekly = series.slice(-7).reduce((s, d) => s + d.total, 0) + queued
  const monthly = series.slice(-30).reduce((s, d) => s + d.total, 0) + queued
  const lifetime = (ach?.lifetime ?? stats.lifetime ?? 0) + queued
  const maxDay = Math.max(1, ...series.map((d) => d.total))
  const achieved = (ach?.milestones || []).filter((m) => m.achieved)

  /** Shareable luxury card: drawn as SVG → PNG download.
   *  Shows only nickname/display name (or "A Servant") + non-private
   *  aggregates — never ids, never exact histories. */
  function shareCard() {
    const who =
      (prefs && (profile?.nickname || profile?.display_name)) || 'A Servant'
    const safeWho = String(who).replace(/[&<>"']/g, (char) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'
    })[char])
    const date = new Date().toLocaleDateString()
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350" viewBox="0 0 1080 1350">
<defs>
  <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#E6C775"/><stop offset="0.5" stop-color="#D4AF37"/><stop offset="1" stop-color="#C5A059"/>
  </linearGradient>
  <radialGradient id="bg" cx="0.5" cy="0.35" r="0.9">
    <stop offset="0" stop-color="#16181E"/><stop offset="1" stop-color="#070709"/>
  </radialGradient>
</defs>
<rect width="1080" height="1350" fill="url(#bg)"/>
<rect x="40" y="40" width="1000" height="1270" fill="none" stroke="url(#g)" stroke-width="4"/>
<rect x="58" y="58" width="964" height="1234" fill="none" stroke="url(#g)" stroke-width="1.5" opacity="0.5"/>
<text x="540" y="180" text-anchor="middle" font-family="Georgia, serif" font-size="30" letter-spacing="8" fill="url(#g)">BILLION ESTE8FAR</text>
<text x="540" y="260" text-anchor="middle" font-family="Georgia, serif" font-size="30" fill="#9A958C">${who} · ${date}</text>
<path d="M340 310h400" stroke="url(#g)" stroke-width="2"/>
<path d="M540 300l10 10-10 10-10-10z" fill="url(#g)"/>
<text x="540" y="640" text-anchor="middle" font-family="Georgia, serif" font-size="170" font-weight="bold" fill="url(#g)">${fmt(lifetime)}</text>
<text x="540" y="710" text-anchor="middle" font-family="Georgia, serif" font-size="34" letter-spacing="8" fill="#F4F0E8">ISTIGHFAR RECORDED</text>
<text x="540" y="860" text-anchor="middle" font-family="Georgia, serif" font-size="56" fill="#F4F0E8">${stats.currentStreak}-day streak</text>
<text x="540" y="940" text-anchor="middle" font-family="Georgia, serif" font-size="34" fill="#9A958C">Best streak ${stats.bestStreak} · ${achieved.length} honors</text>
<text x="540" y="1160" text-anchor="middle" font-family="Georgia, serif" font-size="30" letter-spacing="6" fill="#9A958C">toward the Billion Covenant</text>
<text x="540" y="1240" text-anchor="middle" font-family="Georgia, serif" font-size="26" fill="#C5A059">استغفار</text>
</svg>`
    try {
      const img = new Image()
      img.onload = () => {
        const canvas = document.createElement('canvas')
        canvas.width = 1080
        canvas.height = 1350
        const ctx = canvas.getContext('2d')
        ctx.drawImage(img, 0, 0)
        canvas.toBlob((blob) => {
          if (!blob) return setShareMsg('Could not render card')
          const url = URL.createObjectURL(blob)
          const a = document.createElement('a')
          a.href = url
          a.download = `billion-este8far-${lifetime}.png`
          a.click()
          setTimeout(() => URL.revokeObjectURL(url), 4000)
          setShareMsg('Card downloaded — share it anywhere.')
        }, 'image/png')
      }
      img.onerror = () => setShareMsg('Could not render card')
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
    } catch {
      setShareMsg('Sharing is not supported on this device')
    }
  }

  return (
    <div className="screen">
      <SectionTitle eyebrow="Written in gold" title="My Honors" arabic="إنجازاتي" />

      {/* Streak pair */}
      <div className="ribbon ribbon--wide">
        <div className="ribbon__cell">
          <span className="ribbon__value ribbon__value--gold">{stats.currentStreak}</span>
          <span className="ribbon__label">Day streak</span>
        </div>
        <div className="ribbon__cell">
          <span className="ribbon__value">{stats.bestStreak}</span>
          <span className="ribbon__label">Best streak</span>
        </div>
        <div className="ribbon__cell">
          <span className="ribbon__value">{fmt(ach?.daysMeetingGoal || 0)}</span>
          <span className="ribbon__label">Goal days</span>
        </div>
      </div>

      {/* Period totals */}
      <div className="card">
        <div className="card__head">
          <span className="card__title">Totals</span>
        </div>
        <ul className="totals-list">
          <li>
            <span>Today</span>
            <strong>{fmt(daily)}</strong>
          </li>
          <li>
            <span>Last 7 days</span>
            <strong>{fmt(weekly)}</strong>
          </li>
          <li>
            <span>Last 30 days</span>
            <strong>{fmt(monthly)}</strong>
          </li>
          <li>
            <span>Lifetime</span>
            <strong className="gold-text">{fmt(lifetime)}</strong>
          </li>
        </ul>
      </div>

      {/* 90-day devotional heatmap */}
      <div className="card">
        <div className="card__head">
          <span className="card__title">90 days of devotion</span>
          <span className="card__sub">less → more</span>
        </div>
        <div className="heatmap" role="img" aria-label="Activity over the last 90 days">
          {series.map((d) => {
            const intensity = d.total === 0 ? 0 : 0.18 + 0.82 * (d.total / maxDay)
            return (
              <span
                key={d.day}
                className="heatmap__cell"
                title={`${dayLabel(d.day)}: ${fmt(d.total)}`}
                style={{
                  background:
                    d.total === 0 ? 'rgba(255,255,255,0.04)' : `rgba(212,175,55,${intensity})`
                }}
              />
            )
          })}
        </div>
        <div className="heatmap__axis" aria-hidden="true">
          <span>{series[0] ? dayLabel(series[0].day) : ''}</span>
          <span>{series.length ? dayLabel(series[series.length - 1].day) : ''}</span>
        </div>
      </div>

      {/* Milestones */}
      <div className="card">
        <div className="card__head">
          <span className="card__title">Milestones</span>
        </div>
        <ul className="milestone-list">
          {(ach?.milestones || []).map((m) => (
            <li key={m.threshold} className={`milestone ${m.achieved ? 'is-achieved' : ''}`}>
              <span className="milestone__seal" aria-hidden="true">
                {m.achieved ? '✦' : '·'}
              </span>
              <span className="milestone__label">{fmtCompact(m.threshold)}</span>
              <span className="milestone__state">{m.achieved ? 'honored' : 'ahead'}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* Share */}
      <div className="card note-card">
        <div className="card__head">
          <span className="card__title">Share your honor</span>
        </div>
        <p>
          Renders a royal summary card with your name (or “A Servant”) and totals only —
          never your private history or identifiers.
        </p>
        <button className="btn btn--gold" onClick={shareCard}>
          Generate achievement card
        </button>
        {shareMsg && <p className="fine-print">{shareMsg}</p>}
      </div>
    </div>
  )
}
