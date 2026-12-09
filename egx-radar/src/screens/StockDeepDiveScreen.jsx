import React, { useState, useEffect } from 'react'
import { RefreshCw, Send, ShieldAlert, CheckCircle2, AlertTriangle, ArrowLeft, Layers, Calendar, DollarSign, BarChart2 } from 'lucide-react'
import { StockChart } from '../components/StockChart'
import { SmartMoneyCard } from '../components/SmartMoneyCard'
import { DecisionBadge } from '../components/DecisionBadge'

export function StockDeepDiveScreen({ symbol, onBack, onExecuteBuy }) {
  const [stockData, setStockData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [timeframe, setTimeframe] = useState('DAILY') // 'DAILY' | 'WEEKLY'
  const [telegramStatus, setTelegramStatus] = useState(null)
  const [sendingTelegram, setSendingTelegram] = useState(false)

  const fetchStock = async (sym) => {
    try {
      setLoading(true)
      const res = await fetch(`/api/stock/${sym || symbol || 'COMI'}`)
      const json = await res.json()
      if (json.success) {
        setStockData(json.data)
      }
    } catch (err) {
      console.error(err)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchStock(symbol)
  }, [symbol])

  const handleSendTelegram = async () => {
    try {
      setSendingTelegram(true)
      const res = await fetch('/api/telegram/test-alert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol: stockData.symbol })
      })
      const json = await res.json()
      if (json.success) {
        setTelegramStatus('تم إرسال بطاقة التنبيه بنجاح!')
        setTimeout(() => setTelegramStatus(null), 4000)
      }
    } catch (err) {
      console.error(err)
    } finally {
      setSendingTelegram(false)
    }
  }

  if (loading || !stockData) {
    return (
      <div className="py-24 text-center text-slate-500">
        <RefreshCw className="w-8 h-8 animate-spin mx-auto mb-3 text-emerald-400" />
        جاري تحليل بيانات وشارت سهم {symbol}...
      </div>
    )
  }

  const { decision, smartMoney, gaps, heldPosition } = stockData
  const activeBars = timeframe === 'WEEKLY' ? stockData.weeklyBars : stockData.bars

  return (
    <div className="space-y-6">
      {/* Top Bar / Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 glass-panel p-4 rounded-2xl border border-slate-800">
        <div className="flex items-center gap-3">
          <button
            onClick={onBack}
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors"
            title="الرجوع للرادار"
          >
            <ArrowLeft className="w-5 h-5 rotate-180" />
          </button>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-black text-white">{stockData.nameAr}</h1>
              <span className="text-sm font-mono text-emerald-400 font-bold bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
                {stockData.symbol}
              </span>
              {heldPosition && (
                <span className="text-xs bg-amber-500/15 text-amber-400 font-bold px-2 py-0.5 rounded border border-amber-500/30">
                  مملوك بالمحفظة (الدورة #{heldPosition.cycleNumber})
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400">{stockData.sectorAr} • البورصة المصرية EGX</p>
          </div>
        </div>

        {/* Quick Stats & Telegram Button */}
        <div className="flex items-center gap-4">
          <div className="text-left font-mono">
            <div className="text-xl font-black text-white">{stockData.lastPrice?.toFixed(2)} ج.م</div>
            <div className={`text-xs font-semibold ${stockData.changePercent >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
              {stockData.changePercent >= 0 ? '▲ +' : '▼ '}{stockData.changePercent}%
            </div>
          </div>

          <button
            onClick={handleSendTelegram}
            disabled={sendingTelegram}
            className="px-3.5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold transition-colors flex items-center gap-1.5 shadow-lg shadow-cyan-600/20 disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" />
            {sendingTelegram ? 'جاري الإرسال...' : 'إرسال لـ Telegram'}
          </button>
        </div>
      </div>

      {telegramStatus && (
        <div className="p-3 rounded-xl bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-cyan-400" />
          <span>{telegramStatus}</span>
        </div>
      )}

      {/* Main Grid: Chart on Left (or top), Decision & Smart Money on Right */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column: Interactive Candlestick Chart */}
        <div className="lg:col-span-2 space-y-4">
          <div className="glass-panel p-4 rounded-2xl border border-slate-800 space-y-3">
            {/* Chart Switcher */}
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                <BarChart2 className="w-4 h-4 text-cyan-400" />
                الرسم البياني وتدفق السيولة (Interactive Candlestick)
              </span>

              <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-lg border border-slate-800 text-xs">
                <button
                  onClick={() => setTimeframe('DAILY')}
                  className={`px-3 py-1 rounded-md font-semibold transition-colors ${
                    timeframe === 'DAILY' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  يومي (Daily)
                </button>
                <button
                  onClick={() => setTimeframe('WEEKLY')}
                  className={`px-3 py-1 rounded-md font-semibold transition-colors ${
                    timeframe === 'WEEKLY' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  أسبوعي (Weekly)
                </button>
              </div>
            </div>

            {/* SVG Chart */}
            <StockChart
              bars={activeBars}
              vwapLine={true}
              emaLine={true}
              supports={[decision.nearestSupport]}
              resistances={[decision.nearestResistance, decision.target2].filter(Boolean)}
              gaps={gaps}
            />

            {/* Technical Levels Bar */}
            <div className="grid grid-cols-3 gap-3 pt-1 text-xs">
              <div className="bg-slate-900/60 p-2.5 rounded-xl border border-slate-800 text-center font-mono">
                <span className="text-slate-400 block text-[11px]">أقرب دعم رئيسي</span>
                <span className="font-bold text-emerald-400 text-sm">{decision.nearestSupport} ج</span>
              </div>
              <div className="bg-slate-900/60 p-2.5 rounded-xl border border-slate-800 text-center font-mono">
                <span className="text-slate-400 block text-[11px]">أقرب مقاومة</span>
                <span className="font-bold text-rose-400 text-sm">{decision.nearestResistance} ج</span>
              </div>
              <div className="bg-slate-900/60 p-2.5 rounded-xl border border-slate-800 text-center font-mono">
                <span className="text-slate-400 block text-[11px]">قيمة تداول اليوم</span>
                <span className="font-bold text-slate-200 text-sm">{(stockData.todayTurnoverEGP / 1000000).toFixed(1)} م.ج</span>
              </div>
            </div>
          </div>

          {/* Smart Money Breakdown */}
          <SmartMoneyCard smartMoney={smartMoney} />
        </div>

        {/* Right Column: Decision Card & Position Health */}
        <div className="space-y-4">
          {/* Strict Decision Card */}
          <div className="glass-panel p-5 rounded-2xl border border-slate-800 space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-400">القرار الصادر</span>
              <DecisionBadge decision={decision.decision} size="lg" confidence={decision.confidencePercent} />
            </div>

            {/* Execution Plan */}
            {decision.decision === 'BUY' && (
              <div className="bg-emerald-500/10 border border-emerald-500/20 p-4 rounded-xl space-y-2 text-xs">
                <h4 className="font-bold text-emerald-400 text-sm">خطة التداول المعتمدة (Risk-Managed Plan)</h4>
                <div className="grid grid-cols-2 gap-2 font-mono">
                  <div>نطاق الدخول: <b>{decision.entryPrice} ج</b></div>
                  <div>نسبة العائد: <b>{decision.riskRewardRatio}:1</b></div>
                  <div className="text-emerald-400">الهدف الأول: <b>{decision.target1} ج</b></div>
                  <div className="text-emerald-400">الهدف الثاني: <b>{decision.target2} ج</b></div>
                  <div className="text-rose-400 col-span-2">وقف الخسارة (Stop Loss): <b>{decision.stopLoss} ج</b></div>
                  <div className="text-slate-400 col-span-2">إلغاء السيناريو: كسر {decision.invalidationLevel} ج بإغلاق</div>
                </div>

                {!heldPosition && (
                  <button
                    onClick={() => onExecuteBuy(stockData.symbol)}
                    className="w-full mt-2 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs transition-colors shadow-lg"
                  >
                    تنفيذ شراء بالمحفظة (140k EGP)
                  </button>
                )}
              </div>
            )}

            {decision.decision === 'SELL' && (
              <div className="bg-rose-500/10 border border-rose-500/20 p-4 rounded-xl space-y-2 text-xs">
                <h4 className="font-bold text-rose-400 text-sm">أمر التخارج الفوري لحماية رأس المال</h4>
                <p className="text-slate-300">
                  تجمعت أدلة قاطعة على خروج السيولة وتصريف منظم أو كسر مستويات الأمان. لا ينصح بالبقاء في المركز.
                </p>
                <div className="font-mono text-rose-300">
                  سعر الخروج المقترح: <b>{decision.exitPrice || stockData.lastPrice} ج</b>
                </div>
              </div>
            )}

            {decision.decision === 'HOLD' && (
              <div className="bg-amber-500/10 border border-amber-500/20 p-4 rounded-xl space-y-2 text-xs">
                <h4 className="font-bold text-amber-400 text-sm">استمرار الاحتفاظ بالمركز (HOLD)</h4>
                <p className="text-slate-300">
                  الموجة الصاعدة مستمرة أعلى مستويات الدعم والـ VWAP، ولا توجد علامات تصريف تدعو للتخارج قبل الأوان.
                </p>
                <div className="font-mono text-amber-300">
                  الهدف القادم: <b>{decision.target1} ج</b> | وقف متحرك: <b>{decision.stopLoss} ج</b>
                </div>
              </div>
            )}

            {decision.decision === 'WAIT' && (
              <div className="bg-slate-800/40 border border-slate-700/50 p-4 rounded-xl space-y-2 text-xs">
                <h4 className="font-bold text-slate-300 text-sm">الموقف: انتظار وحماية السيولة (WAIT)</h4>
                <p className="text-slate-400">
                  عدم توفر شروط المخاطرة المحسوبة (نسبة عائد تفوق 2:1، تجميع مؤكد، غياب الهبوط الحاد). عدم وجود فرصة مؤكدة يعني انتظار.
                </p>
              </div>
            )}

            {/* Reasons List */}
            <div className="space-y-1.5 pt-2 border-t border-slate-800">
              <span className="text-xs font-bold text-slate-300 block">الأسباب الفنية الكمية:</span>
              <ul className="space-y-1 text-xs text-slate-400 list-disc list-inside">
                {decision.reasonsAr?.map((r, i) => (
                  <li key={i} className="leading-relaxed">{r}</li>
                ))}
              </ul>
            </div>
          </div>

          {/* Price Gaps Mini Table for this Stock */}
          <div className="glass-panel p-4 rounded-2xl border border-slate-800 space-y-3">
            <h4 className="font-bold text-white text-xs flex items-center justify-between">
              <span>الفجوات السعرية لهذا السهم (Gaps)</span>
              <span className="text-[11px] font-mono text-slate-400">مرصود: {gaps.length}</span>
            </h4>

            {gaps.length === 0 ? (
              <p className="text-xs text-slate-500">لا توجد فجوات سعرية بارزة في النطاق القريب.</p>
            ) : (
              <div className="space-y-2 text-xs">
                {gaps.slice(0, 3).map((g) => (
                  <div key={g.id} className="p-2.5 rounded-xl bg-slate-900/60 border border-slate-800/80 space-y-1">
                    <div className="flex justify-between items-center">
                      <span className={`font-bold ${g.direction === 'BULLISH' ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {g.direction === 'BULLISH' ? '🟢 فجوة صاعدة (دعم)' : '🔴 فجوة هابطة (مقاومة)'}
                      </span>
                      <span className="font-mono text-[11px] text-slate-400">
                        {g.lowerBound} - {g.upperBound} ج
                      </span>
                    </div>
                    <div className="flex justify-between text-[11px] text-slate-400">
                      <span>الحالة: <b className="text-slate-200">{g.statusAr}</b></span>
                      <span>احتمال الإغلاق: <b className="text-cyan-400 font-mono">{g.fillProb}%</b></span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
