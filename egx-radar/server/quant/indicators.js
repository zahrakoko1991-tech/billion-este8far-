/**
 * EGX RADAR — Quantitative Indicators Engine
 * Mathematical and statistical indicator functions for technical & volume analysis.
 * Zero external dependencies, point-in-time calculation to prevent lookahead bias.
 */

/**
 * Simple Moving Average (SMA)
 */
export function calculateSMA(bars, period = 20, key = 'close') {
  if (!bars || bars.length < period) return []
  const result = []
  let sum = 0
  for (let i = 0; i < bars.length; i++) {
    const val = Number(bars[i][key]) || 0
    sum += val
    if (i >= period) {
      sum -= Number(bars[i - period][key]) || 0
    }
    if (i >= period - 1) {
      result.push(Number((sum / period).toFixed(4)))
    } else {
      result.push(null)
    }
  }
  return result
}

/**
 * Exponential Moving Average (EMA)
 */
export function calculateEMA(bars, period = 20, key = 'close') {
  if (!bars || bars.length < period) return []
  const result = new Array(bars.length).fill(null)
  const multiplier = 2 / (period + 1)

  // Seed with SMA
  let initialSum = 0
  for (let i = 0; i < period; i++) {
    initialSum += Number(bars[i][key]) || 0
  }
  let prevEma = initialSum / period
  result[period - 1] = Number(prevEma.toFixed(4))

  for (let i = period; i < bars.length; i++) {
    const close = Number(bars[i][key]) || 0
    const currentEma = (close - prevEma) * multiplier + prevEma
    result[i] = Number(currentEma.toFixed(4))
    prevEma = currentEma
  }
  return result
}

/**
 * Average True Range (ATR)
 * Standard volatility measure for risk sizing and stop-loss placement.
 */
export function calculateATR(bars, period = 14) {
  if (!bars || bars.length < period + 1) return []
  const trs = [bars[0].high - bars[0].low]

  for (let i = 1; i < bars.length; i++) {
    const high = Number(bars[i].high)
    const low = Number(bars[i].low)
    const prevClose = Number(bars[i - 1].close)
    const tr = Math.max(
      high - low,
      Math.abs(high - prevClose),
      Math.abs(low - prevClose)
    )
    trs.push(tr)
  }

  const atrs = new Array(bars.length).fill(null)
  let sumTr = 0
  for (let i = 0; i < period; i++) {
    sumTr += trs[i]
  }
  let currentAtr = sumTr / period
  atrs[period - 1] = Number(currentAtr.toFixed(4))

  for (let i = period; i < bars.length; i++) {
    currentAtr = (currentAtr * (period - 1) + trs[i]) / period
    atrs[i] = Number(currentAtr.toFixed(4))
  }
  return atrs
}

/**
 * Volume-Weighted Average Price (VWAP)
 * Computes cumulative session VWAP and standard deviation bands (+/- 1 & 2 sigma).
 */
export function calculateVWAP(bars) {
  if (!bars || bars.length === 0) return []
  const result = []
  let cumulativeTypicalPriceVolume = 0
  let cumulativeVolume = 0

  for (let i = 0; i < bars.length; i++) {
    const high = Number(bars[i].high)
    const low = Number(bars[i].low)
    const close = Number(bars[i].close)
    const volume = Number(bars[i].volume) || 1

    const typicalPrice = (high + low + close) / 3
    cumulativeTypicalPriceVolume += typicalPrice * volume
    cumulativeVolume += volume

    const vwap = cumulativeTypicalPriceVolume / cumulativeVolume

    // Estimate standard deviation
    let varianceSum = 0
    for (let j = 0; j <= i; j++) {
      const tp = (Number(bars[j].high) + Number(bars[j].low) + Number(bars[j].close)) / 3
      varianceSum += (Number(bars[j].volume) || 1) * Math.pow(tp - vwap, 2)
    }
    const stdDev = Math.sqrt(varianceSum / cumulativeVolume)

    result.push({
      vwap: Number(vwap.toFixed(3)),
      upperBand1: Number((vwap + stdDev).toFixed(3)),
      lowerBand1: Number((vwap - stdDev).toFixed(3)),
      upperBand2: Number((vwap + 2 * stdDev).toFixed(3)),
      lowerBand2: Number((vwap - 2 * stdDev).toFixed(3))
    })
  }
  return result
}

/**
 * Relative Strength Index (RSI)
 */
export function calculateRSI(bars, period = 14) {
  if (!bars || bars.length <= period) return []
  const rsis = new Array(bars.length).fill(null)

  let gains = 0
  let losses = 0

  for (let i = 1; i <= period; i++) {
    const diff = Number(bars[i].close) - Number(bars[i - 1].close)
    if (diff >= 0) gains += diff
    else losses += Math.abs(diff)
  }

  let avgGain = gains / period
  let avgLoss = losses / period
  rsis[period] = avgLoss === 0 ? 100 : Number((100 - (100 / (1 + avgGain / avgLoss))).toFixed(2))

  for (let i = period + 1; i < bars.length; i++) {
    const diff = Number(bars[i].close) - Number(bars[i - 1].close)
    const currentGain = diff > 0 ? diff : 0
    const currentLoss = diff < 0 ? Math.abs(diff) : 0

    avgGain = (avgGain * (period - 1) + currentGain) / period
    avgLoss = (avgLoss * (period - 1) + currentLoss) / period

    if (avgLoss === 0) {
      rsis[i] = 100
    } else {
      const rs = avgGain / avgLoss
      rsis[i] = Number((100 - (100 / (1 + rs))).toFixed(2))
    }
  }
  return rsis
}

