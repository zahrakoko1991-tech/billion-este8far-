import test from 'node:test'
import assert from 'node:assert/strict'
import { TelegramBotService } from '../server/telegram/telegramBot.js'

test('Telegram Bot — Alert formatting in professional Arabic', () => {
  const bot = new TelegramBotService()

  const formattedMsg = bot.formatSignalMessage({
    symbol: 'COMI',
    nameAr: 'البنك التجاري الدولي',
    decision: 'BUY',
    decisionAr: 'شراء (BUY)',
    confidencePercent: 91,
    currentPrice: 84.50,
    todayTurnoverEGP: 120000000,
    entryPrice: 84.50,
    target1: 91.00,
    target2: 95.00,
    stopLoss: 81.20,
    invalidationLevel: 81.20,
    riskRewardRatio: 2.3,
    reasonsAr: ['تجميع مؤسسي ملحوظ وتماسك أعلى VWAP'],
    nearestSupport: 81.20,
    nearestResistance: 91.00,
    smartMoney: {
      flowRatio: 1.45,
      rvol: 1.6,
      vwapStatus: 'BULLISH_ABOVE_VWAP',
      accumulationScore: 82,
      distributionScore: 18,
      blockTradeCount: 3,
      blockTradeEGP: 25000000
    }
  })

  assert.ok(formattedMsg.includes('EGX RADAR'))
  assert.ok(formattedMsg.includes('COMI'))
  assert.ok(formattedMsg.includes('إشارة شراء مؤكدة'))
  assert.ok(formattedMsg.includes('خطة التداول المعتمدة'))
  assert.ok(formattedMsg.includes('84.50'))
  assert.ok(formattedMsg.includes('وقف الخسارة'))
})

test('Telegram Bot — Throttling prevents duplicate alerts', () => {
  const bot = new TelegramBotService()

  // First alert should not be throttled
  const throttled1 = bot.shouldThrottleAlert('COMI', 'BUY', 84.50)
  assert.equal(throttled1, false)

  // Record that it was dispatched
  bot.recordDispatched('COMI', 'BUY', 84.50)

  // Same stock, same decision, same price within 4 hours -> must throttle
  const throttled2 = bot.shouldThrottleAlert('COMI', 'BUY', 84.60)
  assert.equal(throttled2, true)

  // If decision flips to SELL -> must NOT throttle
  const throttled3 = bot.shouldThrottleAlert('COMI', 'SELL', 84.60)
  assert.equal(throttled3, false)

  // If price moves significantly (> 2%) -> must NOT throttle
  const throttled4 = bot.shouldThrottleAlert('COMI', 'BUY', 88.00)
  assert.equal(throttled4, false)
})

test('Telegram Bot — Interactive command handling', () => {
  const bot = new TelegramBotService()

  const helpResp = bot.handleCommand('/help')
  assert.ok(helpResp.includes('/portfolio'))
  assert.ok(helpResp.includes('/scanner'))

  const portfolioResp = bot.handleCommand('/portfolio', {
    portfolio: {
      nav: 143200,
      cash: 85000,
      cashReservePercent: 59.3,
      investedCapital: 58200,
      totalReturnPercent: 2.29,
      openPositionsCount: 2
    }
  })
  assert.ok(portfolioResp.includes('143,200'))
  assert.ok(portfolioResp.includes('85,000'))
})
