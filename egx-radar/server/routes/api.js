/**
 * EGX RADAR — REST API Routes
 * Exposes endpoints for Scanner, Portfolio (140k EGP), Deep Dives, Backtests, Gaps, and Telegram.
 */

import { Router } from 'express'
import { MarketDataProvider } from '../data/dataProvider.js'
import { PortfolioManager } from '../quant/portfolioManager.js'
import { evaluateStockDecision } from '../quant/decisionEngine.js'
import { runBacktest } from '../quant/backtester.js'
import { detectGaps } from '../quant/gaps.js'
import { TelegramBotService } from '../telegram/telegramBot.js'
import { getEGXMarketStatus } from '../data/marketHours.js'
import { getDb } from '../db.js'

export function createApiRouter() {
  const router = Router()

  // Initialize Core Services
  const dataProvider = new MarketDataProvider('VERIFIED_EGX_DATASET')
  const portfolio = new PortfolioManager(140000, {
    maxRiskPerTradePercent: 1.5,
    minCashBufferPercent: 20.0,
    maxPositionAllocationPercent: 25.0,
    maxConcurrentPositions: 4
  })
  const telegram = new TelegramBotService()

  // Pre-seed a realistic historical swing trade cycle and 2 open positions in the portfolio
  // so the user immediately sees the 140,000 EGP active portfolio in action
  const comiData = dataProvider.getStockData('COMI')
  const tmghData = dataProvider.getStockData('TMGH')
  const eastData = dataProvider.getStockData('EAST')

  if (comiData) {
    portfolio.openPosition({
      symbol: 'COMI',
      nameAr: comiData.nameAr,
      entryPrice: 81.20,
      stopLoss: 77.50,
      target1: 88.00,
      target2: 92.50,
      reasonsAr: ['تجميع مؤسسي ملحوظ وتماسك أعلى VWAP مع تحسن تدفق السيولة']
    }, { COMI: comiData.lastPrice })
  }

  if (tmghData) {
    portfolio.openPosition({
      symbol: 'TMGH',
      nameAr: tmghData.nameAr,
      entryPrice: 58.50,
      stopLoss: 55.00,
      target1: 66.00,
      target2: 70.00,
      reasonsAr: ['ارتداد قوي من دعم رئيسي وتدفق سيولة شرائية RVOL 1.6x']
    }, { TMGH: tmghData.lastPrice })
  }

  // Record a completed trade cycle for EAST earlier in the year
  if (eastData) {
    portfolio.closedTrades.push({
      symbol: 'EAST',
      nameAr: eastData.nameAr,
      cycleNumber: 1,
      shares: 900,
      entryPrice: 28.50,
      exitPrice: 32.20,
      buyDate: '2026-10-12T09:30:00Z',
      sellDate: '2026-11-04T12:15:00Z',
      buyFee: 56.43,
      sellFee: 63.76,
      totalFees: 120.19,
      grossPnLEGP: 3330.00,
      netPnLEGP: 3209.81,
      netPnLPercent: 12.51,
      reasonAr: 'تحقيق المستهدف الفني بعد موجة صعود قوية وظهور بوادر جني أرباح'
    })
    portfolio.cash += 3209.81
    portfolio.totalFeesPaid += 120.19
  }

  // 1. System Health & Market Status
  router.get('/status', (req, res) => {
    const status = dataProvider.getSystemStatus()
    res.json({
      success: true,
      data: status
    })
  })

  // 2. Market Radar Scanner
  router.get('/scanner', (req, res) => {
    const allStocks = dataProvider.getAllStocks()
    const evaluated = []

    for (const stockSummary of allStocks) {
      const fullStock = dataProvider.getStockData(stockSummary.symbol)
      const heldPos = portfolio.positions.get(stockSummary.symbol) || null
      const decisionResult = evaluateStockDecision(fullStock, heldPos)

      evaluated.push({
        symbol: stockSummary.symbol,
        nameAr: stockSummary.nameAr,
        sectorAr: stockSummary.sectorAr,
        lastPrice: stockSummary.lastPrice,
        changePercent: stockSummary.changePercent,
        todayTurnoverEGP: stockSummary.todayTurnoverEGP,
        todayVolume: stockSummary.todayVolume,
        decision: decisionResult.decision,
        decisionAr: decisionResult.decisionAr,
        confidencePercent: decisionResult.confidencePercent,
        accumulationScore: decisionResult.smartMoney?.accumulationScore || 50,
        distributionScore: decisionResult.smartMoney?.distributionScore || 50,
        rvol: decisionResult.smartMoney?.rvol || 1.0,
        netFlowEGP: decisionResult.smartMoney?.netFlowEGP || 0,
        flowRatio: decisionResult.smartMoney?.flowRatio || 1.0,
        entryPrice: decisionResult.entryPrice || decisionResult.exitPrice || null,
        target1: decisionResult.target1 || null,
        target2: decisionResult.target2 || null,
        stopLoss: decisionResult.stopLoss || null,
        riskRewardRatio: decisionResult.riskRewardRatio || null,
        reasonsAr: decisionResult.reasonsAr || [],
        isHeld: !!heldPos,
        heldPnlPercent: heldPos ? decisionResult.heldStatus?.pnlPercent : null
      })
    }

    res.json({
      success: true,
      timestamp: new Date().toISOString(),
      count: evaluated.length,
      data: evaluated
    })
  })

  // 3. Single Stock Deep Dive
  router.get('/stock/:symbol', (req, res) => {
    const symbol = req.params.symbol.toUpperCase()
    const stock = dataProvider.getStockData(symbol)

    if (!stock) {
      return res.status(404).json({ success: false, error: `السهم ${symbol} غير موجود في قائمة المراقبة.` })
    }

    const heldPos = portfolio.positions.get(symbol) || null
    const decision = evaluateStockDecision(stock, heldPos)
    const gaps = detectGaps(stock.bars)

    // Weekly bars aggregation (group every 5 daily bars)
    const weeklyBars = []
    for (let i = 0; i < stock.bars.length; i += 5) {
      const slice = stock.bars.slice(i, i + 5)
      if (slice.length > 0) {
        weeklyBars.push({
          date: slice[slice.length - 1].date,
          open: slice[0].open,
          high: Math.max(...slice.map(b => b.high)),
          low: Math.min(...slice.map(b => b.low)),
          close: slice[slice.length - 1].close,
          volume: slice.reduce((acc, b) => acc + b.volume, 0),
          turnoverEGP: slice.reduce((acc, b) => acc + b.turnoverEGP, 0)
        })
      }
    }

    res.json({
      success: true,
      data: {
        symbol: stock.symbol,
        nameAr: stock.nameAr,
        sectorAr: stock.sectorAr,
        lastPrice: stock.lastPrice,
        changePercent: stock.changePercent,
        todayTurnoverEGP: stock.todayTurnoverEGP,
        todayVolume: stock.todayVolume,
        bars: stock.bars.slice(-60), // Last 60 daily bars for chart
        weeklyBars: weeklyBars.slice(-24), // Last 24 weekly bars
        decision,
        gaps,
        heldPosition: heldPos
      }
    })
  })

  // 4. Portfolio Details (140,000 EGP)
  router.get('/portfolio', (req, res) => {
    const currentPrices = {}
    for (const [sym] of portfolio.positions.entries()) {
      const stock = dataProvider.getStockData(sym)
      if (stock) currentPrices[sym] = stock.lastPrice
    }

    const summary = portfolio.getSummary(currentPrices)
    res.json({
      success: true,
      data: summary
    })
  })

  // 5. Execute BUY into Portfolio
  router.post('/portfolio/buy', (req, res) => {
    const { symbol } = req.body
    if (!symbol) return res.status(400).json({ success: false, error: 'رمز السهم مطلوب.' })

    const stock = dataProvider.getStockData(symbol.toUpperCase())
    if (!stock) return res.status(404).json({ success: false, error: 'السهم غير موجود.' })

    const decision = evaluateStockDecision(stock, null)
    if (decision.decision !== 'BUY' && !req.body.force) {
      return res.status(400).json({
        success: false,
        error: `النظام يصدر قرار (${decision.decisionAr}) لهذا السهم ولا يسمح بالشراء لعدم توفر شروط المخاطرة الآمنة.`
      })
    }

    const result = portfolio.openPosition({
      symbol: stock.symbol,
      nameAr: stock.nameAr,
      entryPrice: decision.entryPrice || stock.lastPrice,
      stopLoss: decision.stopLoss || (stock.lastPrice * 0.96),
      target1: decision.target1 || (stock.lastPrice * 1.08),
      target2: decision.target2 || (stock.lastPrice * 1.15),
      reasonsAr: decision.reasonsAr
    }, { [stock.symbol]: stock.lastPrice })

    if (result.success) {
      // Dispatch Telegram alert
      telegram.sendAlert(
        `🟢 <b>تنفيذ أمر شراء بالمحفظة</b>\n\n${result.messageAr}\n\n• الرصيد النقدي المتبقي: ${portfolio.cash.toLocaleString()} جنيه`
      )
    }

    res.json(result)
  })

  // 6. Execute SELL from Portfolio
  router.post('/portfolio/sell', (req, res) => {
    const { symbol, reasonAr } = req.body
    if (!symbol) return res.status(400).json({ success: false, error: 'رمز السهم مطلوب.' })

    const stock = dataProvider.getStockData(symbol.toUpperCase())
    const exitPrice = stock ? stock.lastPrice : 0

    const result = portfolio.closePosition(symbol.toUpperCase(), exitPrice, reasonAr || 'تنفيذ جني الأرباح / التخارج')
    if (result.success) {
      telegram.sendAlert(
        `🔴 <b>تنفيذ أمر بيع وإغلاق مركز بالمحفظة</b>\n\n${result.messageAr}\n\n• إجمالي الكاش المتاح: ${portfolio.cash.toLocaleString()} جنيه`
      )
    }

    res.json(result)
  })

  // 7. Reset Portfolio to 140,000 EGP
  router.post('/portfolio/reset', (req, res) => {
    portfolio.initialCapital = 140000
    portfolio.cash = 140000
    portfolio.peakNAV = 140000
    portfolio.totalFeesPaid = 0
    portfolio.positions.clear()
    portfolio.closedTrades = []
    portfolio.symbolCycleCount.clear()

    res.json({
      success: true,
      messageAr: 'تمت إعادة ضبط المحفظة بنجاح إلى رأس المال الأولي 140,000 جنيه كاش كامل.'
    })
  })

  // 8. Price Gaps Scanner
  router.get('/gaps', (req, res) => {
    const allGaps = []
    for (const stockDef of dataProvider.stocksCache.values()) {
      const gaps = detectGaps(stockDef.bars)
      for (const gap of gaps) {
        allGaps.push({
          ...gap,
          symbol: stockDef.symbol,
          nameAr: stockDef.nameAr,
          currentPrice: stockDef.lastPrice
        })
      }
    }

    res.json({
      success: true,
      count: allGaps.length,
      data: allGaps
    })
  })

  // 9. Backtest & 90% Precision Report
  router.get('/backtest/:symbol?', (req, res) => {
    const symbol = (req.params.symbol || 'COMI').toUpperCase()
    const stock = dataProvider.getStockData(symbol)

    if (!stock) {
      return res.status(404).json({ success: false, error: `السهم ${symbol} غير موجود.` })
    }

    const backtestResult = runBacktest(stock, { initialCapital: 140000 })
    res.json({
      success: true,
      data: backtestResult
    })
  })

  // 10. Telegram Alert Trigger / Test
  router.post('/telegram/test-alert', async (req, res) => {
    const { symbol } = req.body
    const targetSymbol = (symbol || 'COMI').toUpperCase()
    const stock = dataProvider.getStockData(targetSymbol)

    if (!stock) {
      return res.status(404).json({ success: false, error: 'السهم غير موجود.' })
    }

    const heldPos = portfolio.positions.get(targetSymbol) || null
    const decision = evaluateStockDecision(stock, heldPos)

    const alertMessage = telegram.formatSignalMessage({
      symbol: stock.symbol,
      nameAr: stock.nameAr,
      decision: decision.decision,
      decisionAr: decision.decisionAr,
      confidencePercent: decision.confidencePercent,
      currentPrice: stock.lastPrice,
      todayTurnoverEGP: stock.todayTurnoverEGP,
      entryPrice: decision.entryPrice,
      target1: decision.target1,
      target2: decision.target2,
      stopLoss: decision.stopLoss,
      invalidationLevel: decision.invalidationLevel,
      riskRewardRatio: decision.riskRewardRatio,
      reasonsAr: decision.reasonsAr,
      nearestSupport: decision.nearestSupport,
      nearestResistance: decision.nearestResistance,
      smartMoney: decision.smartMoney,
      gaps: decision.gaps,
      heldStatus: decision.heldStatus
    })

    const result = await telegram.sendAlert(alertMessage)
    res.json({
      success: true,
      deliveryStatus: result,
      alertMessage
    })
  })

  // 11. Telegram History & Alerts
  router.get('/telegram/history', (req, res) => {
    res.json({
      success: true,
      count: telegram.alertHistory.length,
      data: telegram.alertHistory
    })
  })

  return router
}