/**
 * On-Balance Volume (OBV)
 */
export function calculateOBV(bars) {
  if (!bars || bars.length === 0) return []
  const obvs = [0]
  let currentObv = 0

  for (let i = 1; i < bars.length; i++) {
    const close = Number(bars[i].close)
    const prevClose = Number(bars[i - 1].close)
    const volume = Number(bars[i].volume) || 0

    if (close > prevClose) {
      currentObv += volume
    } else if (close < prevClose) {
      currentObv -= volume
    }
    obvs.push(currentObv)
  }
  return obvs
}

/**
 * Relative Volume (RVOL)
 * Ratio of current volume to 20-period average volume.
 * RVOL > 1.5 indicates significant market attention / smart money flow.
 */
export function calculateRVOL(bars, currentVolume, period = 20) {
  if (!bars || bars.length < period) return 1.0
  const recentBars = bars.slice(-period)
  const sumVol = recentBars.reduce((acc, b) => acc + (Number(b.volume) || 0), 0)
  const avgVol = sumVol / period
  if (avgVol <= 0) return 1.0
  return Number((currentVolume / avgVol).toFixed(2))
}

/**
 * Chaikin Money Flow (CMF)
 * Measures accumulation vs distribution over a period.
 * CMF > 0 indicates buying pressure; CMF < 0 indicates selling pressure.
 */
export function calculateCMF(bars, period = 20) {
  if (!bars || bars.length < period) return 0
  const recentBars = bars.slice(-period)
  let sumMfv = 0
  let sumVol = 0

  for (const bar of recentBars) {
    const high = Number(bar.high)
    const low = Number(bar.low)
    const close = Number(bar.close)
    const volume = Number(bar.volume) || 0

    const range = high - low
    if (range > 0) {
      const clv = ((close - low) - (high - close)) / range
      sumMfv += clv * volume
      sumVol += volume
    }
  }

  if (sumVol === 0) return 0
  return Number((sumMfv / sumVol).toFixed(3))
}

/**
 * Order Flow Imbalance (OFI) & Net Executed Flow Estimation
 * Distinguishes buyer-initiated volume from seller-initiated volume using Close Location Value
 * and tick direction.
 */
export function calculateOrderFlow(bars) {
  if (!bars || bars.length === 0) return { buyerVolume: 0, sellerVolume: 0, netFlow: 0, flowRatio: 1.0 }
  const recentBars = bars.slice(-5) // Last 5 sessions
  let totalBuyVol = 0
  let totalSellVol = 0

  for (const bar of recentBars) {
    const high = Number(bar.high)
    const low = Number(bar.low)
    const close = Number(bar.close)
    const open = Number(bar.open)
    const volume = Number(bar.volume) || 0

    const range = Math.max(high - low, 0.001)
    // Close location value (-1 to +1)
    const clv = ((close - low) - (high - close)) / range
    // Normalize to 0 (all sellers) to 1 (all buyers)
    const buyFraction = Math.max(0, Math.min(1, (clv + 1) / 2))

    // Incorporate candle body direction
    const bodyAdjustment = close >= open ? 0.05 : -0.05
    const adjustedBuyRatio = Math.max(0.1, Math.min(0.9, buyFraction + bodyAdjustment))

    const buyVol = volume * adjustedBuyRatio
    const sellVol = volume * (1 - adjustedBuyRatio)

    totalBuyVol += buyVol
    totalSellVol += sellVol
  }

  const totalVol = totalBuyVol + totalSellVol
  const netFlow = totalBuyVol - totalSellVol
  const flowRatio = totalSellVol > 0 ? Number((totalBuyVol / totalSellVol).toFixed(2)) : 2.0

  return {
    buyerVolume: Math.round(totalBuyVol),
    sellerVolume: Math.round(totalSellVol),
    netFlow: Math.round(netFlow),
    flowRatio,
    netFlowPercent: totalVol > 0 ? Number(((netFlow / totalVol) * 100).toFixed(1)) : 0
  }
}

/**
 * Structural Support & Resistance levels detection
 * Identifies fractal swing highs and swing lows.
 */
export function calculateSupportResistance(bars, lookback = 30) {
  if (!bars || bars.length < 5) return { supports: [], resistances: [] }
  const recent = bars.slice(-lookback)
  const supports = []
  const resistances = []

  for (let i = 2; i < recent.length - 2; i++) {
    const prev2 = recent[i - 2]
    const prev1 = recent[i - 1]
    const curr = recent[i]
    const next1 = recent[i + 1]
    const next2 = recent[i + 2]

    // Swing Low (Support)
    if (
      curr.low <= prev1.low &&
      curr.low <= prev2.low &&
      curr.low <= next1.low &&
      curr.low <= next2.low
    ) {
      supports.push(Number(curr.low))
    }

    // Swing High (Resistance)
    if (
      curr.high >= prev1.high &&
      curr.high >= prev2.high &&
      curr.high >= next1.high &&
      curr.high >= next2.high
    ) {
      resistances.push(Number(curr.high))
    }
  }

  // Filter out close duplicates (within 1%)
  const cleanLevels = (levels) => {
    const sorted = [...levels].sort((a, b) => a - b)
    const filtered = []
    for (const lvl of sorted) {
      if (filtered.length === 0) {
        filtered.push(lvl)
      } else {
        const last = filtered[filtered.length - 1]
        if (Math.abs(lvl - last) / last > 0.012) {
          filtered.push(lvl)
        }
      }
    }
    return filtered
  }

  return {
    supports: cleanLevels(supports),
    resistances: cleanLevels(resistances)
  }
}
