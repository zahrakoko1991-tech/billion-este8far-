import React from 'react'
import { Target, Wallet, BarChart3, Layers, Scale, Bot, Activity, Radio } from 'lucide-react'

export function Navbar({ activeTab, setActiveTab, marketStatus, portfolioNav }) {
  const tabs = [
    { id: 'SCANNER', label: 'رادار القرارات', icon: Target },
    { id: 'PORTFOLIO', label: 'محفظة 140,000 ج', icon: Wallet },
    { id: 'CHART', label: 'التحليل والشارت', icon: BarChart3 },
    { id: 'GAPS', label: 'الفجوات السعرية', icon: Layers },
    { id: 'BACKTEST', label: 'مختبر الجودة 90%', icon: Scale },
    { id: 'TELEGRAM', label: 'تيليجرام والأمان', icon: Bot },
  ]

  return (
    <header className="sticky top-0 z-40 bg-[#070b12]/90 backdrop-blur-md border-b border-slate-800">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          {/* Logo & Radar Brand */}
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-500 to-cyan-600 flex items-center justify-center text-white shadow-lg shadow-emerald-500/20">
              <Radio className="w-5 h-5 animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-black text-lg text-white tracking-wide">EGX RADAR</span>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                  v2.0
                </span>
              </div>
              <p className="text-[11px] text-slate-400">رادار البورصة المصرية ومحفظة 140k</p>
            </div>
          </div>

          {/* Navigation Tabs */}
          <nav className="hidden md:flex items-center gap-1">
            {tabs.map((tab) => {
              const Icon = tab.icon
              const isActive = activeTab === tab.id
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all ${
                    isActive
                      ? 'bg-slate-800 text-emerald-400 border border-slate-700 shadow-md'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900/60'
                  }`}
                >
                  <Icon className={`w-4 h-4 ${isActive ? 'text-emerald-400' : 'text-slate-500'}`} />
                  <span>{tab.label}</span>
                </button>
              )
            })}
          </nav>

          {/* Quick Portfolio & Status Pill */}
          <div className="flex items-center gap-3">
            {portfolioNav && (
              <div className="hidden sm:block text-left font-mono text-xs bg-slate-900/90 px-3 py-1.5 rounded-xl border border-slate-800">
                <span className="text-slate-400 block text-[10px] font-sans">صافي المحفظة</span>
                <span className="font-bold text-white">{portfolioNav.toLocaleString()} ج</span>
              </div>
            )}

            <div className="flex items-center gap-1.5 bg-slate-900/90 px-3 py-1.5 rounded-xl border border-slate-800 text-xs">
              <span className={`w-2 h-2 rounded-full ${marketStatus?.isOpen ? 'bg-emerald-400 animate-ping' : 'bg-amber-400'}`} />
              <span className="text-slate-300 font-semibold text-[11px]">
                {marketStatus?.isOpen ? 'الجلسة نشطة' : 'الجلسة مغلقة'}
              </span>
            </div>
          </div>
        </div>

        {/* Mobile Navigation Scroll */}
        <div className="md:hidden flex items-center gap-1 overflow-x-auto py-2 border-t border-slate-800/60 no-scrollbar">
          {tabs.map((tab) => {
            const Icon = tab.icon
            const isActive = activeTab === tab.id
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-all ${
                  isActive
                    ? 'bg-slate-800 text-emerald-400 border border-slate-700'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            )
          })}
        </div>
      </div>
    </header>
  )
}
