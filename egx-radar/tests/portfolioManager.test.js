import test from 'node:test'
import assert from 'node:assert/strict'
import { PortfolioManager, EGX_COMMISSION_RATE } from '../server/quant/portfolioManager.js'

test('Portfolio Manager — 140,000 EGP initial capital and sizing', () => {
  const pm = new PortfolioManager(140000)
  assert.equal(pm.initialCapital, 140000)
  assert.equal(pm.cash, 140000)

  const summary = pm.getSummary()
  assert.equal(summary.nav, 140000)
  assert.equal(summary.openPositionsCount, 0)
  assert.equal(summary.cashReservePercent, 100)
})

test('Portfolio Manager — Position sizing enforces risk limits and cash buffer', () => {
  const pm = new PortfolioManager(140000, {
    maxRiskPerTradePercent: 1.5, // 2,100 EGP risk max
    minCashBufferPercent: 20.0,  // 28,000 EGP cash buffer min
    maxPositionAllocationPercent: 25.0 // 35,000 EGP max capital per stock
  })

  // Sizing for stock at 50 EGP, stop at 47 EGP (Risk per share = 3 EGP)
  // Max shares by risk = 2,100 / 3 = 700 shares
  // Capital = 700 * 50 = 35,000 EGP (matches 25% max cap)
  const calc = pm.calculatePositionSize('TEST', 50, 47)
  assert.ok(calc.allowed)
  assert.equal(calc.shares, 700)
  assert.equal(calc.grossCapital, 35000)
  assert.ok(calc.buyFee > 0)
  assert.ok(calc.totalCost <= 140000 * 0.80) // respects 20% cash reserve
})

test('Portfolio Manager — Execution and Egyptian exchange fees', () => {
  const pm = new PortfolioManager(140000)

  const openRes = pm.openPosition({
    symbol: 'COMI',
    nameAr: 'البنك التجاري الدولي',
    entryPrice: 80,
    stopLoss: 76,
    target1: 88,
    target2: 92,
    reasonsAr: ['تجميع مؤسسي واختراق صاعد']
  })

  assert.ok(openRes.success)
  assert.equal(pm.positions.size, 1)

  const pos = pm.positions.get('COMI')
  assert.ok(pos.shares > 0)
  const expectedBuyFee = pos.shares * 80 * EGX_COMMISSION_RATE
  assert.ok(Math.abs(pos.buyFee - expectedBuyFee) < 0.01)

  // Sell position at 88 (Profit)
  const closeRes = pm.closePosition('COMI', 88, 'تحقيق المستهدف الأول')
  assert.ok(closeRes.success)
  assert.equal(pm.positions.size, 0)
  assert.equal(pm.closedTrades.length, 1)

  const trade = pm.closedTrades[0]
  assert.equal(trade.cycleNumber, 1)
  assert.ok(trade.netPnLEGP > 0)
  assert.ok(pm.cash > 140000) // Grew capital after fees
  assert.ok(pm.totalFeesPaid > 0)
})

test('Portfolio Manager — Multi-cycle re-entry in the same stock', () => {
  const pm = new PortfolioManager(140000)

  // Cycle 1: Buy and Sell
  pm.openPosition({ symbol: 'TMGH', nameAr: 'طلعت مصطفى', entryPrice: 50, stopLoss: 47 })
  pm.closePosition('TMGH', 55, 'جني أرباح الموجة الأولى')
  assert.equal(pm.closedTrades[0].cycleNumber, 1)

  // Cycle 2: Re-entry later in the year
  const cycle2 = pm.openPosition({ symbol: 'TMGH', nameAr: 'طلعت مصطفى', entryPrice: 52, stopLoss: 49 })
  assert.ok(cycle2.success)
  assert.equal(pm.positions.get('TMGH').cycleNumber, 2)
})

test('Portfolio Manager — Circuit breaker halts entries on 8% drawdown', () => {
  const pm = new PortfolioManager(140000)
  pm.peakNAV = 140000
  // Simulate severe loss dropping cash to 125,000 (drawdown > 10%)
  pm.cash = 125000

  const calc = pm.calculatePositionSize('RISK', 50, 45)
  assert.equal(calc.allowed, false)
  assert.ok(calc.reasonAr.includes('كابح المخاطر'))
})
