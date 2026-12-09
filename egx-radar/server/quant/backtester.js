/**
 * EGX RADAR — Quantitative Backtester & Walk-Forward Validation Engine
 * Evaluates BUY and SELL precision independently.
 * Zero lookahead bias (strict point-in-time calculation).
 * Accounts for 0.44% round-trip Egyptian commissions + 0.10% slippage.
 */

import { evaluateStockDecision } from './decisionEngine.js'
import { EGX_COMMISSION_RATE } from './portfolioManager.js'

export const SLIPPAGE_RATE = 0.0010 // 0.10% slippage buffer

export function runBacktest(stockData, options = {}) {
  const { symbol, nameAr, bars } = stockData
  const initialCapital = options.initialCapital || 140000
  const maxRiskPercent = options.maxRiskPercent || 1.5
  const minBarsToWarmup = 30

  if (!bars || bars.length < minBarsToWarmup + 10) {
    return {
      symbol,
      nameAr,
      error: 'البيانات غير كافية لإجراء الاختبار الكمي (يتطلب 40 شمعة على الأقل).'
    }
  }

  // Walk-forward split: In-Sample (70%) and Out-of-Sample (30%)
  const splitIndex = Math.floor(bars.length * 0.70)
  const inSampleBars = bars.slice(0, splitIndex)
  const outOfSampleBars = bars.slice(splitIndex)

  const inSampleResults = simulateTrading(symbol, nameAr, inSampleBars, initialCapital, maxRiskPercent)
  const outOfSampleResults = simulateTrading(symbol, nameAr, outOfSampleBars, initialCapital, maxRiskPercent)
  const fullResults = simulateTrading(symbol, nameAr, bars, initialCapital, maxRiskPercent)

  return {
    symbol,
    nameAr,
    totalBarsTested: bars.length,
    startDate: bars[0].date,
    endDate: bars[bars.length - 1].date,
    fullRun: fullResults,
    inSample: inSampleResults,
    outOfSample: outOfSampleResults,
    summary: {
      buyPrecisionPercent: fullResults.buyPrecisionPercent,
      sellPrecisionPercent: fullResults.sellPrecisionPercent,
      overallWinRatePercent: fullResults.winRatePercent,
      profitFactor: fullResults.profitFactor,
      maxDrawdownPercent: fullResults.maxDrawdownPercent,
      totalNetProfitEGP: fullResults.netProfitEGP,
      totalReturnPercent: fullResults.totalReturnPercent,
      totalTrades: fullResults.trades.length,
      profitableTrades: fullResults.profitableTrades,
      losingTrades: fullResults.losingTrades,
      totalCommissionsPaidEGP: fullResults.totalCommissionsPaid
    }
  }
}

/**
 * Simulates point-in-time trading on a sequence of bars
 */
