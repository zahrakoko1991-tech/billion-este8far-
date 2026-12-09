import React from 'react'
import { Activity, ShieldAlert, Waves, Layers, TrendingUp } from 'lucide-react'

export function SmartMoneyCard({ smartMoney }) {
  if (!smartMoney) return null

  const isAccumulation = smartMoney.accumulationScore > smartMoney.distributionScore
  const accumPct = smartMoney.accumulationScore
  const distribPct = smartMoney.distributionScore

  return (
    <div className="glass-panel p-5 rounded-2xl border border-slate-800 space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
            <Waves className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-bold text-white text-base">رصد السيولة والحيتان (Smart Money Flow)</h3>
            <p className="text-xs text-slate-400">تحليل الحجم والسعر وفق منهجية وايكوف (VPA)</p>
          </div>
        </div>

        <span className={`px-3 py-1 rounded-full text-xs font-bold border ${
          isAccumulation
            ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
            : 'bg-rose-500/15 text-rose-400 border-rose-500/30'
        }`}>
          {smartMoney.phaseNameAr}
        </span>
      </div>

      {/* Wyckoff Accumulation vs Distribution Bar */}
      <div className="space-y-1.5">
        <div className="flex justify-between text-xs font-semibold">
          <span className="text-emerald-400 flex items-center gap-1">
            🟢 قوة التجميع: {accumPct}%
          </span>
          <span className="text-rose-400 flex items-center gap-1">
            🔴 ضغط التصريف: {distribPct}%
          </span>
        </div>
        <div className="w-full h-3 bg-slate-800 rounded-full overflow-hidden flex">
          <div
            className="h-full bg-gradient-to-r from-emerald-600 to-emerald-400 transition-all duration-500"
            style={{ width: `${accumPct}%` }}
          />
          <div
            className="h-full bg-gradient-to-r from-rose-500 to-rose-700 transition-all duration-500"
            style={{ width: `${distribPct}%` }}
          />
        </div>
      </div>

      {/* Metrics Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
        <div className="bg-slate-900/60 p-3 rounded-xl border border-slate-800/80">
          <span className="text-[11px] text-slate-400 block mb-1">السيولة النسبية (RVOL)</span>
          <span className="font-mono text-base font-bold text-slate-100 flex items-center gap-1">
            {smartMoney.rvol}x
            {smartMoney.rvol >= 1.3 && <span className="text-[10px] text-emerald-400 font-sans">مرتفع</span>}
          </span>
        </div>

        <div className="bg-slate-900/60 p-3 rounded-xl border border-slate-800/80">
          <span className="text-[11px] text-slate-400 block mb-1">نسبة تدفق الشراء / البيع</span>
          <span className={`font-mono text-base font-bold ${
            smartMoney.flowRatio >= 1.2 ? 'text-emerald-400' : (smartMoney.flowRatio <= 0.8 ? 'text-rose-400' : 'text-slate-200')
          }`}>
            {smartMoney.flowRatio}:1
          </span>
        </div>

        <div className="bg-slate-900/60 p-3 rounded-xl border border-slate-800/80">
          <span className="text-[11px] text-slate-400 block mb-1">صافي تدفق السيولة</span>
          <span className={`font-mono text-base font-bold ${
            smartMoney.netFlowEGP >= 0 ? 'text-emerald-400' : 'text-rose-400'
          }`}>
            {smartMoney.netFlowEGP >= 0 ? '+' : ''}{(smartMoney.netFlowEGP / 1000000).toFixed(2)} م.ج
          </span>
        </div>

        <div className="bg-slate-900/60 p-3 rounded-xl border border-slate-800/80">
          <span className="text-[11px] text-slate-400 block mb-1">الصفقات الكتلية (Blocks)</span>
          <span className="font-mono text-base font-bold text-amber-400">
            {smartMoney.blockTradeCount} صفقات
          </span>
        </div>
      </div>

      {/* Pattern explanation in Arabic */}
      <div className="bg-slate-900/40 p-3.5 rounded-xl border border-slate-800/90 text-xs space-y-1.5">
        <div className="flex items-start gap-2">
          <Activity className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
          <span className="text-slate-200"><b>النمط المكتشف:</b> {smartMoney.vsaPatternAr}</span>
        </div>
        <div className="flex items-start gap-2">
          <TrendingUp className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <span className="text-slate-300"><b>خلاصة السيولة:</b> {smartMoney.flowSummaryAr}</span>
        </div>
      </div>

      <div className="text-[10px] text-slate-500 italic">
        * ملحوظة الشفافية: التصنيف مبني على تتبع الصفقات المنفذة وحجم التداول (VPA) ولا يدعي النظام هوية اسمية للجهات.
      </div>
    </div>
  )
}
