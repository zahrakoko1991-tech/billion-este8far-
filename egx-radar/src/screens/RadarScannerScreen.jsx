import React, { useState, useEffect } from 'react'
import { Search, Filter, RefreshCw, Eye, PlusCircle, CheckCircle2, TrendingUp, AlertTriangle, ShieldCheck } from 'lucide-react'
import { DecisionBadge } from '../components/DecisionBadge'

export function RadarScannerScreen({ onSelectStock, onExecuteBuy, portfolio }) {
  const [stocks, setStocks] = useState([])
  const [loading, setLoading] = useState(true)
  const [filterType, setFilterType] = useState('ALL') // 'ALL' | 'BUY' | 'SELL' | 'HOLD' | 'WAIT' | 'ACCUMULATION'
  const [searchQuery, setSearchQuery] = useState('')
  const [isRefreshing, setIsRefreshing] = useState(false)

  const fetchScanner = async () => {
    try {
      setIsRefreshing(true)
      const res = await fetch('/api/scanner')
      const json = await res.json()
      if (json.success) {
        setStocks(json.data)
      }
    } catch (err) {
      console.error('Failed to load scanner:', err)
    } finally {
      setLoading(false)
      setIsRefreshing(false)
    }
  }

  useEffect(() => {
    fetchScanner()
    const interval = setInterval(fetchScanner, 30000) // auto-refresh every 30s
    return () => clearInterval(interval)
  }, [])

  // Filter stocks
  const filteredStocks = stocks.filter(stock => {
    const matchesSearch = stock.symbol.toLowerCase().includes(searchQuery.toLowerCase()) ||
                          stock.nameAr.includes(searchQuery) ||
                          stock.sectorAr.includes(searchQuery)

    if (!matchesSearch) return false

    if (filterType === 'ALL') return true
    if (filterType === 'BUY') return stock.decision === 'BUY'
    if (filterType === 'SELL') return stock.decision === 'SELL'
    if (filterType === 'HOLD') return stock.decision === 'HOLD'
    if (filterType === 'WAIT') return stock.decision === 'WAIT'
    if (filterType === 'ACCUMULATION') return stock.accumulationScore >= 65
    return true
  })

  // Summary counts
  const buyCount = stocks.filter(s => s.decision === 'BUY').length
  const sellCount = stocks.filter(s => s.decision === 'SELL').length
  const holdCount = stocks.filter(s => s.decision === 'HOLD').length
  const waitCount = stocks.filter(s => s.decision === 'WAIT').length
  const totalTurnover = stocks.reduce((acc, s) => acc + (s.todayTurnoverEGP || 0), 0)

  return (
    <div className="space-y-6">
      {/* Top Banner / Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3.5">
        <div className="glass-panel p-3.5 rounded-xl border border-slate-800">
          <span className="text-xs text-slate-400 block mb-1">الأسهم المراقبة</span>
          <span className="font-mono text-xl font-black text-white">{stocks.length} سهم</span>
          <span className="text-[11px] text-slate-500 block mt-0.5">أعلى سيولة بالبورصة</span>
        </div>

        <div className="glass-panel p-3.5 rounded-xl border border-emerald-500/20 bg-emerald-500/5">
          <span className="text-xs text-emerald-400 block mb-1 font-semibold">إشارات شراء (BUY)</span>
          <span className="font-mono text-xl font-black text-emerald-400">{buyCount} فرصة</span>
          <span className="text-[11px] text-emerald-500/70 block mt-0.5">مكتملة شروط الجودة</span>
        </div>

        <div className="glass-panel p-3.5 rounded-xl border border-rose-500/20 bg-rose-500/5">
          <span className="text-xs text-rose-400 block mb-1 font-semibold">إشارات خروج (SELL)</span>
          <span className="font-mono text-xl font-black text-rose-400">{sellCount} تحذير</span>
          <span className="text-[11px] text-rose-500/70 block mt-0.5">تصريف أو كسر وقف</span>
        </div>

        <div className="glass-panel p-3.5 rounded-xl border border-amber-500/20 bg-amber-500/5">
          <span className="text-xs text-amber-400 block mb-1 font-semibold">احتفاظ (HOLD)</span>
          <span className="font-mono text-xl font-black text-amber-400">{holdCount} مراكز</span>
          <span className="text-[11px] text-amber-500/70 block mt-0.5">اتجاه صاعد محمي</span>
        </div>

        <div className="glass-panel p-3.5 rounded-xl border border-slate-700/40 bg-slate-800/20 col-span-2 sm:col-span-1">
          <span className="text-xs text-slate-400 block mb-1">انتظار (WAIT)</span>
          <span className="font-mono text-xl font-black text-slate-300">{waitCount} سهم</span>
          <span className="text-[11px] text-slate-500 block mt-0.5">حماية رأس المال</span>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="glass-panel p-4 rounded-2xl border border-slate-800 flex flex-wrap items-center justify-between gap-4">
        {/* Search */}
        <div className="relative flex-1 min-w-[240px]">
          <Search className="absolute right-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            type="text"
            placeholder="بحث بكود السهم أو الاسم (مثال: COMI, طلعت مصطفى)..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-slate-900/90 border border-slate-700/80 rounded-xl pr-10 pl-4 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 transition-colors"
          />
        </div>

        {/* Filter Pills */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {[
            { id: 'ALL', label: 'الكل' },
            { id: 'BUY', label: `شراء (${buyCount})`, color: 'text-emerald-400' },
            { id: 'SELL', label: `خروج (${sellCount})`, color: 'text-rose-400' },
            { id: 'HOLD', label: `احتفاظ (${holdCount})`, color: 'text-amber-400' },
            { id: 'WAIT', label: `انتظار (${waitCount})`, color: 'text-slate-400' },
            { id: 'ACCUMULATION', label: 'تجميع الحيتان 🐋', color: 'text-cyan-400' }
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setFilterType(tab.id)}
              className={`px-3 py-1.5 rounded-lg font-semibold transition-all border ${
                filterType === tab.id
                  ? 'bg-slate-700 text-white border-slate-500 shadow-md'
                  : 'bg-slate-900/60 text-slate-400 border-slate-800 hover:bg-slate-800/80'
              }`}
            >
              <span className={tab.color || ''}>{tab.label}</span>
            </button>
          ))}

          <button
            onClick={fetchScanner}
            disabled={isRefreshing}
            className="p-2 rounded-lg bg-slate-900 border border-slate-800 text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            title="تحديث البيانات"
          >
            <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-emerald-400' : ''}`} />
          </button>
        </div>
      </div>

      {/* Main Radar Table */}
      <div className="glass-panel rounded-2xl border border-slate-800 overflow-hidden shadow-2xl">
        <div className="overflow-x-auto">
          <table className="w-full text-right text-sm">
            <thead className="bg-slate-900/90 text-slate-400 text-xs border-b border-slate-800">
              <tr>
                <th className="py-3.5 px-4 font-bold">السهم والكود</th>
                <th className="py-3.5 px-4 font-bold">السعر والتغير</th>
                <th className="py-3.5 px-4 font-bold">قيمة التداول (اليوم)</th>
                <th className="py-3.5 px-4 font-bold">السيولة والحيتان</th>
                <th className="py-3.5 px-4 font-bold text-center">القرار الكمي</th>
                <th className="py-3.5 px-4 font-bold">خطة التداول (الدخول / الهدف / الوقف)</th>
                <th className="py-3.5 px-4 font-bold text-center">الإجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-slate-200">
              {loading ? (
                <tr>
                  <td colSpan="7" className="py-12 text-center text-slate-500">
                    <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-emerald-400" />
                    جاري فحص مؤشرات البورصة والسيولة...
                  </td>
                </tr>
              ) : filteredStocks.length === 0 ? (
                <tr>
                  <td colSpan="7" className="py-12 text-center text-slate-500">
                    لا توجد أسهم تطابق معايير الفلترة الحالية.
                  </td>
                </tr>
              ) : (
                filteredStocks.map((stock) => {
                  const isPositive = stock.changePercent >= 0
                  return (
                    <tr
                      key={stock.symbol}
                      className="hover:bg-slate-800/40 transition-colors group cursor-pointer"
                      onClick={() => onSelectStock(stock.symbol)}
                    >
                      {/* Symbol & Name */}
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2.5">
                          <div className="w-9 h-9 rounded-xl bg-slate-800 flex items-center justify-center font-mono font-bold text-xs text-emerald-400 border border-slate-700">
                            {stock.symbol.slice(0, 4)}
                          </div>
                          <div>
                            <div className="font-bold text-white flex items-center gap-1.5">
                              {stock.nameAr}
                              {stock.isHeld && (
                                <span className="px-1.5 py-0.2 rounded text-[10px] bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                                  بالمحفظة
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-400 font-mono">
                              {stock.symbol} • {stock.sectorAr}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Price & Change */}
                      <td className="py-3.5 px-4 font-mono">
                        <div className="font-bold text-base text-slate-100">
                          {stock.lastPrice?.toFixed(2)} ج.م
                        </div>
                        <div className={`text-xs font-semibold flex items-center gap-1 ${
                          isPositive ? 'text-emerald-400' : 'text-rose-400'
                        }`}>
                          {isPositive ? '▲ +' : '▼ '}{stock.changePercent?.toFixed(2)}%
                        </div>
                      </td>

                      {/* Daily Turnover & RVOL */}
                      <td className="py-3.5 px-4 font-mono">
                        <div className="text-slate-200 font-semibold">
                          {(stock.todayTurnoverEGP / 1000000).toFixed(1)} مليون ج
                        </div>
                        <div className="text-[11px] text-slate-400 font-sans">
                          حجم نسبي RVOL: <b className="text-cyan-400 font-mono">{stock.rvol}x</b>
                        </div>
                      </td>

                      {/* Smart Money Flow Gauge */}
                      <td className="py-3.5 px-4">
                        <div className="w-32 space-y-1">
                          <div className="flex justify-between text-[10px] font-mono">
                            <span className="text-emerald-400">تجميع {stock.accumulationScore}%</span>
                            <span className="text-rose-400">{stock.distributionScore}%</span>
                          </div>
                          <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden flex">
                            <div className="h-full bg-emerald-400" style={{ width: `${stock.accumulationScore}%` }} />
                            <div className="h-full bg-rose-500" style={{ width: `${stock.distributionScore}%` }} />
                          </div>
                        </div>
                      </td>

                      {/* Decision Badge */}
                      <td className="py-3.5 px-4 text-center">
                        <DecisionBadge decision={stock.decision} confidence={stock.confidencePercent} />
                      </td>

                      {/* Trade Plan */}
                      <td className="py-3.5 px-4 font-mono text-xs">
                        {stock.decision === 'BUY' ? (
                          <div className="space-y-0.5">
                            <div className="text-emerald-400">
                              هدف 1: <b>{stock.target1} ج</b> ({stock.riskRewardRatio}:1)
                            </div>
                            <div className="text-rose-400">
                              وقف: <b>{stock.stopLoss} ج</b>
                            </div>
                          </div>
                        ) : stock.decision === 'SELL' ? (
                          <div className="text-rose-400 font-sans font-semibold">
                            ⚠️ تفعيل أمر التخارج فورًا
                          </div>
                        ) : stock.decision === 'HOLD' ? (
                          <div className="text-amber-400 font-sans">
                            مستهدف: <b>{stock.target1} ج</b> | استمرار الاحتفاظ
                          </div>
                        ) : (
                          <span className="text-slate-500 font-sans">عدم اكتمال شروط المخاطرة الآمنة</span>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="py-3.5 px-4 text-center" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            onClick={() => onSelectStock(stock.symbol)}
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors border border-slate-700"
                            title="عرض الشارت والتحليل الكامل"
                          >
                            <Eye className="w-4 h-4" />
                          </button>

                          {stock.decision === 'BUY' && !stock.isHeld && (
                            <button
                              onClick={() => onExecuteBuy(stock.symbol)}
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs transition-colors flex items-center gap-1"
                              title="تنفيذ شراء بالمحفظة"
                            >
                              <PlusCircle className="w-3.5 h-3.5" />
                              شراء
                            </button>
                          )}
                        </div>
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
