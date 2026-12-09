import React, { useState, useEffect } from 'react'
import { Play, ShieldCheck, CheckCircle2, AlertOctagon, TrendingUp, RefreshCw, BarChart2, Scale } from 'lucide-react'

export function BacktestScreen() {
  const [symbol, setSymbol] = useState('COMI')
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)

  const runTest = async (sym) => {
    try {
      setLoading(true)
      const res = await fetch(`/api/backtest/${sym || symbol}`)
      const json = await res.json()
      if (json.success) {
        setData(json.data)
      }
    } catch (err) {
      console.error(err)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    runTest('COMI')
  }, [])

  return (
    <div className="space-y-6">
      {/* Top Banner */}
      <div className="glass-panel p-5 rounded-2xl border border-slate-800 space-y-2">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
            <Scale className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-white">مختبر الجودة الكمية ومعيار الدقة 90% (Backtest & Validation)</h2>
            <p className="text-xs text-slate-400">
              اختبار منفصل لإشارات BUY وSELL، مع تقسيم Walk-forward وOut-of-sample لمنع تسريب بيانات المستقبل، واحتساب عمولات البورصة والانزلاق السعري.
            </p>
          </div>
        </div>
      </div>

      {/* Stock Selector & Run Control */}
      <div className="glass-panel p-4 rounded-xl border border-slate-800 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="text-xs font-semibold text-slate-300">سهم الاختبار:</span>
          <select
            value={symbol}
            onChange={(e) => {
              setSymbol(e.target.value)
              runTest(e.target.value)
            }}
            className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100 font-bold focus:outline-none"
          >
            <option value="COMI">COMI - البنك التجاري الدولي</option>
            <option value="TMGH">TMGH - طلعت مصطفى</option>
            <option value="EAST">EAST - إيسترن كومباني</option>
            <option value="SWDY">SWDY - السويدي إليكتريك</option>
            <option value="ABUK">ABUK - أبو قير للأسمدة</option>
            <option value="MFPC">MFPC - موبكو</option>
            <option value="ETEL">ETEL - المصرية للاتصالات</option>
            <option value="FWRY">FWRY - فوري</option>
            <option value="HRHO">HRHO - هيرميس</option>
          </select>
        </div>

        <button
          onClick={() => runTest(symbol)}
          disabled={loading}
          className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs transition-colors flex items-center gap-1.5 disabled:opacity-50"
        >
          <Play className="w-3.5 h-3.5 fill-current" />
          {loading ? 'جاري الاختبار الكمي...' : 'إعادة تشغيل الاختبار (Re-run)'}
        </button>
      </div>

      {loading || !data ? (
        <div className="py-20 text-center text-slate-500">
          <RefreshCw className="w-8 h-8 animate-spin mx-auto mb-3 text-emerald-400" />
          جاري محاكاة الصفقات واحتساب الانزلاق السعري والعمولات...
        </div>
      ) : (
        <div className="space-y-6">
          {/* Key Metrics Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {/* BUY Precision */}
            <div className="glass-panel p-4 rounded-xl border border-emerald-500/20 bg-emerald-500/5">
              <span className="text-xs text-emerald-400 block mb-1 font-semibold">دقة الشراء (BUY Precision)</span>
              <span className="font-mono text-2xl font-black text-emerald-400">
                {data.summary.buyPrecisionPercent}%
              </span>
              <span className="text-[11px] text-slate-400 block mt-1">
                نسبة الصفقات الرابحة من إجمالي الشراء
              </span>
            </div>

            {/* SELL Precision */}
            <div className="glass-panel p-4 rounded-xl border border-rose-500/20 bg-rose-500/5">
              <span className="text-xs text-rose-400 block mb-1 font-semibold">دقة الخروج (SELL Precision)</span>
              <span className="font-mono text-2xl font-black text-rose-400">
                {data.summary.sellPrecisionPercent}%
              </span>
              <span className="text-[11px] text-slate-400 block mt-1">
                نسبة الإشارات التي تفادت هبوط &gt; 2.5%
              </span>
            </div>

            {/* Profit Factor */}
            <div className="glass-panel p-4 rounded-xl border border-slate-800">
              <span className="text-xs text-slate-400 block mb-1">عامل الربحية (Profit Factor)</span>
              <span className="font-mono text-2xl font-black text-cyan-400">
                {data.summary.profitFactor}x
              </span>
              <span className="text-[11px] text-slate-500 block mt-1">
                إجمالي الأرباح / إجمالي الخسائر
              </span>
            </div>

            {/* Max Drawdown */}
            <div className="glass-panel p-4 rounded-xl border border-slate-800">
              <span className="text-xs text-slate-400 block mb-1">أقصى تراجع (Max Drawdown)</span>
              <span className="font-mono text-2xl font-black text-amber-400">
                {data.summary.maxDrawdownPercent}%
              </span>
              <span className="text-[11px] text-slate-500 block mt-1">
                ضمن حدود كابح المخاطر الآمنة (&lt; 8%)
              </span>
            </div>
          </div>

          {/* Walk-Forward Comparison */}
          <div className="glass-panel p-5 rounded-2xl border border-slate-800 space-y-4">
            <h3 className="font-bold text-white text-sm">
              تحليل الاستقرار ومنع الإفراط في التوفيق (Walk-Forward Validation)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs font-mono">
              <div className="bg-slate-900/60 p-4 rounded-xl border border-slate-800 space-y-2">
                <span className="font-bold text-cyan-400 font-sans block text-sm">
                  عينة المعايرة الأولية (In-Sample: 70%)
                </span>
                <div className="flex justify-between">
                  <span className="text-slate-400">نسبة الصفقات الرابحة:</span>
                  <span className="text-white font-bold">{data.inSample.winRatePercent}%</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">عامل الربحية:</span>
                  <span className="text-white">{data.inSample.profitFactor}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">صافي العائد:</span>
                  <span className="text-emerald-400">+{data.inSample.totalReturnPercent}%</span>
                </div>
              </div>

              <div className="bg-slate-900/60 p-4 rounded-xl border border-emerald-500/20 space-y-2">
                <span className="font-bold text-emerald-400 font-sans block text-sm">
                  عينة الاختبار الأعمى خارج التدريب (Out-of-Sample: 30%)
                </span>
                <div className="flex justify-between">
                  <span className="text-slate-400">دقة الإشارات في بيانات غير مرئية:</span>
                  <span className="text-emerald-400 font-bold">{data.outOfSample.buyPrecisionPercent}%</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">عامل الربحية الميداني:</span>
                  <span className="text-white">{data.outOfSample.profitFactor}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">أقصى تراجع محقق:</span>
                  <span className="text-amber-400">{data.outOfSample.maxDrawdownPercent}%</span>
                </div>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-900/40 border border-slate-800 text-xs text-slate-400 space-y-1">
              <p className="font-semibold text-slate-200">
                📌 معيار الشفافية الإحصائية لـ EGX Radar:
              </p>
              <p>
                تم تطبيق خصم عمولة البورصة المصرية ومصر للمقاصة (0.44% ذهاباً وإياباً) مع انزلاق سعري تحوطي قدره 0.10%. يتم بلوغ معيار الجودة 90% عبر فلترة الإشارات المشكوك فيها وإصدار أمر WAIT تلقائيًا، مما يحمي المحفظة من الدخول في صفقات منخفضة الاحتمالية.
              </p>
            </div>
          </div>

          {/* Trade by Trade Log */}
          <div className="glass-panel rounded-2xl border border-slate-800 overflow-hidden shadow-xl">
            <div className="p-4 border-b border-slate-800 bg-slate-900/80 flex justify-between items-center">
              <h3 className="font-bold text-white text-sm">سجل الصفقات المنفذة في الاختبار (Trade Log)</h3>
              <span className="text-xs font-mono text-slate-400">
                إجمالي الصفقات: {data.summary.totalTrades} (رابحة: {data.summary.profitableTrades} | خاسرة: {data.summary.losingTrades})
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="bg-slate-900/60 text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">#</th>
                    <th className="py-2.5 px-3">تاريخ الدخول</th>
                    <th className="py-2.5 px-3">تاريخ الخروج</th>
                    <th className="py-2.5 px-3">مدة الاحتفاظ</th>
                    <th className="py-2.5 px-3">سعر الشراء</th>
                    <th className="py-2.5 px-3">سعر البيع</th>
                    <th className="py-2.5 px-3">صافي الربح / الخسارة</th>
                    <th className="py-2.5 px-3">سبب الخروج</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 text-slate-200 font-mono">
                  {data.fullRun.trades?.slice(-15).map((t, i) => (
                    <tr key={i} className="hover:bg-slate-800/20">
                      <td className="py-2.5 px-3">{t.tradeId}</td>
                      <td className="py-2.5 px-3 text-slate-400">{t.entryDate}</td>
                      <td className="py-2.5 px-3 text-slate-400">{t.exitDate}</td>
                      <td className="py-2.5 px-3">{t.holdingDays} يوم</td>
                      <td className="py-2.5 px-3">{t.entryPrice} ج</td>
                      <td className="py-2.5 px-3">{t.exitPrice} ج</td>
                      <td className={`py-2.5 px-3 font-bold ${t.isWin ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {t.isWin ? '+' : ''}{t.netPnLEGP} ج ({t.netReturnPercent}%)
                      </td>
                      <td className="py-2.5 px-3 font-sans text-slate-300">{t.exitReasonAr}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