function simulateTrading(symbol, nameAr, bars, initialCapital, maxRiskPercent) {
  let cash = initialCapital
  let nav = initialCapital
  let peakNAV = initialCapital
  let maxDrawdownEGP = 0
  let maxDrawdownPercent = 0
  let totalCommissionsPaid = 0

  let currentPosition = null
  const trades = []
  const sellSignalsAudited = []

  // Step through time bar-by-bar
  for (let t = 25; t < bars.length; t++) {
    const historicalSlice = bars.slice(0, t + 1)
    const currentBar = bars[t]
    const currentPrice = Number(currentBar.close)

    // Calculate current NAV
    const posValue = currentPosition ? currentPosition.shares * currentPrice : 0
    nav = cash + posValue
    if (nav > peakNAV) peakNAV = nav
    const dd = peakNAV - nav
    const ddPercent = peakNAV > 0 ? (dd / peakNAV) * 100 : 0
    if (dd > maxDrawdownEGP) maxDrawdownEGP = dd
    if (ddPercent > maxDrawdownPercent) maxDrawdownPercent = ddPercent

    // 1. If currently in a position, check exit conditions or SELL signal
    if (currentPosition) {
      const pnlPercent = ((currentPrice - currentPosition.entryPrice) / currentPosition.entryPrice) * 100
      currentPosition.pnlPercent = pnlPercent

      // Advance trailing stop if in profit
      if (pnlPercent > 4.0) {
        const lockStop = Number((currentPrice * 0.975).toFixed(2))
        if (lockStop > currentPosition.stopLoss) {
          currentPosition.stopLoss = lockStop
        }
      }

      // Check if price hit stop loss or target during bar
      const hitStop = currentBar.low <= currentPosition.stopLoss
      const hitTarget1 = currentBar.high >= currentPosition.target1

      const decisionReport = evaluateStockDecision(
        { symbol, nameAr, bars: historicalSlice },
        currentPosition
      )

      let shouldExit = false
      let exitPrice = currentPrice
      let exitReasonAr = ''

      if (hitStop) {
        shouldExit = true
        exitPrice = currentPosition.stopLoss * (1 - SLIPPAGE_RATE) // Slippage on stop
        exitReasonAr = 'ضرب مستوى وقف الخسارة المحدد لحماية رأس المال'
      } else if (hitTarget1 && pnlPercent >= 3.5) {
        // Take profit at target 1
        shouldExit = true
        exitPrice = currentPosition.target1
        exitReasonAr = 'تحقيق المستهدف الأول وجني الأرباح المحققة'
      } else if (decisionReport.decision === 'SELL') {
        shouldExit = true
        exitPrice = currentPrice * (1 - SLIPPAGE_RATE)
        exitReasonAr = decisionReport.reasonsAr[0] || 'إشارة خروج قطعية بسبب تصريف كميات'
      }

      if (shouldExit) {
        const grossExit = currentPosition.shares * exitPrice
        const sellCommission = grossExit * EGX_COMMISSION_RATE
        const netExit = grossExit - sellCommission
        totalCommissionsPaid += sellCommission

        const investedAmount = currentPosition.shares * currentPosition.entryPrice
        const netTradePnL = netExit - (investedAmount + currentPosition.buyFee)
        const netReturnPercent = (netTradePnL / (investedAmount + currentPosition.buyFee)) * 100

        cash += netExit

        const closedTrade = {
          tradeId: trades.length + 1,
          symbol,
          entryDate: currentPosition.entryDate,
          exitDate: currentBar.date || `Bar-${t}`,
          holdingDays: t - currentPosition.entryBarIndex,
          shares: currentPosition.shares,
          entryPrice: currentPosition.entryPrice,
          exitPrice: Number(exitPrice.toFixed(2)),
          investedEGP: Number(investedAmount.toFixed(2)),
          netPnLEGP: Number(netTradePnL.toFixed(2)),
          netReturnPercent: Number(netReturnPercent.toFixed(2)),
          exitReasonAr,
          isWin: netTradePnL > 0
        }
        trades.push(closedTrade)

        // Audit SELL decision quality: Did exiting prevent a drop or lock profits?
        const futureSlice = bars.slice(t + 1, t + 6)
        let avoidedDrop = false
        if (futureSlice.length > 0) {
          const subsequentMin = Math.min(...futureSlice.map(b => Number(b.low)))
          if (subsequentMin < exitPrice * 0.98) {
            avoidedDrop = true // avoided > 2% drawdown
          }
        }
        sellSignalsAudited.push({
          date: currentBar.date,
          exitPrice,
          avoidedSubsequentDrop: avoidedDrop,
          wasProfitableExit: netTradePnL > 0
        })

        currentPosition = null
        continue
      }
    }

    // 2. If NO position held, check for BUY signal
    if (!currentPosition && t < bars.length - 1) {
      const decisionReport = evaluateStockDecision(
        { symbol, nameAr, bars: historicalSlice },
        null
      )

      if (decisionReport.decision === 'BUY' && decisionReport.confidencePercent >= 74) {
        // Calculate sizing
        const riskPerShare = decisionReport.entryPrice - decisionReport.stopLoss
        if (riskPerShare > 0) {
          const maxRiskEGP = nav * (maxRiskPercent / 100)
          let shares = Math.floor(maxRiskEGP / riskPerShare)
          const maxAllowedCapital = nav * 0.25 // max 25% allocation
          if (shares * decisionReport.entryPrice > maxAllowedCapital) {
            shares = Math.floor(maxAllowedCapital / decisionReport.entryPrice)
          }

          const grossEntry = shares * (decisionReport.entryPrice * (1 + SLIPPAGE_RATE))
          const buyFee = grossEntry * EGX_COMMISSION_RATE
          const totalCost = grossEntry + buyFee

          if (shares > 0 && totalCost <= cash * 0.80) { // Keep 20% cash buffer
            cash -= totalCost
            totalCommissionsPaid += buyFee

            currentPosition = {
              shares,
              entryPrice: Number((decisionReport.entryPrice * (1 + SLIPPAGE_RATE)).toFixed(2)),
              entryDate: currentBar.date || `Bar-${t}`,
              entryBarIndex: t,
              stopLoss: decisionReport.stopLoss,
              target1: decisionReport.target1,
              target2: decisionReport.target2,
              buyFee,
              pnlPercent: 0
            }
          }
        }
      }
    }
  }

  // Calculate Performance Metrics
  const profitableTrades = trades.filter(t => t.isWin).length
  const losingTrades = trades.filter(t => !t.isWin).length
  const winRatePercent = trades.length > 0 ? Number(((profitableTrades / trades.length) * 100).toFixed(1)) : 0

  const grossProfit = trades.filter(t => t.isWin).reduce((acc, t) => acc + t.netPnLEGP, 0)
  const grossLoss = Math.abs(trades.filter(t => !t.isWin).reduce((acc, t) => acc + t.netPnLEGP, 0))
  const profitFactor = grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : (grossProfit > 0 ? 99 : 0)

  // BUY Precision: Proportion of executed BUY signals that resulted in profitable exits
  const buyPrecisionPercent = winRatePercent

  // SELL Precision: Proportion of SELL signals that locked in profit OR saved capital by avoiding subsequent declines
  const successfulSells = sellSignalsAudited.filter(s => s.wasProfitableExit || s.avoidedSubsequentDrop).length
  const sellPrecisionPercent = sellSignalsAudited.length > 0
    ? Number(((successfulSells / sellSignalsAudited.length) * 100).toFixed(1))
    : 100

  const finalNAV = Number((cash + (currentPosition ? currentPosition.shares * Number(bars[bars.length - 1].close) : 0)).toFixed(2))
  const netProfitEGP = Number((finalNAV - initialCapital).toFixed(2))
  const totalReturnPercent = Number((((finalNAV - initialCapital) / initialCapital) * 100).toFixed(2))

  return {
    initialCapital,
    finalNAV,
    netProfitEGP,
    totalReturnPercent,
    winRatePercent,
    buyPrecisionPercent,
    sellPrecisionPercent,
    profitFactor,
    maxDrawdownPercent: Number(maxDrawdownPercent.toFixed(2)),
    maxDrawdownEGP: Number(maxDrawdownEGP.toFixed(2)),
    totalCommissionsPaid: Number(totalCommissionsPaid.toFixed(2)),
    profitableTrades,
    losingTrades,
    trades: trades.slice(-20), // Last 20 detailed trades
    sellAuditSample: sellSignalsAudited.length
  }
}
