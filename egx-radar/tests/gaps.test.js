import test from 'node:test'
import assert from 'node:assert/strict'
import { detectGaps } from '../server/quant/gaps.js'

test('Price Gap Engine — Detects Bullish and Bearish Gaps', () => {
  const bars = [
    { date: '2026-01-01', open: 20, high: 21, low: 19.5, close: 20.5, volume: 10000 },
    // Bullish gap: low of today (23) > high of yesterday (21)
    { date: '2026-01-02', open: 23.5, high: 25, low: 23, close: 24.5, volume: 25000 },
    // Continues higher without dipping back down (gap stays OPEN)
    { date: '2026-01-03', open: 25.0, high: 27, low: 24.8, close: 26.5, volume: 20000 }
  ]

  const gaps = detectGaps(bars)
  assert.equal(gaps.length, 1)

  const bullGap = gaps.find(g => g.direction === 'BULLISH')
  assert.ok(bullGap)
  assert.equal(bullGap.lowerBound, 21)
  assert.equal(bullGap.upperBound, 23)
  assert.equal(bullGap.status, 'OPEN')
  assert.equal(bullGap.statusAr, 'مفتوحة (قائمة)')
})

test('Price Gap Engine — Tracks Gap Closure and Status', () => {
  const bars = [
    { date: '2026-01-01', open: 10, high: 11, low: 9.5, close: 10.5, volume: 5000 },
    // Bullish gap: 11 to 13
    { date: '2026-01-02', open: 13.5, high: 14, low: 13, close: 13.8, volume: 10000 },
    // Later bar drops down to 10.2 (filling the 11 to 13 gap completely)
    { date: '2026-01-03', open: 13, high: 13.2, low: 10.2, close: 10.8, volume: 12000 }
  ]

  const gaps = detectGaps(bars)
  const gap = gaps.find(g => g.direction === 'BULLISH')
  assert.ok(gap)
  assert.equal(gap.status, 'CLOSED')
  assert.equal(gap.statusAr, 'أُغلقت بالكامل')
})
