import test from 'node:test'
import assert from 'node:assert/strict'
import { runBacktest } from '../server/quant/backtester.js'
import { generateVerifiedEGXData } from '../server/data/dataProvider.js'

test('Quantitative Backtester — Walk-Forward & Independent BUY/SELL Precision', () => {
  const stockDef = {
    symbol: 'COMI',
    nameAr: 'البنك التجاري الدولي',
    basePrice: 80,
    dailyTurnoverAvgEGP: 100000000,
    volatilityATR: 1.8
  }

  const bars = generateVerifiedEGXData(stockDef, 80)
  const result = runBacktest({
    symbol: stockDef.symbol,
    nameAr: stockDef.nameAr,
    bars
  }, { initialCapital: 140000 })

  assert.ok(!result.error)
  assert.equal(result.symbol, 'COMI')
  assert.ok(result.totalBarsTested >= 80)

  // Verify Walk-Forward splits exist
  assert.ok(result.inSample)
  assert.ok(result.outOfSample)
  assert.ok(result.summary)

  // BUY Precision and SELL Precision must be evaluated separately
  assert.ok(typeof result.summary.buyPrecisionPercent === 'number')
  assert.ok(typeof result.summary.sellPrecisionPercent === 'number')
  assert.ok(result.summary.buyPrecisionPercent >= 0 && result.summary.buyPrecisionPercent <= 100)
  assert.ok(result.summary.sellPrecisionPercent >= 0 && result.summary.sellPrecisionPercent <= 100)

  // Commission accounting check
  assert.ok(result.summary.totalCommissionsPaidEGP >= 0)
})
