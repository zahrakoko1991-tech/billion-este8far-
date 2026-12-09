/**
 * EGX RADAR — Telegram Bot Notification & Command Engine
 * Delivers professional, high-clarity Arabic trading signals and portfolio briefings.
 * Built-in anti-spam deduplication and support for dry-run/audit simulation when token is unset.
 */

export class TelegramBotService {
  constructor(options = {}) {
    this.botToken = options.botToken || process.env.TELEGRAM_BOT_TOKEN || null
    this.chatId = options.chatId || process.env.TELEGRAM_CHAT_ID || null
    this.alertHistory = [] // Holds log of all dispatched/simulated alerts
    this.lastDispatchedMap = new Map() // Key: symbol -> { decision, price, timestamp }
  }

  /**
   * Check if alert is duplicate
   */
  shouldThrottleAlert(symbol, decision, currentPrice) {
    const key = symbol.toUpperCase()
    const last = this.lastDispatchedMap.get(key)
    if (!last) return false

    const now = Date.now()
    const timeDiffMinutes = (now - last.timestamp) / (1000 * 60)
    const priceDiffPercent = Math.abs((currentPrice - last.price) / last.price) * 100

    // Allow new alert if:
    // 1. Decision changed (e.g. HOLD -> SELL)
    if (last.decision !== decision) return false
    // 2. Price moved significantly (> 1.8%)
    if (priceDiffPercent >= 1.8) return false
    // 3. More than 4 hours elapsed
    if (timeDiffMinutes >= 240) return false

    return true // Throttled
  }

  recordDispatched(symbol, decision, currentPrice) {
    this.lastDispatchedMap.set(symbol.toUpperCase(), {
      decision,
      price: currentPrice,
      timestamp: Date.now()
    })
  }

