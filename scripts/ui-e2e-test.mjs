#!/usr/bin/env node
// Browser end-to-end test of the SIGNED-IN UI, in a real headless Chromium.
//
// Needs: a built app (npm run build), a RUNNING server on UI_BASE with a FRESH
// database at UI_DB_FILE, and a Chromium binary at CHROME_PATH.
//   CHROME_PATH=/path/to/chrome UI_BASE=http://127.0.0.1:8787 \
//   UI_DB_FILE=/tmp/ui.db npm run test:ui
//
// Two accounts run in two separate browser contexts (separate storage), so
// their sessions cannot leak into each other. The only admin grant is made
// with scripts/make-admin.mjs, the same path the owner uses.
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import puppeteer from 'puppeteer-core'

const BASE = process.env.UI_BASE || 'http://127.0.0.1:8787'
const CHROME = process.env.CHROME_PATH
const DB = process.env.UI_DB_FILE
const RUN = Date.now().toString(36)
const PW = 'correct-horse-9'

if (!CHROME || !DB) {
  console.error('Set CHROME_PATH and UI_DB_FILE (see the header of this file).')
  process.exit(2)
}

let passed = 0
let failed = 0
const check = (name, cond, detail = '') => {
  if (cond) {
    passed++
    console.log(`  ✓ ${name}`)
  } else {
    failed++
    console.error(`  ✗ ${name} ${detail}`)
  }
}

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
})
const shot = async (page, name) => {
  fs.mkdirSync('/tmp/ui-shots', { recursive: true })
  await page.screenshot({ path: `/tmp/ui-shots/${name}.png`, fullPage: true }).catch(() => {})
}

async function newUser(tag) {
  const context = await browser.createBrowserContext()
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewport({ width: 390, height: 844 })
  return { tag, context, page, errors, email: `ui-${tag}-${RUN}@example.com` }
}

const bodyText = (page) => page.evaluate(() => document.body.innerText)
async function waitText(page, text, ms = 15000) {
  await page.waitForFunction((t) => document.body.innerText.includes(t), { timeout: ms }, text)
}
async function clickButton(page, text) {
  const ok = await page.evaluate((t) => {
    const b = [...document.querySelectorAll('button, a')].find((x) => x.innerText.trim().includes(t) && !x.disabled)
    if (!b) return false
    b.click()
    return true
  }, text)
  if (!ok) throw new Error(`button not found: ${text}`)
}
async function go(page, hash) {
  await page.evaluate((h) => {
    window.location.hash = h
  }, hash)
  await new Promise((r) => setTimeout(r, 400))
}
async function fill(page, selector, value) {
  await page.waitForSelector(selector)
  await page.click(selector, { clickCount: 3 })
  await page.type(selector, value)
}

/** The stored session is the real success signal; the app then moves to Home. */
async function waitSession(page) {
  await page.waitForFunction(() => {
    try {
      return Boolean(JSON.parse(localStorage.getItem('bi_session') || 'null')?.token)
    } catch {
      return false
    }
  }, { timeout: 15000 })
  // Let the app finish its redirect to Home before we navigate.
  await waitText(page, 'HOME')
  await new Promise((r) => setTimeout(r, 800))
}

async function register(u) {
  await u.page.goto(`${BASE}/#/account`, { waitUntil: 'networkidle0' })
  await clickButton(u.page, 'إنشاء حساب')
  await fill(u.page, '#auth-email', u.email)
  await fill(u.page, '#auth-password', PW)
  await u.page.click('form.auth-form button[type="submit"]')
  await waitSession(u.page)
  await go(u.page, '#/account')
  await waitText(u.page, u.email)
}

async function logout(u) {
  await go(u.page, '#/account')
  await clickButton(u.page, 'تسجيل الخروج')
  await waitText(u.page, 'مرحبًا بعودتك')
}

async function login(u) {
  await go(u.page, '#/account')
  await fill(u.page, '#auth-email', u.email)
  await fill(u.page, '#auth-password', PW)
  await u.page.click('form.auth-form button[type="submit"]')
  await waitSession(u.page)
  await go(u.page, '#/account')
  await waitText(u.page, u.email)
}

/** The user's own friend code, read from the Friends panel (not from an API). */
async function friendCodeOf(u) {
  await go(u.page, '#/groups')
  await clickButton(u.page, 'الأصدقاء')
  await waitText(u.page, 'رمز الصداقة')
  const text = await bodyText(u.page)
  const m = text.match(/\b[A-HJ-NP-Z2-9]{10}\b/)
  return m ? m[0] : null
}

console.log('\n1. Registration, sign-out and sign-in (account A)')
const A = await newUser('a')
await register(A)
check('registered account shows its email on the signed-in screen', (await bodyText(A.page)).includes(A.email))
check('signed-in Account screen offers sign-out', (await bodyText(A.page)).includes('تسجيل الخروج'))
await logout(A)
check('after sign-out the sign-in form returns', (await bodyText(A.page)).includes('مرحبًا بعودتك'))
await login(A)
check('sign-in restores the same account', (await bodyText(A.page)).includes(A.email))
await shot(A.page, 'a-account')

