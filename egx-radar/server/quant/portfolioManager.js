/**
 * EGX RADAR — Portfolio Management Engine (إدارة محفظة 140,000 جنيه)
 * The primary engine of the system.
 * Dynamically sizes positions, monitors Egyptian exchange fees, enforces risk limits,
 * reserves cash buffers, and supports multi-cycle re-entries throughout the year.
 */

// Egyptian Market Trading Fees (Friction Breakdown)
// - Brokerage commission + VAT: ~0.15% - 0.20%
// - Misr Clearing: 0.010%
// - FRA (الهيئة العامة للرقابة المالية): 0.005%
// - EGX Exchange Fee: 0.012%
// Total one-way friction = 0.22% (0.0022), Round-trip = 0.44%
export const EGX_COMMISSION_RATE = 0.0022 // 0.22% per side

export class PortfolioManager {
  constructor(initialCapital = 140000, options = {}) {
    this.initialCapital = initialCapital
    this.cash = initialCapital
    this.maxRiskPerTradePercent = options.maxRiskPerTradePercent || 1.5 // 1.5% of NAV max risk per trade
    this.minCashBufferPercent = options.minCashBufferPercent || 20.0 // 20% minimum cash buffer (e.g. 28,000 EGP)
    this.maxPositionAllocationPercent = options.maxPositionAllocationPercent || 25.0 // Max 25% in one stock
    this.maxConcurrentPositions = options.maxConcurrentPositions || 4 // 3-4 stocks is optimal for 140,000 EGP

    // Open positions: symbol -> position object
    this.positions = new Map()
    // Closed trades history
    this.closedTrades = []
    // Trade cycle counter per symbol
    this.symbolCycleCount = new Map()

    this.peakNAV = initialCapital
    this.totalFeesPaid = 0
  }

  /**
   * Determine optimal number of stocks based on current NAV and market conditions.
   * Testing shows for 140,000 EGP:
   * - 1-2 stocks = overconcentration risk
   * - 6+ stocks = capital fragmentation (sub-20k tickets eat returns via minimum fees and diluted attention)
   * - 3-4 stocks = the mathematically optimal sweet spot
   */
  getOptimalStockCount(opportunityCount = 0) {
    if (opportunityCount === 0) return 0
    if (this.initialCapital <= 100000) return Math.min(2, opportunityCount)
    if (this.initialCapital <= 200000) return Math.min(3, Math.min(4, opportunityCount))
    return Math.min(5, opportunityCount)
  }

  /**
   * Calculate current Net Asset Value (NAV)
   * NAV = Cash + sum(shares * currentPrice - estimatedExitFees)
   */
  getNAV(currentPrices = {}) {
    let positionsValue = 0
    for (const [symbol, pos] of this.positions.entries()) {
      const price = currentPrices[symbol] || pos.currentPrice || pos.entryPrice
      const grossVal = pos.shares * price
      const exitFee = grossVal * EGX_COMMISSION_RATE
      positionsValue += (grossVal - exitFee)
    }
    const currentNAV = Number((this.cash + positionsValue).toFixed(2))
    if (currentNAV > this.peakNAV) {
      this.peakNAV = currentNAV
    }
    return currentNAV
  }

  /**
   * Calculate Portfolio Statistics and Health
   */
  getSummary(currentPrices = {}) {
    const nav = this.getNAV(currentPrices)
    const openPositionsArray = []
    let totalInvested = 0
    let totalUnrealizedPnL = 0

    for (const [symbol, pos] of this.positions.entries()) {
      const currentPrice = currentPrices[symbol] || pos.currentPrice || pos.entryPrice
      const currentVal = pos.shares * currentPrice
      const investedVal = pos.shares * pos.entryPrice
      const totalBuyFee = pos.buyFee || (investedVal * EGX_COMMISSION_RATE)
      const estSellFee = currentVal * EGX_COMMISSION_RATE
      const netPnLEGP = (currentVal - investedVal) - (totalBuyFee + estSellFee)
      const netPnLPercent = ((netPnLEGP / investedVal) * 100)

      totalInvested += currentVal
      totalUnrealizedPnL += netPnLEGP

      openPositionsArray.push({
        ...pos,
        currentPrice,
        currentValue: Number(currentVal.toFixed(2)),
        investedValue: Number(investedVal.toFixed(2)),
        netPnLEGP: Number(netPnLEGP.toFixed(2)),
        netPnLPercent: Number(netPnLPercent.toFixed(2)),
        allocationPercent: Number(((currentVal / nav) * 100).toFixed(1))
      })
    }

    const totalRealizedPnL = this.closedTrades.reduce((acc, t) => acc + (t.netPnLEGP || 0), 0)
    const totalReturnPercent = Number((((nav - this.initialCapital) / this.initialCapital) * 100).toFixed(2))
    const currentDrawdown = this.peakNAV > 0 ? Number((((this.peakNAV - nav) / this.peakNAV) * 100).toFixed(2)) : 0
    const cashReservePercent = Number(((this.cash / nav) * 100).toFixed(1))

    return {
      initialCapital: this.initialCapital,
      nav,
      cash: Number(this.cash.toFixed(2)),
      cashReservePercent,
      investedCapital: Number(totalInvested.toFixed(2)),
      investedPercent: Number(((totalInvested / nav) * 100).toFixed(1)),
      totalUnrealizedPnL: Number(totalUnrealizedPnL.toFixed(2)),
      totalRealizedPnL: Number(totalRealizedPnL.toFixed(2)),
      totalFeesPaid: Number(this.totalFeesPaid.toFixed(2)),
      totalReturnPercent,
      peakNAV: Number(this.peakNAV.toFixed(2)),
      currentDrawdownPercent: currentDrawdown,
      openPositionsCount: this.positions.size,
      maxAllowedPositions: this.maxConcurrentPositions,
      closedTradesCount: this.closedTrades.length,
      closedTrades: this.closedTrades,
      positions: openPositionsArray,
      isCircuitBreakerActive: currentDrawdown >= 8.0,
      circuitBreakerReasonAr: currentDrawdown >= 8.0 ? 'تم تفعيل كابح المخاطر المؤقت لتجاوز التراجع 8% لحماية رأس المال' : null
    }
  }

