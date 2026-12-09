/**
 * EGX RADAR — Core 4-Decision Engine
 * Outputs ONLY: BUY, SELL, HOLD, WAIT.
 * Strict quantitative thresholds: Lack of confirmed edge = WAIT.
 * Zero emotional recommendations.
 */

import { calculateEMA, calculateATR, calculateVWAP, calculateRSI, calculateSupportResistance } from './indicators.js'
import { analyzeSmartMoneyFlow } from './wyckoff.js'
import { detectGaps } from './gaps.js'

export function evaluateStockDecision(stockData, heldPosition = null) {
  const { symbol, nameAr, bars, intradayTrades } = stockData

  if (!bars || bars.length < 25) {
    return {
      symbol,
      nameAr,
      decision: 'WAIT',
      decisionAr: 'انتظار (WAIT)',
      confidencePercent: 0,
      reasonsAr: ['البيانات التاريخية المتوفرة غير كافية لحساب المؤشرات الكمية بدقة.'],
      entryPrice: null,
      target1: null,
      target2: null,
      stopLoss: null,
      invalidationLevel: null,
      riskRewardRatio: null,
      smartMoney: null,
      heldStatus: null
    }
  }

  const currentBar = bars[bars.length - 1]
  const currentPrice = Number(currentBar.close)
  const prevBar = bars[bars.length - 2]
  const prevPrice = Number(prevBar.close)

  // Technical Calculations
  const ema20 = calculateEMA(bars, 20)
  const ema50 = calculateEMA(bars, Math.min(50, Math.floor(bars.length * 0.9)))
  const atrs = calculateATR(bars, 14)
  const rsis = calculateRSI(bars, 14)
  const vwaps = calculateVWAP(bars)
  const sr = calculateSupportResistance(bars, 40)
  const smartMoney = analyzeSmartMoneyFlow(bars, intradayTrades)
  const gaps = detectGaps(bars)

  const currentEma20 = ema20[ema20.length - 1] || currentPrice
  const currentEma50 = ema50[ema50.length - 1] || currentEma20
  const currentAtr = atrs[atrs.length - 1] || (currentPrice * 0.02)
  const currentRsi = rsis[rsis.length - 1] || 50
  const currentVWAP = vwaps[vwaps.length - 1]?.vwap || currentPrice

  // Nearest supports and resistances
  const lowerSupports = sr.supports.filter(s => s < currentPrice).sort((a, b) => b - a)
  const upperResistances = sr.resistances.filter(r => r > currentPrice).sort((a, b) => a - b)

  const nearestSupport = lowerSupports[0] || Number((currentPrice - 1.5 * currentAtr).toFixed(2))
  const rawResistance = upperResistances[0] || Number((currentPrice + 2.5 * currentAtr).toFixed(2))

  // Unfilled gaps nearby
  const openBearishGaps = gaps.filter(g => g.direction === 'BEARISH' && g.status !== 'CLOSED')
  const openBullishGaps = gaps.filter(g => g.direction === 'BULLISH' && g.status !== 'CLOSED')

  // Downward trend / Falling knife check:
  const isFallingSharply = (
    currentPrice < currentEma20 &&
    (currentPrice < prevPrice || currentEma20 <= currentEma50) &&
    (smartMoney.distributionScore >= 55 || currentPrice < prevPrice)
  )

  // ─────────────────────────────────────────────────────────────
  // 1. IF POSITION IS CURRENTLY HELD IN PORTFOLIO:
  // ─────────────────────────────────────────────────────────────
  if (heldPosition) {
    const entryPrice = heldPosition.entryPrice
    const pnlPercent = ((currentPrice - entryPrice) / entryPrice) * 100
    const trailingStop = heldPosition.trailingStop || heldPosition.stopLoss || Number((entryPrice - 1.5 * currentAtr).toFixed(2))

    const sellReasons = []
    let sellScore = 0

    // Condition A: Stop Loss or Trailing Stop breached
    if (currentPrice <= trailingStop) {
      sellScore += 45
      sellReasons.push(`كسر مستوى وقف الخسارة / وقف الأرباح المتحرك المحدد عند ${trailingStop} جنيه.`)
    }

    // Condition B: High-volume distribution / Breakdown
    if (smartMoney.isDistributing && smartMoney.distributionScore >= 75) {
      sellScore += 35
      sellReasons.push(`ظهور علامات تصريف مؤسسي واضحة (درجة التصريف ${smartMoney.distributionScore}/100) وتدفق سيولة خارجة.`)
    }

    // Condition C: Structural support breakdown below VWAP & EMA20
    if (currentPrice < currentVWAP && currentPrice < currentEma20 && prevPrice > currentPrice) {
      sellScore += 20
      sellReasons.push(`كسر متوسط السعر المرجح بالسيولة (VWAP = ${currentVWAP}) ومتوسط 20 يومًا، وفشل الارتداد.`)
    }

    // Condition D: Overhead bearish gap rejection
    if (openBearishGaps.length > 0 && Math.abs(currentPrice - openBearishGaps[0].lowerBound) / currentPrice < 0.015 && currentPrice < prevPrice) {
      sellScore += 15
      sellReasons.push(`اصطدام بمقاومة فجوة هابطة عند ${openBearishGaps[0].lowerBound} جنيه وظهور عروض بيعية كثيفة.`)
    }

    // Check for exit
    if (sellScore >= 55) {
      return {
        symbol,
        nameAr,
        decision: 'SELL',
        decisionAr: 'خروج (SELL)',
        confidencePercent: Math.min(95, 60 + Math.round(sellScore * 0.35)),
        exitPrice: currentPrice,
        invalidationLevel: Number((currentPrice + 1.2 * currentAtr).toFixed(2)),
        reasonsAr: sellReasons,
        heldStatus: {
          entryPrice,
          pnlPercent: Number(pnlPercent.toFixed(2)),
          action: 'تفعيل أمر البيع لحماية رأس المال وجني الأرباح المتبقية'
        },
        nearestSupport,
        nearestResistance: rawResistance,
        smartMoney,
        gaps: gaps.slice(0, 3)
      }
    }

    // Otherwise evaluate HOLD vs WAIT
    const holdReasons = []
    let holdQuality = 60

    if (currentPrice > currentVWAP) {
      holdQuality += 15
      holdReasons.push(`السعر يتداول أعلى VWAP (${currentVWAP}) مما يؤكد استمرار تحكم المشترين.`)
    }
    if (smartMoney.accumulationScore > 60) {
      holdQuality += 15
      holdReasons.push(`تدفق السيولة إيجابي ومؤشر التجميع عند ${smartMoney.accumulationScore}/100.`)
    }
    if (currentPrice > currentEma20) {
      holdQuality += 10
      holdReasons.push('المسار الصاعد للموجة محمي أعلى متوسط EMA 20.')
    }
    if (pnlPercent > 3.0) {
      holdReasons.push(`المركز يحقق أرباحًا جارية بنسبة +${pnlPercent.toFixed(1)}% دون ظهور إشارات خروج.`)
    }

    const target1 = Number(Math.max(rawResistance, currentPrice + 2.0 * currentAtr).toFixed(2))
    const target2 = Number((target1 + 1.8 * currentAtr).toFixed(2))

    return {
      symbol,
      nameAr,
      decision: 'HOLD',
      decisionAr: 'احتفاظ (HOLD)',
      confidencePercent: Math.min(92, holdQuality),
      target1,
      target2,
      stopLoss: Math.max(trailingStop, Number((currentPrice - 1.5 * currentAtr).toFixed(2))),
      invalidationLevel: trailingStop,
      reasonsAr: holdReasons.length ? holdReasons : ['استقرار السعر داخل النطاق الآمن دون تحقق شروط الخروج.'],
      heldStatus: {
        entryPrice,
        pnlPercent: Number(pnlPercent.toFixed(2)),
        action: 'استمرار الاحتفاظ بالمركز مع مراقبة المستهدفات'
      },
      nearestSupport,
      nearestResistance: rawResistance,
      smartMoney,
      gaps: gaps.slice(0, 3)
    }
  }

  // ─────────────────────────────────────────────────────────────
  // 2. EVALUATING NEW ENTRIES (BUY vs WAIT):
  // ─────────────────────────────────────────────────────────────

  // Rule 1: Never buy falling knives!
  if (isFallingSharply) {
    return {
      symbol,
      nameAr,
      decision: 'WAIT',
      decisionAr: 'انتظار (WAIT)',
      confidencePercent: 88,
      reasonsAr: [
        'السهم في مسار هابط نشط ومستمر (لا نشتري السكاكين الساقطة).',
        `ضغط بيعي متواصل (درجة التصريف ${smartMoney.distributionScore}/100) وتداول دون متوسط 20 يومًا.`
      ],
      nearestSupport,
      nearestResistance: rawResistance,
      smartMoney,
      gaps: gaps.slice(0, 3)
    }
  }

  // Calculate Potential Trade Setup with Real Risk-to-Reward Model
  const potentialEntry = currentPrice
  // Stop Loss is placed tightly at recent swing support or 1.2x ATR
  const proposedStopLoss = Number(Math.max(nearestSupport * 0.992, currentPrice - 1.3 * currentAtr).toFixed(2))
  const risk = Math.max(0.1, potentialEntry - proposedStopLoss)

  // Target 1 must provide at least 2.0x Risk/Reward or align with structural resistance
  const minRequiredTarget = potentialEntry + risk * 2.1
  const potentialTarget1 = Number(Math.max(rawResistance, minRequiredTarget).toFixed(2))
  const potentialTarget2 = Number((potentialTarget1 + 1.8 * currentAtr).toFixed(2))
  const reward = potentialTarget1 - potentialEntry
  const riskReward = Number((reward / risk).toFixed(2))

  // Confluence Checklist for BUY:
  let buyScore = 0
  const buyReasons = []

  // Checkpoint 1: Smart Money & Wyckoff Accumulation
  if (smartMoney.accumulationScore >= 70) {
    buyScore += 30
    buyReasons.push(`تجميع مؤسسي ملحوظ (مؤشر التجميع ${smartMoney.accumulationScore}/100) مع امتصاص عروض البيع.`)
  } else if (smartMoney.accumulationScore >= 60) {
    buyScore += 18
    buyReasons.push(`تحسن تدريجي في مؤشرات التجميع (${smartMoney.accumulationScore}/100).`)
  }

  // Checkpoint 2: Price Action & VWAP
  if (currentPrice >= currentVWAP && prevPrice <= currentPrice) {
    buyScore += 24
    buyReasons.push(`ثبات السعر أعلى متوسط السعر المرجح بحجم التداول (VWAP = ${currentVWAP}) وتكوين قاع أعلى.`)
  }

  // Checkpoint 3: Volume Confirmation (RVOL)
  if (smartMoney.rvol >= 1.25) {
    buyScore += 22
    buyReasons.push(`ارتفاع حجم التداول النسبي (${smartMoney.rvol}x مقارنة بمتوسط 20 جلسة) يؤكد دخول سيولة حقيقية.`)
  } else if (smartMoney.rvol >= 1.05) {
    buyScore += 12
  }

  // Checkpoint 4: Favorable Risk-to-Reward Ratio (≥ 2.0:1)
  if (riskReward >= 2.0) {
    buyScore += 20
    buyReasons.push(`نسبة عائد إلى مخاطرة ممتازة (${riskReward}:1) تفوق الحد الأدنى المطلوب 2:1.`)
  } else {
    buyScore -= 20
  }

  // Checkpoint 5: RSI Momentum
  if (currentRsi >= 40 && currentRsi <= 70) {
    buyScore += 10
    buyReasons.push(`مؤشر القوة النسبية (RSI = ${currentRsi}) في النطاق الصحي لانطلاق الموجة.`)
  }

  // High Precision Quality Filter: Must reach >= 75 points to trigger BUY!
  if (buyScore >= 74 && riskReward >= 2.0 && !smartMoney.isDistributing) {
    return {
      symbol,
      nameAr,
      decision: 'BUY',
      decisionAr: 'شراء (BUY)',
      confidencePercent: Math.min(94, Math.round(buyScore)),
      entryPrice: potentialEntry,
      target1: potentialTarget1,
      target2: potentialTarget2,
      stopLoss: proposedStopLoss,
      invalidationLevel: proposedStopLoss,
      riskRewardRatio: riskReward,
      reasonsAr: buyReasons,
      nearestSupport,
      nearestResistance: rawResistance,
      smartMoney,
      gaps: gaps.slice(0, 3)
    }
  }

  // Default: WAIT
  const waitReasons = []
  if (riskReward < 2.0) {
    waitReasons.push(`نسبة العائد إلى المخاطرة غير كافية حالياً (${riskReward}:1) مقارنة بمستوى وقف الخسارة ${proposedStopLoss}.`)
  }
  if (smartMoney.accumulationScore < 60) {
    waitReasons.push(`غياب الأدلة القاطعة على التجميع المؤسسي (درجة التجميع ${smartMoney.accumulationScore}/100).`)
  }
  if (smartMoney.rvol < 1.0) {
    waitReasons.push(`ضعف السيولة النسبية (${smartMoney.rvol}x) وعدم كفاية النشاط التنفيذي.`)
  }
  if (waitReasons.length === 0) {
    waitReasons.push('شروط الدخول لم تكتمل بنسبة ثقة عالية، ووفق قواعد النظام: عدم وجود فرصة مؤكدة يعني WAIT.')
  }

  return {
    symbol,
    nameAr,
    decision: 'WAIT',
    decisionAr: 'انتظار (WAIT)',
    confidencePercent: 75,
    reasonsAr: waitReasons,
    nearestSupport,
    nearestResistance: rawResistance,
    smartMoney,
    gaps: gaps.slice(0, 3)
  }
}
