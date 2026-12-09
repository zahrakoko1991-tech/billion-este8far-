/**
 * EGX RADAR — Price Gap Engine (محرّك الفجوات السعرية)
 * Scans, catalogs, and monitors Bullish and Bearish price gaps.
 * Tracks fill status, historical fill probability, and trade decision impact.
 * Never assumes every gap must be filled.
 */

export function detectGaps(bars, minGapPercent = 0.8) {
  if (!bars || bars.length < 2) return []
  const gaps = []

  for (let i = 1; i < bars.length; i++) {
    const prev = bars[i - 1]
    const curr = bars[i]

    const prevHigh = Number(prev.high)
    const prevLow = Number(prev.low)
    const currHigh = Number(curr.high)
    const currLow = Number(curr.low)
    const currClose = Number(curr.close)
    const prevClose = Number(prev.close)

    // 1. Bullish Gap (فجوة صاعدة): Today's Low > Yesterday's High
    if (currLow > prevHigh) {
      const gapSize = currLow - prevHigh
      const gapPercent = (gapSize / prevClose) * 100

      if (gapPercent >= minGapPercent) {
        // Classify gap type based on volume & context
        const vol = Number(curr.volume) || 1
        const prevVol = Number(prev.volume) || 1
        const rvol = prevVol > 0 ? vol / prevVol : 1.0

        let type = 'COMMON'
        let typeAr = 'فجوة عادية'
        let fillProb = 78

        if (rvol >= 1.7 && gapPercent >= 2.0) {
          type = 'BREAKAWAY'
          typeAr = 'فجوة اختراق قوية (Breakaway)'
          fillProb = 32 // Low probability of immediate fill
        } else if (rvol >= 1.2 && gapPercent >= 1.5) {
          type = 'RUNAWAY'
          typeAr = 'فجوة استمرار تسارع (Runaway)'
          fillProb = 48
        } else if (currClose < (currHigh + currLow) / 2) {
          type = 'EXHAUSTION'
          typeAr = 'فجوة إنهاك محتملة (Exhaustion)'
          fillProb = 85
        }

        gaps.push({
          id: `gap-bull-${curr.date || i}`,
          date: curr.date || `Bar-${i}`,
          barIndex: i,
          direction: 'BULLISH',
          directionAr: 'فجوة صاعدة (تعتبر دعمًا ديناميكيًا)',
          type,
          typeAr,
          lowerBound: Number(prevHigh.toFixed(2)),
          upperBound: Number(currLow.toFixed(2)),
          gapSizeEGP: Number(gapSize.toFixed(2)),
          gapSizePercent: Number(gapPercent.toFixed(2)),
          fillProb,
          status: 'OPEN',
          statusAr: 'مفتوحة لم تُغلق',
          testedCount: 0
        })
      }
    }

    // 2. Bearish Gap (فجوة هابطة): Today's High < Yesterday's Low
    else if (currHigh < prevLow) {
      const gapSize = prevLow - currHigh
      const gapPercent = (gapSize / prevClose) * 100

      if (gapPercent >= minGapPercent) {
        const vol = Number(curr.volume) || 1
        const prevVol = Number(prev.volume) || 1
        const rvol = prevVol > 0 ? vol / prevVol : 1.0

        let type = 'COMMON'
        let typeAr = 'فجوة عادية'
        let fillProb = 75

        if (rvol >= 1.7 && gapPercent >= 2.0) {
          type = 'BREAKAWAY'
          typeAr = 'فجوة كسر هابط عنيف (Breakaway)'
          fillProb = 35
        } else if (rvol >= 1.2 && gapPercent >= 1.5) {
          type = 'RUNAWAY'
          typeAr = 'فجوة استمرار هبوط (Runaway)'
          fillProb = 52
        } else if (currClose > (currHigh + currLow) / 2) {
          type = 'EXHAUSTION'
          typeAr = 'فجوة إنهاك بيعي (Exhaustion)'
          fillProb = 84
        }

        gaps.push({
          id: `gap-bear-${curr.date || i}`,
          date: curr.date || `Bar-${i}`,
          barIndex: i,
          direction: 'BEARISH',
          directionAr: 'فجوة هابطة (تعتبر مقاومة ثقيلة)',
          type,
          typeAr,
          lowerBound: Number(currHigh.toFixed(2)),
          upperBound: Number(prevLow.toFixed(2)),
          gapSizeEGP: Number(gapSize.toFixed(2)),
          gapSizePercent: Number(gapPercent.toFixed(2)),
          fillProb,
          status: 'OPEN',
          statusAr: 'مفتوحة لم تُغلق',
          testedCount: 0
        })
      }
    }
  }

  // Second pass: Track how subsequent bars interact with open gaps
  const currentPrice = Number(bars[bars.length - 1].close)

  for (const gap of gaps) {
    let isFullyClosed = false
    let isPartiallyFilled = false

    for (let j = gap.barIndex + 1; j < bars.length; j++) {
      const checkHigh = Number(bars[j].high)
      const checkLow = Number(bars[j].low)

      if (gap.direction === 'BULLISH') {
        // Bullish gap is filled when price dips down to or below prevHigh (lowerBound)
        if (checkLow <= gap.lowerBound) {
          isFullyClosed = true
          break
        } else if (checkLow < gap.upperBound) {
          isPartiallyFilled = true
          gap.testedCount++
        }
      } else {
        // Bearish gap is filled when price rises up to or above prevLow (upperBound)
        if (checkHigh >= gap.upperBound) {
          isFullyClosed = true
          break
        } else if (checkHigh > gap.lowerBound) {
          isPartiallyFilled = true
          gap.testedCount++
        }
      }
    }

    if (isFullyClosed) {
      gap.status = 'CLOSED'
      gap.statusAr = 'أُغلقت بالكامل'
    } else if (isPartiallyFilled) {
      gap.status = 'PARTIAL'
      gap.statusAr = 'أُغلقت جزئيًا'
    } else {
      gap.status = 'OPEN'
      gap.statusAr = 'مفتوحة (قائمة)'
    }

    // Distance to current price
    if (gap.direction === 'BULLISH') {
      gap.distancePercent = Number((((currentPrice - gap.upperBound) / currentPrice) * 100).toFixed(2))
    } else {
      gap.distancePercent = Number((((gap.lowerBound - currentPrice) / currentPrice) * 100).toFixed(2))
    }

    // Trading impact rationale
    if (gap.status !== 'CLOSED') {
      if (gap.direction === 'BULLISH') {
        gap.impactAr = `فجوة دعم صاعدة عند ${gap.lowerBound} - ${gap.upperBound} جنيه. توفر منطقة ارتداد وحماية لوقف الخسارة.`
      } else {
        gap.impactAr = `فجوة مقاومة هابطة عند ${gap.lowerBound} - ${gap.upperBound} جنيه. تمثل هدف إغلاق ومقاومة شرسة عند الارتداد.`
      }
    } else {
      gap.impactAr = 'تم إغلاق الفجوة وتوازن قوى العرض والطلب عندها تاريخيًا.'
    }
  }

  // Return open/partial gaps first, sorted by proximity to current price
  return gaps.sort((a, b) => {
    if (a.status !== 'CLOSED' && b.status === 'CLOSED') return -1
    if (a.status === 'CLOSED' && b.status !== 'CLOSED') return 1
    return Math.abs(a.distancePercent || 0) - Math.abs(b.distancePercent || 0)
  })
}
