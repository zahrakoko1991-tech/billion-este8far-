import React, { useState, useEffect } from 'react'
import { Navbar } from './components/Navbar'
import { RadarScannerScreen } from './screens/RadarScannerScreen'
import { PortfolioScreen } from './screens/PortfolioScreen'
import { StockDeepDiveScreen } from './screens/StockDeepDiveScreen'
import { GapsScreen } from './screens/GapsScreen'
import { BacktestScreen } from './screens/BacktestScreen'
import { TelegramHealthScreen } from './screens/TelegramHealthScreen'

export default function App() {
  const [activeTab, setActiveTab] = useState('SCANNER')
  const [selectedStockSymbol, setSelectedStockSymbol] = useState('COMI')
  const [marketStatus, setMarketStatus] = useState(null)
  const [portfolioNav, setPortfolioNav] = useState(140000)

  // Fetch status and portfolio NAV on mount
  useEffect(() => {
    const fetchStatusAndNav = async () => {
      try {
        const [resStatus, resPortfolio] = await Promise.all([
          fetch('/api/status'),
          fetch('/api/portfolio')
        ])
        const jsonStatus = await resStatus.json()
        const jsonPortfolio = await resPortfolio.json()

        if (jsonStatus.success) {
          setMarketStatus(jsonStatus.data.marketStatus)
        }
        if (jsonPortfolio.success) {
          setPortfolioNav(jsonPortfolio.data.nav)
        }
      } catch (err) {
        console.error('Initial fetch failed:', err)
      }
    }

    fetchStatusAndNav()
    const timer = setInterval(fetchStatusAndNav, 20000)
    return () => clearInterval(timer)
  }, [])

  const handleSelectStock = (symbol) => {
    setSelectedStockSymbol(symbol)
    setActiveTab('CHART')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const handleExecuteBuy = async (symbol) => {
    try {
      const res = await fetch('/api/portfolio/buy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol })
      })
      const json = await res.json()
      if (json.success) {
        alert(json.messageAr)
        setActiveTab('PORTFOLIO')
        // update nav
        const pRes = await fetch('/api/portfolio')
        const pJson = await pRes.json()
        if (pJson.success) setPortfolioNav(pJson.data.nav)
      } else {
        alert(json.error)
      }
    } catch (err) {
      console.error(err)
    }
  }

  return (
    <div className="min-h-screen bg-[#070b12] text-slate-100 flex flex-col font-sans selection:bg-emerald-500/30">
      {/* Top Navigation */}
      <Navbar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        marketStatus={marketStatus}
        portfolioNav={portfolioNav}
      />

      {/* Main Content Area */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {activeTab === 'SCANNER' && (
          <RadarScannerScreen
            onSelectStock={handleSelectStock}
            onExecuteBuy={handleExecuteBuy}
          />
        )}

        {activeTab === 'PORTFOLIO' && (
          <PortfolioScreen
            onSelectStock={handleSelectStock}
          />
        )}

        {activeTab === 'CHART' && (
          <StockDeepDiveScreen
            symbol={selectedStockSymbol}
            onBack={() => setActiveTab('SCANNER')}
            onExecuteBuy={handleExecuteBuy}
          />
        )}

        {activeTab === 'GAPS' && (
          <GapsScreen
            onSelectStock={handleSelectStock}
          />
        )}

        {activeTab === 'BACKTEST' && (
          <BacktestScreen />
        )}

        {activeTab === 'TELEGRAM' && (
          <TelegramHealthScreen />
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-slate-800/80 bg-[#06090f] py-6 text-center text-xs text-slate-500">
        <div className="max-w-7xl mx-auto px-4 space-y-1.5">
          <p className="font-bold text-slate-400">
            EGX RADAR © 2026 — نظام التداول الكمي الذكي وإدارة محفظة المضاربة بالبورصة المصرية
          </p>
          <p className="text-[11px] text-slate-500">
            القرارات الصادرة كمية استرشادية مبنية على تدفق السيولة (VPA) وحسابات المخاطر والعمولات الرسمية. عدم وجود فرصة مؤكدة يعني انتظار (WAIT).
          </p>
        </div>
      </footer>
    </div>
  )
}