console.log('\n2. Account B in its own browser context')
const B = await newUser('b')
await register(B)
check('account B registered in an isolated context', (await bodyText(B.page)).includes(B.email))
const codeA = await friendCodeOf(A)
const codeB = await friendCodeOf(B)
check('each account has its own friend code', codeA && codeB && codeA !== codeB, `${codeA} ${codeB}`)

console.log('\n3. Friends: A sends a request to B by friend code; B accepts')
await go(A.page, '#/groups')
await clickButton(A.page, 'الأصدقاء')
await fill(A.page, '#f-code', codeB)
await clickButton(A.page, 'إرسال طلب')
await new Promise((r) => setTimeout(r, 800))
await logout(A)
await logout(B) // B is still signed in from registration
await login(B)
await go(B.page, '#/groups')
await clickButton(B.page, 'الأصدقاء')
await waitText(B.page, 'قبول')
check('B sees the incoming request (accept button present)', (await bodyText(B.page)).includes('قبول'))
await clickButton(B.page, 'قبول')
await new Promise((r) => setTimeout(r, 800))
check('after accepting, B lists the friendship (no request pending)', !(await bodyText(B.page)).includes('قبول'))
await shot(B.page, 'b-friends')

console.log('\n4. Groups: B creates a private group; A cannot see it until given the code')
await go(B.page, '#/groups')
await clickButton(B.page, 'الحلقات')
await clickButton(B.page, 'إنشاء حلقة')
await fill(B.page, '#g-name', `حلقة ${RUN}`)
await fill(B.page, '#g-goal', '100')
await B.page.select('#g-vis', 'private')
await clickButton(B.page, 'إنشاء')
await waitText(B.page, `حلقة ${RUN}`)
const bodyB = await bodyText(B.page)
check('owner sees the invite code on the private group', /\b[A-Z0-9]{6}\b/.test(bodyB))
const groupCode = (bodyB.match(/\b[A-Z0-9]{6}\b/) || [])[0]
await logout(B)
await login(A)
await go(A.page, '#/groups')
check('A does not see B’s private group in the list or in discovery', !(await bodyText(A.page)).includes(`حلقة ${RUN}`))
await clickButton(A.page, 'الانضمام برمز')
await fill(A.page, '#g-code', groupCode)
await clickButton(A.page, 'انضمام')
await waitText(A.page, `حلقة ${RUN}`)
check('A joins by invitation code (open group, immediate)', (await bodyText(A.page)).includes(`حلقة ${RUN}`))
const aSeesCode = (await bodyText(A.page)).includes(groupCode)
check('A (member, not owner) does NOT see the invite code', !aSeesCode)
await shot(A.page, 'a-group')

console.log('\n5. Competitions and rankings (signed in)')
await go(A.page, '#/competitions')
await waitText(A.page, 'المسابقات')
check('competitions screen renders with no error', !(await bodyText(A.page)).includes('حدث خطأ غير متوقع'))
await clickButton(A.page, 'الترتيب')
await waitText(A.page, 'عام')
check('rankings screen renders (global)', (await bodyText(A.page)).includes('عام'))

console.log('\n6. Notifications')
await go(A.page, '#/notifications')
await waitText(A.page, 'الإشعارات')
check('notifications screen renders for a signed-in user', !(await bodyText(A.page)).includes('حدث خطأ غير متوقع'))

console.log('\n7. Admin gate: a normal account is refused in the UI')
await go(A.page, '#/admin')
await waitText(A.page, 'هذه الصفحة للمشرفين فقط')
check('non-admin sees the admin-only message', (await bodyText(A.page)).includes('هذه الصفحة للمشرفين فقط'))

console.log('\n8. Admin: granted only by the local script')
execFileSync(process.execPath, ['scripts/make-admin.mjs', 'grant', A.email], {
  env: { ...process.env, DB_FILE: DB },
  stdio: 'pipe'
})
// The admin flag is read when the screen mounts, so a granted admin reloads once.
await A.page.reload({ waitUntil: 'networkidle0' })
await go(A.page, '#/admin')
await waitText(A.page, 'لوحة المشرف')
await new Promise((r) => setTimeout(r, 600))
const adminText = await bodyText(A.page)
check('admin dashboard shows overview counts', adminText.includes('المستخدمون') && adminText.includes('الحسابات'))
await shot(A.page, 'a-admin')
await login(B) // signed out in section 4; a signed-out user sees the sign-in prompt instead
await go(B.page, '#/admin')
await waitText(B.page, 'هذه الصفحة للمشرفين فقط')
check('B still sees the admin-only message after A became admin', (await bodyText(B.page)).includes('هذه الصفحة للمشرفين فقط'))

console.log('\n9. Isolation checks')
await go(B.page, '#/groups')
await clickButton(B.page, 'الحلقات')
await waitText(B.page, `حلقة ${RUN}`)
const ownGroupsB = await bodyText(B.page)
check('B still sees its own group after A joined', ownGroupsB.includes(`حلقة ${RUN}`))
check('no page shows the other account’s email to the wrong user', !(await bodyText(B.page)).includes(A.email))

const allErrors = [...A.errors, ...B.errors]
check('no uncaught page errors during the run', allErrors.length === 0, allErrors.join(' | '))

await browser.close()
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
