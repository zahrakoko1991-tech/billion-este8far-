import React, { useState, useEffect } from 'react'
import { Layers, RefreshCw, Filter, ArrowUpRight, ArrowDownRight, Compass } from 'lucide-react'

export function GapsScreen({ onSelectStock }) {
  const [gaps, setGaps] = useState([])
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState('OPEN') // 'OPEN' | 'CLOSED' | 'ALL'
  const [dirFilter, setDirFilter] = useState('ALL') // 'ALL' | 'BULLISH' | 'BEARISH'

  const fetchGaps = async () => {
    try {
      setLoading(true)
      const res = await fetch('/api/gaps')
      const json = await res.json()
      if (json.success) {
        setGaps(json.data)
      }
    } catch (err) {
      console.error(err)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchGaps()
  }, [])

  const filteredGaps = gaps.filter(g => {
    if (statusFilter === 'OPEN' && g.status === 'CLOSED') return false
    if (statusFilter === 'CLOSED' && g.status !== 'CLOSED') return false
    if (dirFilter === 'BULLISH' && g.direction !== 'BULLISH') return false
    if (dirFilter === 'BEARISH' && g.direction !== 'BEARISH') return false
    return true
  })

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="glass-panel p-5 rounded-2xl border border-slate-800 space-y-2">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
            <Layers className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-white">رادار الفجوات السعرية (Price Gap Radar)</h2>
            <p className="text-xs text-slate-400">
              تتبع الفجوات الصاعدة والهابطة، وحساب احتمالية اختبارها وتأثيرها على تحديد مناطق الدعم والمقاومة. لا نفترض إغلاق كل فجوة عشوائيًا.
            </p>
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="glass-panel p-4 rounded-xl border border-slate-800 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-400 font-semibold ml-2">حالة الفجوة:</span>
          {['OPEN', 'CLOSED', 'ALL'].map(st => (
            <button
              key={st}
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-lg font-semibold transition-colors border ${
                statusFilter === st
                  ? 'bg-slate-700 text-white border-slate-500'
                  : 'bg-slate-900 text-slate-400 border-slate-800 hover:bg-slate-800'
              }`}
            >
              {st === 'OPEN' ? 'مفتوحة وقائمة (Active)' : (st === 'CLOSED' ? 'أُغلقت تاريخياً' : 'الكل')}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-400 font-semibold ml-2">الاتجاه:</span>
          {['ALL', 'BULLISH', 'BEARISH'].map(dir => (
            <button
              key={dir}
              onClick={() => setDirFilter(dir)}
              className={`px-3 py-1.5 rounded-lg font-semibold transition-colors border ${
                dirFilter === dir
                  ? 'bg-slate-700 text-white border-slate-500'
                  : 'bg-slate-900 text-slate-400 border-slate-800 hover:bg-slate-800'
              }`}
            >
              {dir === 'ALL' ? 'جميع الاتجاهات' : (dir === 'BULLISH' ? '🟢 صاعدة (دعوم)' : '🔴 هابطة (مقاومات)')}
            </button>
          ))}

          <button
            onClick={fetchGaps}
            className="p-2 rounded-lg bg-slate-900 border border-slate-800 text-slate-400 hover:text-white"
            title="تحديث"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-emerald-400' : ''}`} />
          </button>
        </div>
      </div>

      {/* Gaps Table */}
      <div className="glass-panel rounded-2xl border border-slate-800 overflow-hidden shadow-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-right text-sm">
            <thead className="bg-slate-900/80 text-slate-400 text-xs border-b border-slate-800">
              <tr>
                <th className="py-3 px-4">السهم</th>
                <th className="py-3 px-4">تاريخ التكون</th>
                <th className="py-3 px-4">نوع واتجاه الفجوة</th>
                <th className="py-3 px-4">الحدود السعرية</th>
                <th className="py-3 px-4">الحجم والمسافة</th>
                <th className="py-3 px-4">احتمال الإغلاق</th>
                <th className="py-3 px-4">الحالة</th>
                <th className="py-3 px-4">التأثير على القرار</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-slate-200">
              {loading ? (
                <tr>
                  <td colSpan="8" className="py-12 text-center text-slate-500">
                    <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-cyan-400" />
                    جاري مسح الفجوات السعرية بالبورصة...
                  </td>
                </tr>
              ) : filteredGaps.length === 0 ? (
                <tr>
                  <td colSpan="8" className="py-12 text-center text-slate-500">
                    لا توجد فجوات تطابق معايير الفلترة المحددة.
                  </td>
                </tr>
              ) : (
                filteredGaps.map((g, idx) => {
                  const isBull = g.direction === 'BULLISH'
                  return (
                    <tr
                      key={idx}
                      className="hover:bg-slate-800/30 transition-colors cursor-pointer"
                      onClick={() => onSelectStock(g.symbol)}
                    >
                      <td className="py-3 px-4 font-bold text-white">
                        {g.nameAr} <span className="text-xs text-slate-400 font-mono">({g.symbol})</span>
                      </td>

                      <td className="py-3 px-4 font-mono text-xs text-slate-400">
                        {g.date}
                      </td>

                      <td className="py-3 px-4 text-xs">
                        <div className={`font-bold ${isBull ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {isBull ? '🟢 فجوة صاعدة' : '🔴 فجوة هابطة'}
                        </div>
                        <div className="text-[11px] text-slate-400">{g.typeAr}</div>
                      </td>

                      <td className="py-3 px-4 font-mono text-xs">
                        {g.lowerBound} - {g.upperBound} ج
                      </td>

                      <td className="py-3 px-4 font-mono text-xs">
                        <div>اتساع: <b>{g.gapSizePercent}%</b></div>
                        <div className="text-slate-400">مسافة: {g.distancePercent}%</div>
                      </td>

                      <td className="py-3 px-4 font-mono text-xs">
                        <span className="font-bold text-cyan-400">{g.fillProb}%</span>
                      </td>

                      <td className="py-3 px-4 text-xs font-semibold">
                        <span className={`px-2 py-0.5 rounded ${
                          g.status === 'CLOSED'
                            ? 'bg-slate-800 text-slate-400'
                            : (isBull ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300')
                        }`}>
                          {g.statusAr}
                        </span>
                      </td>

                      <td className="py-3 px-4 text-xs text-slate-300 max-w-xs">
                        {g.impactAr}
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
