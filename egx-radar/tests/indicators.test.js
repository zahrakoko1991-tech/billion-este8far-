import test from 'node:test'
import assert from 'node:assert/strict'
import {
  calculateSMA,
  calculateEMA,
  calculateATR,
  calculateVWAP,
  calculateRSI,
  calculateRVOL,
  calculateCMF,
  calculateOrderFlow,
  calculateSupportResistance
} from '../server/quant/indicators.js'

test('Quantitative Indicators — SMA and EMA', () => {
  const bars = Array.from({ length: 30 }, (_, i) => ({
    close: 10 + i,
    volume: 1000
  }))

  const sma10 = calculateSMA(bars, 10)
  assert.equal(sma10.length, 30)
  assert.equal(sma10[0], null)
  assert.equal(sma10[9], 14.5) // (10 + 11 + ... + 19) / 10 = 145 / 10 = 14.5

  const ema10 = calculateEMA(bars, 10)
  assert.equal(ema10.length, 30)
  assert.equal(ema10[0], null)
  assert.ok(ema10[29] > 30) // Following upward price trend
})

test('Quantitative Indicators — ATR and Volatility', () => {
  const bars = Array.from({ length: 25 }, (_, i) => ({
    high: 50 + i * 0.5,
    low: 48 + i * 0.5,
    close: 49 + i * 0.5,
    volume: 2000
  }))

  const atrs = calculateATR(bars, 14)
  assert.equal(atrs.length, 25)
  assert.ok(atrs[13] > 0)
  assert.ok(atrs[24] > 1.5)
})

test('Quantitative Indicators — VWAP & Bands', () => {
  const bars = [
    { high: 102, low: 98, close: 100, volume: 10000 },
    { high: 105, low: 100, close: 104, volume: 20000 },
    { high: 107, low: 103, close: 105, volume: 15000 }
  ]

  const vwaps = calculateVWAP(bars)
  assert.equal(vwaps.length, 3)
  assert.ok(vwaps[2].vwap > 100 && vwaps[2].vwap < 106)
  assert.ok(vwaps[2].upperBand1 > vwaps[2].vwap)
  assert.ok(vwaps[2].lowerBand1 < vwaps[2].vwap)
})

test('Quantitative Indicators — RSI', () => {
  // Rising price sequence should have high RSI
  const risingBars = Array.from({ length: 20 }, (_, i) => ({
    close: 20 + i * 2,
    volume: 1000
  }))

  const rsis = calculateRSI(risingBars, 14)
  assert.equal(rsis.length, 20)
  assert.ok(rsis[19] > 70) // Strongly overbought
})

test('Quantitative Indicators — RVOL & CMF & Order Flow', () => {
  const bars = Array.from({ length: 25 }, (_, i) => ({
    high: 30 + i * 0.2,
    low: 28 + i * 0.2,
    open: 28.5 + i * 0.2,
    close: 29.8 + i * 0.2,
    volume: 50000
  }))

  const rvol = calculateRVOL(bars, 100000, 20)
  assert.equal(rvol, 2.0) // 100k vs 50k avg = 2.0x

  const cmf = calculateCMF(bars, 20)
  assert.ok(cmf > 0) // Accumulation since close near high

  const flow = calculateOrderFlow(bars)
  assert.ok(flow.buyerVolume > flow.sellerVolume)
  assert.ok(flow.flowRatio > 1.0)
})

test('Quantitative Indicators — Support & Resistance', () => {
  const bars = [
    { low: 10, high: 15 },
    { low: 8, high: 14 },
    { low: 5, high: 12 }, // Swing low pivot
    { low: 7, high: 13 },
    { low: 9, high: 18 },
    { low: 14, high: 25 }, // Swing high pivot
    { low: 12, high: 20 },
    { low: 11, high: 19 }
  ]

  const sr = calculateSupportResistance(bars, 10)
  assert.ok(sr.supports.includes(5))
  assert.ok(sr.resistances.includes(25))
})
