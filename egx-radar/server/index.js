#!/usr/bin/env node
/**
 * EGX RADAR — Server & API Gateway
 * Quantitative Trading & Portfolio Management System for the Egyptian Stock Exchange.
 */

import fs from 'node:fs'
import path from 'node:path'
import express from 'express'
import cors from 'cors'
import { getDb, ROOT } from './db.js'
import { createApiRouter } from './routes/api.js'
import { getEGXMarketStatus } from './data/marketHours.js'

const PORT = Number(process.env.PORT || 8787)
const app = express()

app.disable('x-powered-by')
app.use(cors({ origin: true, credentials: true }))
app.use(express.json({ limit: '512kb' }))

// Initialize SQLite database
getDb()

// Mount API routes under /api
const apiRouter = createApiRouter()
app.use('/api', apiRouter)

// Serve built frontend in production
const distDir = path.join(ROOT, 'dist')
if (fs.existsSync(path.join(distDir, 'index.html'))) {
  app.use(express.static(distDir, { maxAge: '1h', index: 'index.html' }))
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) return next()
    res.setHeader('Cache-Control', 'no-cache')
    return res.sendFile(path.join(distDir, 'index.html'))
  })
} else {
  app.get('/', (_req, res) => {
    res.status(200).send(`
      <!DOCTYPE html>
      <html dir="rtl" lang="ar">
        <head><meta charset="UTF-8"><title>EGX RADAR API</title></head>
        <body style="background:#0a0e17;color:#e2e8f0;font-family:sans-serif;padding:40px;text-align:center;">
          <h1 style="color:#10b981;">رادار البورصة المصرية | EGX RADAR API</h1>
          <p>الخادم يعمل بنجاح على المنفذ ${PORT}. لبناء الواجهة: <code>npm run build</code></p>
          <p><a href="/api/status" style="color:#38bdf8;">فحص حالة النظام (/api/status)</a> | <a href="/api/scanner" style="color:#38bdf8;">فحص رادار الأسهم (/api/scanner)</a></p>
        </body>
      </html>
    `)
  })
}

// Error handling middleware
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  console.error('[EGX-RADAR error]', err)
  res.status(500).json({ success: false, error: 'حدث خطأ داخلي في خادم EGX Radar' })
})

app.listen(PORT, '0.0.0.0', () => {
  const market = getEGXMarketStatus()
  console.log(`[EGX-RADAR] خادم رادار البورصة المصرية يعمل على http://0.0.0.0:${PORT}`)
  console.log(`[EGX-RADAR] توقيت القاهرة: ${market.cairoTimeFormatted} | حالة الجلسة: ${market.sessionNameAr}`)
  console.log(`[EGX-RADAR] محفظة الـ 140,000 جنيه نشطة ومحمية بحدود المخاطر والعمولات الرسمية`)
})
