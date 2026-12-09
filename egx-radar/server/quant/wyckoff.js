/**
 * EGX RADAR — Wyckoff & Smart Money Flow Engine
 * Detects institutional accumulation, distribution, absorption, and supply/demand imbalances.
 * Strictly adheres to Volume Price Analysis (VPA) principles without fabricating entity identities.
 */

import { calculateVWAP, calculateOBV, calculateCMF, calculateRVOL, calculateOrderFlow } from './indicators.js'

export function analyzeSmartMoneyFlow(bars, intradayTrades = []) {
  if (!bars || bars.length < 10) {
    return {
      phase: 'CONSOLIDATION',
      phaseNameAr: 'تذبذب وتماسك عرضي',
      accumulationScore: 50,
      distributionScore: 50,
      rvol: 1.0,
      cmf: 0,
      netFlowEGP: 0,
      blockTradeCount: 0,
      blockTradeEGP: 0,
      vsaPatternAr: 'بيانات غير كافية',
      vwapStatus: 'NEUTRAL',
      isAbsorbingSupply: false,
      isDistributing: false,
      flowSummaryAr: 'تدفقات طبيعية دون نشاط استثنائي'
    }
  }

  const currentBar = bars[bars.length - 1]
  const prevBar = bars[bars.length - 2]
  const prev2Bar = bars[bars.length - 3] || prevBar

  // Indicators
  const rvol = calculateRVOL(bars, currentBar.volume, 20)
  const cmf = calculateCMF(bars, 20)
  const vwaps = calculateVWAP(bars)
  const currentVWAP = vwaps[vwaps.length - 1]?.vwap || currentBar.close
  const orderFlow = calculateOrderFlow(bars)

  const currentTurnover = (Number(currentBar.close) * Number(currentBar.volume))

  // Estimate block trades from trade ticks if provided, or from statistical volume clustering
  let blockTradeCount = 0
  let blockTradeEGP = 0

  if (intradayTrades && intradayTrades.length > 0) {
    const avgTradeValue = intradayTrades.reduce((acc, t) => acc + (t.price * t.volume), 0) / intradayTrades.length
    const blockThreshold = Math.max(avgTradeValue * 4, 500000) // 500,000 EGP or 4x average
    for (const trade of intradayTrades) {
      const val = trade.price * trade.volume
      if (val >= blockThreshold) {
        blockTradeCount++
        blockTradeEGP += val
      }
    }
  } else {
    // Statistical estimate: in EGX high-turnover sessions, block trades correlate with high RVOL spikes
    if (rvol > 1.8 && currentTurnover > 15000000) {
      blockTradeCount = Math.round(rvol * 3)
      blockTradeEGP = Math.round(currentTurnover * 0.35)
    } else if (rvol > 1.3 && currentTurnover > 8000000) {
      blockTradeCount = Math.round(rvol * 2)
      blockTradeEGP = Math.round(currentTurnover * 0.20)
    }
  }

  // Spread and Wick analysis (Volume Spread Analysis)
  const high = Number(currentBar.high)
  const low = Number(currentBar.low)
  const close = Number(currentBar.close)
  const open = Number(currentBar.open)
  const range = Math.max(high - low, 0.001)
  const body = Math.abs(close - open)
  const lowerWick = Math.min(open, close) - low
  const upperWick = high - Math.max(open, close)
  const lowerWickRatio = lowerWick / range
  const upperWickRatio = upperWick / range

  // Wyckoff accumulation vs distribution scoring
  let accumPoints = 50
  let distribPoints = 50

  // 1. VWAP position: Price above VWAP shows buyer control
  if (close > currentVWAP) {
    accumPoints += 12
    distribPoints -= 12
  } else if (close < currentVWAP) {
    accumPoints -= 12
    distribPoints += 12
  }

  // 2. Chaikin Money Flow: positive = accumulation, negative = distribution
  if (cmf > 0.12) {
    accumPoints += 15
    distribPoints -= 15
  } else if (cmf < -0.12) {
    accumPoints -= 15
    distribPoints += 15
  } else if (cmf > 0) {
    accumPoints += 7
    distribPoints -= 7
  } else {
    accumPoints -= 7
    distribPoints += 7
  }

  // 3. Order Flow Imbalance (CLV + Volume ratio)
  if (orderFlow.flowRatio > 1.35) {
    accumPoints += 15
    distribPoints -= 15
  } else if (orderFlow.flowRatio < 0.75) {
    accumPoints -= 15
    distribPoints += 15
  }

  // 4. Relative Volume & Spread (VSA signatures)
  let vsaPatternAr = 'تداول متوازن'
  let isAbsorbingSupply = false
  let isDistributing = false

  // Spring / Absorption pattern: High RVOL, long lower wick (price rejected lower levels)
  if (rvol >= 1.25 && lowerWickRatio >= 0.40 && close >= open) {
    accumPoints += 20
    isAbsorbingSupply = true
    vsaPatternAr = 'امتصاص بيعي ورفض هبوط (Spring / Absorption) مع ارتداد قوي'
  }
  // Stopping Volume: Heavy volume on red candle but narrow spread or closing in upper half
  else if (rvol >= 1.5 && close < open && (close - low) > (high - close)) {
    accumPoints += 15
    isAbsorbingSupply = true
    vsaPatternAr = 'حجم تداول مرتفع يمتص العروض ويوقف النزيف (Stopping Volume)'
  }
  // Upthrust / Distribution: High volume with long upper wick (failed breakout / selling into strength)
  else if (rvol >= 1.25 && upperWickRatio >= 0.40) {
    distribPoints += 22
    isDistributing = true
    vsaPatternAr = 'ضغط بيعي وتصريف عند القمة (Upthrust / Selling Climax)'
  }
  // Heavy volume breakdown
  else if (rvol >= 1.4 && close < open && (open - close) / range > 0.65) {
    distribPoints += 20
    isDistributing = true
    vsaPatternAr = 'كسر هابط قوي بسيولة بيعية مكثفة'
  }
  // Breakout: High RVOL, wide green body closing near highs
  else if (rvol >= 1.3 && close > open && (close - open) / range > 0.65) {
    accumPoints += 18
    vsaPatternAr = 'اختراق صاعد مؤكد بتدفق سيولة شرائية (Sign of Strength - SOS)'
  }

  // Normalize scores between 0 and 100
  const accumulationScore = Math.max(5, Math.min(95, Math.round(accumPoints)))
  const distributionScore = Math.max(5, Math.min(95, Math.round(distribPoints)))

  // Determine market phase
  let phase = 'CONSOLIDATION'
  let phaseNameAr = 'تذبذب عرضي'

  if (accumulationScore >= 70 && close >= currentVWAP) {
    phase = rvol >= 1.3 ? 'MARKUP' : 'ACCUMULATION'
    phaseNameAr = phase === 'MARKUP' ? 'انطلاق صاعد (Markup)' : 'تجميع مؤسسي هادئ (Accumulation)'
  } else if (distributionScore >= 70 && close <= currentVWAP) {
    phase = rvol >= 1.3 ? 'MARKDOWN' : 'DISTRIBUTION'
    phaseNameAr = phase === 'MARKDOWN' ? 'تصريف حاد وهبوط (Markdown)' : 'تصريف وتوزيع كميات (Distribution)'
  } else if (accumulationScore > distributionScore + 10) {
    phase = 'ACCUMULATION'
    phaseNameAr = 'تجميع أولي'
  } else if (distributionScore > accumulationScore + 10) {
    phase = 'DISTRIBUTION'
    phaseNameAr = 'حذر من تصريف'
  }

  const vwapStatus = close > currentVWAP ? 'BULLISH_ABOVE_VWAP' : 'BEARISH_BELOW_VWAP'

  let flowSummaryAr = ''
  if (accumulationScore >= 75) {
    flowSummaryAr = 'دخول سيولة شرائية مركزة تدعم الصعود، مع امتصاص ملحوظ لعروض البيع'
  } else if (distributionScore >= 75) {
    flowSummaryAr = 'خروج سيولة وتصريف منظم يتطلب الحذر الشديد وعدم المغامرة بالشراء'
  } else {
    flowSummaryAr = 'توازن نسبي بين قوى العرض والطلب دون هيمنة مؤكدة لطرف'
  }

  return {
    phase,
    phaseNameAr,
    accumulationScore,
    distributionScore,
    rvol,
    cmf,
    netFlowEGP: Math.round(currentTurnover * (orderFlow.netFlowPercent / 100)),
    flowRatio: orderFlow.flowRatio,
    blockTradeCount,
    blockTradeEGP,
    vsaPatternAr,
    vwapStatus,
    vwapValue: currentVWAP,
    isAbsorbingSupply,
    isDistributing,
    flowSummaryAr,
    note: 'المعلومات مبنية على تحليل سلوك الأسعار وحجم التداول (VPA) وتدفق الصفقات المنفذة، دون ادعاء هوية سرية للجهات'
  }
}