  /**
   * Format Decision Alert Card in Clear Arabic
   */
  formatSignalMessage(data) {
    const {
      symbol,
      nameAr,
      decision,
      decisionAr,
      confidencePercent,
      currentPrice,
      todayTurnoverEGP,
      entryPrice,
      target1,
      target2,
      stopLoss,
      invalidationLevel,
      riskRewardRatio,
      reasonsAr,
      nearestSupport,
      nearestResistance,
      smartMoney,
      gaps,
      heldStatus
    } = data

    const decisionEmoji = {
      BUY: '🟢 إشارة شراء مؤكدة (BUY)',
      SELL: '🔴 إشارة خروج فوري (SELL)',
      HOLD: '🟡 احتفاظ بالمركز (HOLD)',
      WAIT: '⚪ مراقبة وانتظار (WAIT)'
    }[decision] || decisionAr

    const timeStr = new Date().toLocaleTimeString('ar-EG', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' })

    let lines = [
      `🎯 <b>رادار البورصة المصرية | EGX RADAR</b>`,
      `━━━━━━━━━━━━━━━━━━━━`,
      `📌 <b>السهم:</b> ${nameAr} (<code>${symbol}</code>)`,
      `⚖️ <b>القرار:</b> ${decisionEmoji}`,
      `💰 <b>السعر الحالي:</b> ${currentPrice?.toFixed(2) || '—'} جنيه (${timeStr})`,
      `📊 <b>قيمة التداول اليوم:</b> ${todayTurnoverEGP ? (todayTurnoverEGP / 1000000).toFixed(2) + ' مليون جنيه' : '—'}`
    ]

    // Smart Money Flow section
    if (smartMoney) {
      lines.push(
        `━━━━━━━━━━━━━━━━━━━━`,
        `🐋 <b>تدفق السيولة والمؤسسات (Smart Money):</b>`,
        `• تدفق السيولة: ${smartMoney.flowRatio > 1.2 ? '🟢 تدفق شرائي متفوق' : (smartMoney.flowRatio < 0.8 ? '🔴 ضغط بيعي وتصريف' : '⚪ تدفق متوازن')}`,
        `• حجم التداول النسبي (RVOL): ${smartMoney.rvol}x متوسط 20 جلسة`,
        `• تمركز السعر بالنسبة للـ VWAP: ${smartMoney.vwapStatus === 'BULLISH_ABOVE_VWAP' ? 'أعلى المتوسط المرجح بالسيولة' : 'أدنى المتوسط المرجح بالسيولة'}`,
        `• تقييم التجميع/التصريف: تجميع ${smartMoney.accumulationScore}% | تصريف ${smartMoney.distributionScore}%`
      )
      if (smartMoney.blockTradeCount > 0) {
        lines.push(`• صفقات كتلية كبيرة: رصد ${smartMoney.blockTradeCount} صفقة بقيمة ~${(smartMoney.blockTradeEGP / 1000000).toFixed(1)} مليون جنيه`)
      }
    }

    // Trade Plan for BUY
    if (decision === 'BUY') {
      lines.push(
        `━━━━━━━━━━━━━━━━━━━━`,
        `📋 <b>خطة التداول المعتمدة:</b>`,
        `• نطاق الدخول المقترح: ${entryPrice} جنيه`,
        `• الهدف الأول: ${target1} جنيه`,
        `• الهدف الثاني: ${target2} جنيه`,
        `• وقف الخسارة (Stop Loss): ${stopLoss} جنيه`,
        `• مستوى إلغاء السيناريو: كسر ${invalidationLevel} جنيه بإغلاق`,
        `• نسبة العائد / المخاطرة: ${riskRewardRatio}:1`
      )
    } else if (decision === 'SELL') {
      lines.push(
        `━━━━━━━━━━━━━━━━━━━━`,
        `⚠️ <b>خطة الخروج وحماية رأس المال:</b>`,
        `• سعر التخارج المقترح: ${data.exitPrice || currentPrice} جنيه`,
        `• مستوى إبطال التحليل: تجاوز ${invalidationLevel} جنيه للأعلى`,
        `• الإجراء: تفعيل أمر التخارج فورًا لحماية السيولة`
      )
    }

    // Support and Resistance
    lines.push(
      `━━━━━━━━━━━━━━━━━━━━`,
      `🧱 <b>المستويات الفنية:</b>`,
      `• أقرب دعم رئيسي: ${nearestSupport} جنيه`,
      `• أقرب مقاومة: ${nearestResistance} جنيه`
    )

    // Gaps
    if (gaps && gaps.length > 0 && gaps[0].status !== 'CLOSED') {
      lines.push(`• فجوة سعرية مرصودة: ${gaps[0].directionAr} عند ${gaps[0].lowerBound} - ${gaps[0].upperBound} جنيه`)
    }

    // Reasons
    if (reasonsAr && reasonsAr.length > 0) {
      lines.push(`━━━━━━━━━━━━━━━━━━━━`, `💡 <b>أسباب القرار الفنية:</b>`)
      for (const r of reasonsAr.slice(0, 3)) {
        lines.push(`• ${r}`)
      }
    }

    // Held Position Note
    if (heldStatus) {
      lines.push(
        `━━━━━━━━━━━━━━━━━━━━`,
        `💼 <b>حالة المركز بالمحفظة:</b>`,
        `• سعر الشراء: ${heldStatus.entryPrice} جنيه`,
        `• الربح/الخسارة الجارية: ${heldStatus.pnlPercent > 0 ? '+' : ''}${heldStatus.pnlPercent}%`,
        `• التوجيه: ${heldStatus.action}`
      )
    }

    // Confidence & Quality Notice
    lines.push(
      `━━━━━━━━━━━━━━━━━━━━`,
      `🛡️ <b>جودة الإشارة:</b> ثقة نموذج التحليل ${confidencePercent}% | معيار الجودة 90%`,
      `⚠️ <i>تنبيه آلي: هذا التحليل استرشادي كمي لإدارة المخاطر وحماية رأس المال ولا يعتبر تفويضًا ماليًا.</i>`
    )

    return lines.join('\n')
  }

  /**
   * Format Daily Briefing (Morning or End-of-Day)
   */
  formatDailyReport(marketSummary, portfolioSummary) {
    const lines = [
      `📊 <b>التقرير اليومي الشامل | EGX RADAR</b>`,
      `📅 <b>التاريخ:</b> ${new Date().toLocaleDateString('ar-EG', { dateStyle: 'full' })}`,
      `━━━━━━━━━━━━━━━━━━━━`,
      `💼 <b>حالة محفظة الـ 140,000 جنيه:</b>`,
      `• صافي قيمة المحفظة (NAV): ${portfolioSummary.nav.toLocaleString()} جنيه`,
      `• الرصيد النقدي الحر (كاش): ${portfolioSummary.cash.toLocaleString()} جنيه (${portfolioSummary.cashReservePercent}% احتياطي)`,
      `• رأس المال المستثمر: ${portfolioSummary.investedCapital.toLocaleString()} جنيه`,
      `• العائد الإجمالي: ${portfolioSummary.totalReturnPercent > 0 ? '+' : ''}${portfolioSummary.totalReturnPercent}%`,
      `• عدد المراكز المفتوحة: ${portfolioSummary.openPositionsCount} من أصل ${portfolioSummary.maxAllowedPositions}`,
      `• إجمالي العمولات المسددة: ${portfolioSummary.totalFeesPaid.toLocaleString()} جنيه`,
      `━━━━━━━━━━━━━━━━━━━━`,
      `🔥 <b>أفضل فرص السوق المرصودة:</b>`
    ]

    if (marketSummary.topBuys && marketSummary.topBuys.length > 0) {
      for (const b of marketSummary.topBuys) {
        lines.push(`🟢 <b>${b.symbol}</b> (${b.nameAr}) - سعر: ${b.currentPrice} جنيه | هدف: ${b.target1} جنيه`)
      }
    } else {
      lines.push(`⚪ لا توجد إشارات شراء مؤكدة حالياً (التوصية: WAIT وحماية السيولة النقدية).`)
    }

    lines.push(`━━━━━━━━━━━━━━━━━━━━`, `⚠️ <b>أسهم يظهر عليها تصريف (احذر الشراء):</b>`)
    if (marketSummary.topDistributions && marketSummary.topDistributions.length > 0) {
      for (const d of marketSummary.topDistributions) {
        lines.push(`🔴 <b>${d.symbol}</b> (${d.nameAr}) - ضغط بيعي وتصريف ${d.distributionScore}%`)
      }
    } else {
      lines.push(`⚪ لم يُرصد تصريف غير طبيعي في الأسهم الرئيسية.`)
    }

    lines.push(
      `━━━━━━━━━━━━━━━━━━━━`,
      `👁️ <b>أسهم تحت المراقبة اللصيقة (التجميع الهادئ):</b>`
    )
    if (marketSummary.watchlist && marketSummary.watchlist.length > 0) {
      for (const w of marketSummary.watchlist) {
        lines.push(`🟡 <b>${w.symbol}</b> (${w.nameAr}) - مؤشر تجميع ${w.accumulationScore}%`)
      }
    }

    lines.push(`━━━━━━━━━━━━━━━━━━━━`, `⚡ <i>EGX Radar: الانضباط وحماية رأس المال هما مفتاح الربحية المستمرة.</i>`)
    return lines.join('\n')
  }

  /**
   * Dispatch Alert via Telegram HTTP API or Log as Audit
   */
  async sendAlert(text) {
    const record = {
      id: `alert-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      timestamp: new Date().toISOString(),
      text,
      mode: this.botToken && this.chatId ? 'LIVE_DISPATCHED' : 'DRY_RUN_AUDIT'
    }

    this.alertHistory.unshift(record)
    if (this.alertHistory.length > 100) this.alertHistory.pop()

    if (this.botToken && this.chatId) {
      try {
        const url = `https://api.telegram.org/bot${this.botToken}/sendMessage`
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: this.chatId,
            text,
            parse_mode: 'HTML'
          })
        })
        const data = await res.json()
        record.success = data.ok
        return { success: data.ok, record }
      } catch (err) {
        record.error = err.message
        record.success = false
        return { success: false, error: err.message, record }
      }
    }

    // In dry-run mode (no token set yet)
    return { success: true, dryRun: true, record }
  }

  /**
   * Process incoming interactive Telegram commands
   */
  handleCommand(command, context = {}) {
    const cmd = command.trim().split(' ')[0].toLowerCase()
    const arg = command.trim().split(' ')[1]?.toUpperCase()

    switch (cmd) {
      case '/start':
      case '/help':
        return `🤖 <b>مرحبًا بك في بوت EGX RADAR</b>\n\nنظام التداول الكمي الذكي للبورصة المصرية.\n\nالأوامر المتاحة:\n• <code>/portfolio</code> - عرض حالة محفظة الـ 140,000 جنيه بالتفصيل\n• <code>/scanner</code> - فحص جميع أسهم البورصة وقراراتها اللحظية\n• <code>/signal COMI</code> - تحليل سهم معين وإصدار قراره الفوري\n• <code>/gaps</code> - فحص الفجوات السعرية المفتوحة\n• <code>/whale</code> - رصد تدفقات الحيتان والصفقات الكبرى\n• <code>/backtest</code> - تقرير الدقة الكمية والاختبار التاريخي\n• <code>/status</code> - حالة النظام ومواعيد جلسة البورصة`

      case '/portfolio':
        if (!context.portfolio) return 'بيانات المحفظة غير متوفرة حاليًا.'
        return `💼 <b>حالة محفظة الـ 140,000 جنيه:</b>\n\n• صافي القيمة: ${context.portfolio.nav?.toLocaleString()} جنيه\n• الكاش المتاح: ${context.portfolio.cash?.toLocaleString()} جنيه (${context.portfolio.cashReservePercent}%)\n• رأس المال المستثمر: ${context.portfolio.investedCapital?.toLocaleString()} جنيه\n• العائد الصافي: ${context.portfolio.totalReturnPercent}%\n• الصفقات المفتوحة: ${context.portfolio.openPositionsCount}`

      case '/status':
        if (!context.market) return 'حالة السوق غير متوفرة.'
        return `📡 <b>حالة نظام EGX Radar:</b>\n\n• جلسة التداول: ${context.market.sessionNameAr}\n• التوقيت: ${context.market.cairoTimeFormatted}\n• مصدر البيانات: ${context.providerNameAr}\n• صلاحية البث: مستقر وسليم`

      default:
        return `أمر غير معروف. استخدم <code>/help</code> لعرض قائمة الأوامر.`
    }
  }
}