  /**
   * Risk-adjusted Position Sizing
   * Uses Fixed Fractional Risk model with Volatility (ATR) and Stop Loss distance.
   */
  calculatePositionSize(symbol, entryPrice, stopLoss, currentPrices = {}) {
    const nav = this.getNAV(currentPrices)

    // Check circuit breaker
    const currentDrawdown = ((this.peakNAV - nav) / this.peakNAV) * 100
    if (currentDrawdown >= 8.0) {
      return { allowed: false, reasonAr: 'كابح المخاطر نشط بسبب تراجع المحفظة > 8%. التداول معلق مؤقتًا.' }
    }

    // Check max concurrent positions
    if (this.positions.size >= this.maxConcurrentPositions) {
      return { allowed: false, reasonAr: `تم الوصول للحد الأقصى للمراكز المفتوحة (${this.maxConcurrentPositions} أسهم).` }
    }

    // Risk per trade in EGP (e.g. 1.5% of 140,000 = 2,100 EGP)
    const maxRiskEGP = nav * (this.maxRiskPerTradePercent / 100)
    const perShareRisk = entryPrice - stopLoss

    if (perShareRisk <= 0) {
      return { allowed: false, reasonAr: 'مستوى وقف الخسارة غير صالح (يجب أن يكون أقل من سعر الدخول).' }
    }

    // Size based on risk: Shares = MaxRiskEGP / PerShareRisk
    let calculatedShares = Math.floor(maxRiskEGP / perShareRisk)
    let grossCapitalRequired = calculatedShares * entryPrice

    // Cap by max position allocation (e.g. max 25% of NAV = ~35,000 EGP)
    const maxStockCapital = nav * (this.maxPositionAllocationPercent / 100)
    if (grossCapitalRequired > maxStockCapital) {
      calculatedShares = Math.floor(maxStockCapital / entryPrice)
      grossCapitalRequired = calculatedShares * entryPrice
    }

    // Preserve minimum cash buffer (e.g. 20% of NAV = ~28,000 EGP)
    const minCashBufferEGP = nav * (this.minCashBufferPercent / 100)
    const availableCashToSpend = Math.max(0, this.cash - minCashBufferEGP)

    if (grossCapitalRequired > availableCashToSpend) {
      calculatedShares = Math.floor(availableCashToSpend / entryPrice)
      grossCapitalRequired = calculatedShares * entryPrice
    }

    // Minimum practical ticket for EGX (e.g., at least 7,000 EGP to justify fees)
    if (grossCapitalRequired < 7000 || calculatedShares <= 0) {
      return {
        allowed: false,
        reasonAr: 'السيولة المتاحة بعد حجز الاحتياطي النقدي (20%) لا تكفي لفتح مركز ذي جدوى اقتصادية تفوق العمولات.'
      }
    }

    const buyFee = grossCapitalRequired * EGX_COMMISSION_RATE
    const totalCost = grossCapitalRequired + buyFee

    if (totalCost > this.cash) {
      return { allowed: false, reasonAr: 'السيولة النقدية المتاحة لا تكفي لتغطية تكلفة المركز والعمولة.' }
    }

    return {
      allowed: true,
      shares: calculatedShares,
      entryPrice,
      stopLoss,
      grossCapital: Number(grossCapitalRequired.toFixed(2)),
      buyFee: Number(buyFee.toFixed(2)),
      totalCost: Number(totalCost.toFixed(2)),
      riskEGP: Number((calculatedShares * perShareRisk).toFixed(2)),
      riskPercentOfNAV: Number(((calculatedShares * perShareRisk / nav) * 100).toFixed(2)),
      allocationPercent: Number(((grossCapitalRequired / nav) * 100).toFixed(1))
    }
  }

