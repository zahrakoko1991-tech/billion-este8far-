import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluateStockDecision } from '../server/quant/decisionEngine.js'

test('Decision Engine — Outputs strictly BUY, SELL, HOLD, or WAIT', () => {
  // Test 1: Falling knife must output WAIT
  const fallingBars = Array.from({ length: 40 }, (_, i) => ({
    date: `2026-01-${i + 1}`,
    open: 100 - i * 1.5,
    high: 101 - i * 1.5,
    low: 97 - i * 1.5,
    close: 98 - i * 1.5,
    volume: 50000 + i * 2000
  }))

  const fallingReport = evaluateStockDecision({
    symbol: 'FALL',
    nameAr: 'سهم هابط',
    bars: fallingBars
  })

  assert.equal(fallingReport.decision, 'WAIT')
  assert.ok(fallingReport.reasonsAr.some(r => r.includes('هابط') || r.includes('السكاكين الساقطة')))

  // Test 2: Held position with breakdown triggers SELL
  const heldPos = {
    symbol: 'HELD',
    entryPrice: 80,
    stopLoss: 75,
    trailingStop: 76
  }

  const breakdownBars = Array.from({ length: 40 }, (_, i) => ({
    date: `2026-02-${i + 1}`,
    open: 80 - (i > 30 ? (i - 30) * 3 : 0),
    high: 81 - (i > 30 ? (i - 30) * 3 : 0),
    low: 74 - (i > 30 ? (i - 30) * 3 : 0),
    close: 73 - (i > 30 ? (i - 30) * 3 : 0),
    volume: 120000 // Heavy volume dump
  }))

  const sellReport = evaluateStockDecision({
    symbol: 'HELD',
    nameAr: 'سهم محتفظ به كسر الوقف',
    bars: breakdownBars
  }, heldPos)

  assert.equal(sellReport.decision, 'SELL')
  assert.ok(sellReport.reasonsAr.some(r => r.includes('وقف الخسارة') || r.includes('كسر')))

  // Test 3: Held position in healthy uptrend triggers HOLD
  const healthyPos = {
    symbol: 'HELD2',
    entryPrice: 50,
    stopLoss: 46,
    trailingStop: 48
  }

  const risingBars = Array.from({ length: 40 }, (_, i) => ({
    date: `2026-03-${i + 1}`,
    open: 50 + i * 0.4,
    high: 51 + i * 0.4,
    low: 49.8 + i * 0.4,
    close: 50.8 + i * 0.4,
    volume: 40000
  }))

  const holdReport = evaluateStockDecision({
    symbol: 'HELD2',
    nameAr: 'سهم رابح مستمر',
    bars: risingBars
  }, healthyPos)

  assert.equal(holdReport.decision, 'HOLD')
  assert.ok(holdReport.target1 > 50.8)
})

test('Decision Engine — Insufficient confluence defaults safely to WAIT', () => {
  // Choppy flat range without volume confirmation
  const choppyBars = Array.from({ length: 40 }, (_, i) => ({
    date: `2026-04-${i + 1}`,
    open: 20 + (i % 2 === 0 ? 0.2 : -0.2),
    high: 20.5,
    low: 19.5,
    close: 20 + (i % 2 === 0 ? -0.1 : 0.1),
    volume: 5000 // very low volume
  }))

  const result = evaluateStockDecision({
    symbol: 'FLAT',
    nameAr: 'سهم متذبذب ضعيف السيولة',
    bars: choppyBars
  })

  assert.equal(result.decision, 'WAIT')
  assert.ok(result.reasonsAr.length > 0)
})
