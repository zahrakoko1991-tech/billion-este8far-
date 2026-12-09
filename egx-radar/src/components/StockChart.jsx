import React, { useState } from 'react'

export function StockChart({ bars, vwapLine = true, emaLine = true, supports = [], resistances = [], gaps = [] }) {
  const [hoveredBar, setHoveredBar] = useState(null)

  if (!bars || bars.length === 0) {
    return (
      <div className="h-64 flex items-center justify-center text-slate-500 bg-slate-900/40 rounded-xl border border-slate-800">
        لا توجد بيانات شارت كافية للعرض
      </div>
    )
  }

  // Dimensions
  const width = 800
  const height = 360
  const paddingBottom = 70 // Reserve bottom for volume
  const chartHeight = height - paddingBottom - 30
  const paddingTop = 20
  const paddingX = 40

  const minPrice = Math.min(...bars.map(b => b.low)) * 0.985
  const maxPrice = Math.max(...bars.map(b => b.high)) * 1.015
  const priceRange = maxPrice - minPrice || 1

  const maxVolume = Math.max(...bars.map(b => b.volume)) || 1

  const barWidth = Math.max(3, (width - paddingX * 2) / bars.length - 2)

  // Coordinate mappers
  const getY = (price) => paddingTop + chartHeight - ((price - minPrice) / priceRange) * chartHeight
  const getVolY = (vol) => height - 10 - (vol / maxVolume) * (paddingBottom - 20)
  const getX = (index) => paddingX + index * ((width - paddingX * 2) / bars.length) + barWidth / 2

  // Build VWAP & EMA paths
  // Simple EMA calculation for chart line
  let emaPoints = []
  let prevEma = bars[0]?.close || 0
  const k = 2 / (20 + 1)
  bars.forEach((b, i) => {
    prevEma = (b.close - prevEma) * k + prevEma
    emaPoints.push(`${getX(i)},${getY(prevEma)}`)
  })
  const emaPath = emaPoints.length > 0 ? `M ${emaPoints.join(' L ')}` : ''

  // VWAP points
  let cumulativeTPV = 0
  let cumulativeVol = 0
  let vwapPoints = []
  bars.forEach((b, i) => {
    const tp = (b.high + b.low + b.close) / 3
    cumulativeTPV += tp * (b.volume || 1)
    cumulativeVol += (b.volume || 1)
    const vwap = cumulativeTPV / cumulativeVol
    vwapPoints.push(`${getX(i)},${getY(vwap)}`)
  })
  const vwapPath = vwapPoints.length > 0 ? `M ${vwapPoints.join(' L ')}` : ''

  return (
    <div className="relative w-full bg-[#0d131f] border border-slate-800 rounded-xl p-3 overflow-hidden select-none">
      {/* Tooltip header */}
      <div className="flex flex-wrap items-center justify-between text-xs text-slate-300 mb-2 px-2 pb-2 border-b border-slate-800/80">
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 bg-amber-400"></span>
            <span className="text-amber-400 font-mono">VWAP (متوسط السيولة)</span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 bg-cyan-400"></span>
            <span className="text-cyan-400 font-mono">EMA 20</span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 bg-emerald-400 border-dashed"></span>
            <span className="text-emerald-400 font-mono">دعوم</span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 bg-rose-400 border-dashed"></span>
            <span className="text-rose-400 font-mono">مقاومات</span>
          </span>
        </div>

        {hoveredBar ? (
          <div className="flex items-center gap-3 font-mono text-[11px] text-slate-200 bg-slate-800/90 px-3 py-1 rounded-md border border-slate-700">
            <span>تاريخ: <b className="text-white">{hoveredBar.date}</b></span>
            <span>افتتاح: <b>{hoveredBar.open}</b></span>
            <span>أعلى: <b className="text-emerald-400">{hoveredBar.high}</b></span>
            <span>أدنى: <b className="text-rose-400">{hoveredBar.low}</b></span>
            <span>إغلاق: <b className="text-cyan-400">{hoveredBar.close}</b></span>
            <span>حجم: <b>{hoveredBar.volume.toLocaleString()}</b></span>
          </div>
        ) : (
          <span className="text-slate-500 text-[11px]">حرّك المؤشر فوق الشموع لعرض التفاصيل اللحظية</span>
        )}
      </div>

      {/* SVG Canvas */}
      <div className="relative overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto min-w-[650px]"
          onMouseLeave={() => setHoveredBar(null)}
        >
          {/* Price grid lines */}
          {[0, 0.25, 0.5, 0.75, 1].map((pct, idx) => {
            const price = minPrice + pct * priceRange
            const y = getY(price)
            return (
              <g key={idx}>
                <line x1={paddingX} y1={y} x2={width - paddingX} y2={y} stroke="#1e293b" strokeDasharray="3 3" />
                <text x={width - paddingX + 5} y={y + 4} fill="#64748b" fontSize="10" fontFamily="monospace" textAnchor="start">
                  {price.toFixed(2)}
                </text>
              </g>
            )
          })}

          {/* Support reference lines */}
          {supports.slice(0, 2).map((s, idx) => {
            const y = getY(s)
            if (y < paddingTop || y > paddingTop + chartHeight) return null
            return (
              <g key={`sup-${idx}`}>
                <line x1={paddingX} y1={y} x2={width - paddingX} y2={y} stroke="#10b981" strokeWidth="1" strokeDasharray="4 2" />
                <text x={paddingX - 5} y={y + 3} fill="#10b981" fontSize="9" fontFamily="monospace" textAnchor="end">
                  دعم {s}
                </text>
              </g>
            )
          })}

          {/* Resistance reference lines */}
          {resistances.slice(0, 2).map((r, idx) => {
            const y = getY(r)
            if (y < paddingTop || y > paddingTop + chartHeight) return null
            return (
              <g key={`res-${idx}`}>
                <line x1={paddingX} y1={y} x2={width - paddingX} y2={y} stroke="#ef4444" strokeWidth="1" strokeDasharray="4 2" />
                <text x={paddingX - 5} y={y + 3} fill="#ef4444" fontSize="9" fontFamily="monospace" textAnchor="end">
                  مقاومة {r}
                </text>
              </g>
            )
          })}

          {/* Open Gaps overlay zones */}
          {gaps.filter(g => g.status !== 'CLOSED').slice(0, 2).map((g, idx) => {
            const y1 = getY(g.upperBound)
            const y2 = getY(g.lowerBound)
            const isBull = g.direction === 'BULLISH'
            return (
              <rect
                key={`gap-zone-${idx}`}
                x={paddingX}
                y={Math.min(y1, y2)}
                width={width - paddingX * 2}
                height={Math.max(3, Math.abs(y2 - y1))}
                fill={isBull ? 'rgba(16, 185, 129, 0.08)' : 'rgba(239, 68, 68, 0.08)'}
                stroke={isBull ? 'rgba(16, 185, 129, 0.3)' : 'rgba(239, 68, 68, 0.3)'}
                strokeDasharray="2 2"
              />
            )
          })}

          {/* Candlesticks & Volume Bars */}
          {bars.map((bar, i) => {
            const x = getX(i)
            const isUp = bar.close >= bar.open
            const candleColor = isUp ? '#10b981' : '#ef4444'

            const highY = getY(bar.high)
            const lowY = getY(bar.low)
            const openY = getY(bar.open)
            const closeY = getY(bar.close)

            const bodyTop = Math.min(openY, closeY)
            const bodyHeight = Math.max(2, Math.abs(closeY - openY))

            // Volume bar
            const volY = getVolY(bar.volume)
            const volHeight = height - 10 - volY

            return (
              <g
                key={i}
                className="cursor-pointer transition-opacity hover:opacity-80"
                onMouseEnter={() => setHoveredBar(bar)}
              >
                {/* Volume bar at bottom */}
                <rect
                  x={x - barWidth / 2}
                  y={volY}
                  width={barWidth}
                  height={volHeight}
                  fill={isUp ? 'rgba(16, 185, 129, 0.3)' : 'rgba(239, 68, 68, 0.3)'}
                />

                {/* Wick */}
                <line x1={x} y1={highY} x2={x} y2={lowY} stroke={candleColor} strokeWidth="1" />

                {/* Candle Body */}
                <rect
                  x={x - barWidth / 2}
                  y={bodyTop}
                  width={barWidth}
                  height={bodyHeight}
                  fill={candleColor}
                  rx="1"
                />
              </g>
            )
          })}

          {/* Lines overlays */}
          {vwapLine && <path d={vwapPath} fill="none" stroke="#f59e0b" strokeWidth="1.6" />}
          {emaLine && <path d={emaPath} fill="none" stroke="#06b6d4" strokeWidth="1.4" strokeDasharray="4 2" />}
        </svg>
      </div>
    </div>
  )
}