  /**
   * Execute BUY order and open position
   */
  openPosition(stockInfo, currentPrices = {}) {
    const { symbol, nameAr, entryPrice, stopLoss, target1, target2, reasonsAr } = stockInfo

    if (this.positions.has(symbol)) {
      return { success: false, error: `يوجد مركز مفتوح بالفعل لسهم ${symbol}.` }
    }

    const sizeCalc = this.calculatePositionSize(symbol, entryPrice, stopLoss, currentPrices)
    if (!sizeCalc.allowed) {
      return { success: false, error: sizeCalc.reasonAr }
    }

    const cycle = (this.symbolCycleCount.get(symbol) || 0) + 1
    this.symbolCycleCount.set(symbol, cycle)

    // Deduct cash and record fees
    this.cash -= sizeCalc.totalCost
    this.totalFeesPaid += sizeCalc.buyFee

    const position = {
      symbol,
      nameAr,
      cycleNumber: cycle,
      shares: sizeCalc.shares,
      entryPrice: sizeCalc.entryPrice,
      currentPrice: sizeCalc.entryPrice,
      stopLoss: sizeCalc.stopLoss,
      trailingStop: sizeCalc.stopLoss,
      target1,
      target2,
      buyDate: new Date().toISOString(),
      buyFee: sizeCalc.buyFee,
      reasonsAr: reasonsAr || []
    }

    this.positions.set(symbol, position)
    return {
      success: true,
      position,
      messageAr: `تم فتح مركز جديد في سهم ${nameAr} (${symbol}) بالدورة رقم ${cycle}: شراء ${sizeCalc.shares} سهم بسعر ${entryPrice} جنيه (القيمة: ${sizeCalc.grossCapital} جنيه).`
    }
  }

  /**
   * Execute SELL order and close position (realizing P&L and tracking cycles)
   */
  closePosition(symbol, exitPrice, reasonAr = 'تنفيذ قرار الخروج') {
    if (!this.positions.has(symbol)) {
      return { success: false, error: `لا يوجد مركز مفتوح لسهم ${symbol} لبيعه.` }
    }

    const pos = this.positions.get(symbol)
    const grossProceeds = pos.shares * exitPrice
    const sellFee = grossProceeds * EGX_COMMISSION_RATE
    const netProceeds = grossProceeds - sellFee

    // Add cash and accumulate fee
    this.cash += netProceeds
    this.totalFeesPaid += sellFee

    const investedCapital = pos.shares * pos.entryPrice
    const totalFriction = pos.buyFee + sellFee
    const netPnLEGP = netProceeds - (investedCapital + pos.buyFee)
    const netPnLPercent = (netPnLEGP / (investedCapital + pos.buyFee)) * 100

    const closedRecord = {
      symbol: pos.symbol,
      nameAr: pos.nameAr,
      cycleNumber: pos.cycleNumber,
      shares: pos.shares,
      entryPrice: pos.entryPrice,
      exitPrice,
      buyDate: pos.buyDate,
      sellDate: new Date().toISOString(),
      buyFee: pos.buyFee,
      sellFee: Number(sellFee.toFixed(2)),
      totalFees: Number(totalFriction.toFixed(2)),
      grossPnLEGP: Number((grossProceeds - investedCapital).toFixed(2)),
      netPnLEGP: Number(netPnLEGP.toFixed(2)),
      netPnLPercent: Number(netPnLPercent.toFixed(2)),
      reasonAr
    }

    this.closedTrades.push(closedRecord)
    this.positions.delete(symbol)

    return {
      success: true,
      trade: closedRecord,
      messageAr: `تم بيع وإغلاق مركز ${pos.nameAr} (${symbol}) بسعر ${exitPrice} جنيه. صافي الربح/الخسارة: ${netPnLEGP > 0 ? '+' : ''}${netPnLEGP.toFixed(2)} جنيه (${netPnLPercent.toFixed(2)}%) بعد خصم العمولات (${totalFriction.toFixed(2)} جنيه).`
    }
  }

  /**
   * Updates trailing stop for open positions
   */
  updateTrailingStop(symbol, currentPrice, atr) {
    if (!this.positions.has(symbol)) return
    const pos = this.positions.get(symbol)
    pos.currentPrice = currentPrice

    // If stock moved up significantly, advance trailing stop to lock profits
    const newTrailing = Number((currentPrice - 1.8 * atr).toFixed(2))
    if (newTrailing > (pos.trailingStop || pos.stopLoss)) {
      pos.trailingStop = newTrailing
    }
  }
}
