import React, { useState, useEffect } from 'react'
import { Wallet, Shield, TrendingUp, AlertCircle, RefreshCw, ArrowUpRight, ArrowDownRight, Percent, RotateCcw, CheckCircle } from 'lucide-react'
import { DecisionBadge } from '../components/DecisionBadge'

export function PortfolioScreen({ onSelectStock }) {
  const [portfolio, setPortfolio] = useState(null)
  const [loading, setLoading] = useState(true)
  const [sellingSymbol, setSellingSymbol] = useState(null)
  const [actionMessage, setActionMessage] = useState(null)

  const fetchPortfolio = async () => {
    try {
      const res = await fetch('/api/portfolio')
      const json = await res.json()
      if (json.success) {
        setPortfolio(json.data)
      }
    } catch (err) {
      console.error('Failed to fetch portfolio:', err)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchPortfolio()
  }, [])

  const handleSell = async (symbol) => {
    try {
      setSellingSymbol(symbol)
      const res = await fetch('/api/portfolio/sell', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol, reasonAr: 'تنفيذ قرار الخروج وجني الأرباح / حماية رأس المال' })
      })
      const json = await res.json()
      if (json.success) {
        setActionMessage(json.messageAr)
        fetchPortfolio()
      } else {
        alert(json.error)
      }
    } catch (err) {
      console.error(err)
    } finally {
      setSellingSymbol(null)
    }
  }

  const handleReset = async () => {
    if (!window.confirm('هل أنت متأكد من إعادة ضبط المحفظة إلى رأس المال الابتدائي 140,000 جنيه بالكامل؟')) return
    try {
      const res = await fetch('/api/portfolio/reset', { method: 'POST' })
      const json = await res.json()
      if (json.success) {
        setActionMessage(json.messageAr)
        fetchPortfolio()
      }
    } catch (err) {
      console.error(err)
    }
  }

  if (loading || !portfolio) {
    return (
      <div className="py-20 text-center text-slate-500">
        <RefreshCw className="w-8 h-8 animate-spin mx-auto mb-3 text-emerald-400" />
        جاري تحميل بيانات محفظة الـ 140,000 جنيه...
      </div>
    )
  }

  const isProfitable = portfolio.totalReturnPercent >= 0

  return (
    <div className="space-y-6">
      {/* Action Notification */}
      {actionMessage && (
        <div className="p-4 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-sm flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CheckCircle className="w-5 h-5 text-emerald-400 shrink-0" />
            <span>{actionMessage}</span>
          </div>
          <button onClick={() => setActionMessage(null)} className="text-slate-400 hover:text-white text-xs">
            إغلاق ✕
          </button>
        </div>
      )}

      {/* Main KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* NAV */}
        <div className="glass-panel p-5 rounded-2xl border border-slate-800 relative overflow-hidden">
          <div className="flex justify-between items-start mb-2">
            <span className="text-xs font-semibold text-slate-400">صافي قيمة المحفظة (NAV)</span>
            <div className="p-2 rounded-xl bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
              <Wallet className="w-5 h-5" />
            </div>
          </div>
          <div className="font-mono text-2xl font-black text-white mb-1">
            {portfolio.nav?.toLocaleString()} <span className="text-sm font-sans font-normal text-slate-400">ج.م</span>
          </div>
          <div className={`text-xs font-semibold flex items-center gap-1 ${isProfitable ? 'text-emerald-400' : 'text-rose-400'}`}>
            {isProfitable ? '▲ +' : '▼ '}{portfolio.totalReturnPercent}% (رأس المال الابتدائي: {portfolio.initialCapital?.toLocaleString()} ج)
          </div>
        </div>

        {/* Cash Reserve */}
        <div className="glass-panel p-5 rounded-2xl border border-emerald-500/20 bg-emerald-500/5 relative overflow-hidden">
          <div className="flex justify-between items-start mb-2">
            <span className="text-xs font-semibold text-emerald-400">السيولة النقدية الحرة (كاش)</span>
            <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
              <Percent className="w-5 h-5" />
            </div>
          </div>
          <div className="font-mono text-2xl font-black text-emerald-300 mb-1">
            {portfolio.cash?.toLocaleString()} <span className="text-sm font-sans font-normal text-emerald-500">ج.م</span>
          </div>
          <div className="text-xs text-slate-300 font-semibold">
            احتياطي نقدي: <b className="text-emerald-400 font-mono">{portfolio.cashReservePercent}%</b> (الحد الأدنى المحمي: 20%)
          </div>
        </div>

        {/* Invested Capital & Positions */}
        <div className="glass-panel p-5 rounded-2xl border border-slate-800 relative overflow-hidden">
          <div className="flex justify-between items-start mb-2">
            <span className="text-xs font-semibold text-slate-400">رأس المال المستثمر</span>
            <div className="p-2 rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/20">
              <TrendingUp className="w-5 h-5" />
            </div>
          </div>
          <div className="font-mono text-2xl font-black text-white mb-1">
            {portfolio.investedCapital?.toLocaleString()} <span className="text-sm font-sans font-normal text-slate-400">ج.م</span>
          </div>
          <div className="text-xs text-slate-300">
            عدد المراكز: <b className="text-amber-400 font-mono">{portfolio.openPositionsCount}</b> من أصل {portfolio.maxAllowedPositions} أسهم كحد أقصى
          </div>
        </div>

        {/* Risk & Fees */}
        <div className="glass-panel p-5 rounded-2xl border border-slate-800 relative overflow-hidden">
          <div className="flex justify-between items-start mb-2">
            <span className="text-xs font-semibold text-slate-400">العمولات وكابح المخاطر</span>
            <div className="p-2 rounded-xl bg-slate-800 text-slate-300 border border-slate-700">
              <Shield className="w-5 h-5" />
            </div>
          </div>
          <div className="font-mono text-lg font-bold text-slate-200 mb-1">
            عمولات مسددة: <span className="text-amber-400">{portfolio.totalFeesPaid} ج</span>
          </div>
          <div className="text-xs text-emerald-400 font-semibold flex items-center gap-1">
            🛡️ كابح المخاطر: {portfolio.isCircuitBreakerActive ? 'مفعل (حماية)' : 'آمن (التراجع أقل من 8%)'}
          </div>
        </div>
      </div>

      {/* Dynamic Sizing Logic Explanation Banner */}
      <div className="glass-panel p-4 rounded-xl border border-slate-800 bg-slate-900/60 text-xs text-slate-300 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Shield className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>
            <b>قاعدة الحجم الكمي لمحفظة 140,000 ج:</b> التوزيع الأمثل هو 3 إلى 4 أسهم كحد أقصى (تخصيص 20-25 ألف لكل مركز) مع الحفاظ الدائم على احتياطي نقدي لا يقل عن 20%، لمنع تأكل رأس المال بالعمولات وضمان سيولة التعزيز وإعادة الدخول.
          </span>
        </div>
        <button
          onClick={handleReset}
          className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 font-semibold transition-colors flex items-center gap-1.5"
          title="إعادة ضبط المحفظة"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          إعادة ضبط (140k كاش)
        </button>
      </div>

      {/* Open Positions Table */}
      <div className="glass-panel rounded-2xl border border-slate-800 overflow-hidden shadow-xl">
        <div className="p-4 border-b border-slate-800 flex justify-between items-center bg-slate-900/80">
          <div>
            <h3 className="font-bold text-white text-base">المراكز المفتوحة حالياً بالمحفظة</h3>
            <p className="text-xs text-slate-400">مراقبة لحظية للربح والخسارة بعد احتساب عمولات البورصة ومصر للمقاصة والرقابة المالية</p>
          </div>
          <span className="px-3 py-1 rounded-full text-xs font-mono font-bold bg-slate-800 text-cyan-400 border border-slate-700">
            {portfolio.positions?.length || 0} مراكز نشطة
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right text-sm">
            <thead className="bg-slate-900/60 text-slate-400 text-xs border-b border-slate-800">
              <tr>
                <th className="py-3 px-4">السهم</th>
                <th className="py-3 px-4">الدورة السنوية</th>
                <th className="py-3 px-4">الكمية وسعر الدخول</th>
                <th className="py-3 px-4">السعر الحالي والقيمة</th>
                <th className="py-3 px-4">صافي الربح / الخسارة</th>
                <th className="py-3 px-4">وقف الخسارة والمستهدف</th>
                <th className="py-3 px-4 text-center">القرار الحالي</th>
                <th className="py-3 px-4 text-center">الإجراء</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-slate-200">
              {portfolio.positions?.length === 0 ? (
                <tr>
                  <td colSpan="8" className="py-12 text-center text-slate-500">
                    لا توجد مراكز مفتوحة حاليًا. المحفظة تحتفظ بنسبة 100% كاش بانتظار فرص شراء مطابقة لشروط الأمان الكمي.
                  </td>
                </tr>
              ) : (
                portfolio.positions?.map((pos) => {
                  const isProfit = pos.netPnLEGP >= 0
                  return (
                    <tr key={pos.symbol} className="hover:bg-slate-800/30 transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="font-bold text-white">{pos.nameAr}</div>
                        <div className="text-xs text-slate-400 font-mono">{pos.symbol}</div>
                      </td>

                      <td className="py-3.5 px-4 font-mono text-xs">
                        <span className="px-2 py-0.5 rounded bg-slate-800 text-cyan-400 border border-slate-700">
                          الدورة #{pos.cycleNumber}
                        </span>
                      </td>

                      <td className="py-3.5 px-4 font-mono">
                        <div><b>{pos.shares}</b> سهم</div>
                        <div className="text-xs text-slate-400">شراء: {pos.entryPrice?.toFixed(2)} ج</div>
                      </td>

                      <td className="py-3.5 px-4 font-mono">
                        <div>{pos.currentPrice?.toFixed(2)} ج</div>
                        <div className="text-xs text-slate-400">{pos.currentValue?.toLocaleString()} ج</div>
                      </td>

                      <td className="py-3.5 px-4 font-mono">
                        <div className={`font-bold ${isProfit ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {isProfit ? '+' : ''}{pos.netPnLEGP} ج
                        </div>
                        <div className={`text-xs ${isProfit ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {isProfit ? '+' : ''}{pos.netPnLPercent}%
                        </div>
                      </td>

                      <td className="py-3.5 px-4 font-mono text-xs">
                        <div className="text-rose-400">وقف: <b>{pos.trailingStop || pos.stopLoss} ج</b></div>
                        <div className="text-emerald-400">هدف: <b>{pos.target1} ج</b></div>
                      </td>

                      <td className="py-3.5 px-4 text-center">
                        <DecisionBadge decision="HOLD" size="sm" />
                      </td>

                      <td className="py-3.5 px-4 text-center">
                        <button
                          onClick={() => handleSell(pos.symbol)}
                          disabled={sellingSymbol === pos.symbol}
                          className="px-3 py-1.5 rounded-lg bg-rose-600/90 hover:bg-rose-500 text-white text-xs font-bold transition-colors disabled:opacity-50"
                        >
                          {sellingSymbol === pos.symbol ? 'جاري البيع...' : 'تخارج (SELL)'}
                        </button>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Closed Trades / Multi-Cycle History */}
      <div className="glass-panel rounded-2xl border border-slate-800 overflow-hidden shadow-xl">
        <div className="p-4 border-b border-slate-800 bg-slate-900/80 flex justify-between items-center">
          <div>
            <h3 className="font-bold text-white text-base">سجل صفقات العام المنتهية وإعادة الدخول (Multi-Cycle History)</h3>
            <p className="text-xs text-slate-400">يوثق مرونة النظام في الخروج وإعادة الدخول في نفس السهم عدة مرات سنويًا</p>
          </div>
          <span className="text-xs font-mono text-slate-400">
            إجمالي الصفقات المغلقة: {portfolio.closedTradesCount}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right text-sm">
            <thead className="bg-slate-900/60 text-slate-400 text-xs border-b border-slate-800">
              <tr>
                <th className="py-3 px-4">السهم</th>
                <th className="py-3 px-4">الدورة</th>
                <th className="py-3 px-4">تاريخ الشراء والبيع</th>
                <th className="py-3 px-4">سعر الشراء / البيع</th>
                <th className="py-3 px-4">العمولات المخصومة</th>
                <th className="py-3 px-4">صافي العائد المحقق</th>
                <th className="py-3 px-4">سبب التخارج</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-slate-200">
              {portfolio.closedTrades?.length === 0 ? (
                <tr>
                  <td colSpan="7" className="py-8 text-center text-slate-500">
                    لم تُسجل صفقات مغلقة بعد في هذه الجلسة.
                  </td>
                </tr>
              ) : (
                portfolio.closedTrades?.map((t, idx) => {
                  const isProfit = t.netPnLEGP >= 0
                  return (
                    <tr key={idx} className="hover:bg-slate-800/30 transition-colors">
                      <td className="py-3 px-4 font-bold text-white">
                        {t.nameAr} <span className="text-xs text-slate-400 font-mono">({t.symbol})</span>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs">
                        الدورة #{t.cycleNumber}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-400">
                        {t.buyDate?.split('T')[0]} ⬅ {t.sellDate?.split('T')[0]}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs">
                        {t.entryPrice?.toFixed(2)} ج ⬅ {t.exitPrice?.toFixed(2)} ج
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-amber-400">
                        {t.totalFees} ج
                      </td>
                      <td className="py-3 px-4 font-mono font-bold">
                        <span className={isProfit ? 'text-emerald-400' : 'text-rose-400'}>
                          {isProfit ? '+' : ''}{t.netPnLEGP} ج ({t.netPnLPercent}%)
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-300">
                        {t.reasonAr}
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
