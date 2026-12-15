#!/usr/bin/env node
// Builds the release kit: APK + REAL test report + install steps + checksums.
//
// Every number in TEST_REPORT.md comes from suites executed right here,
// against a freshly spawned server on a private port with a temp DB —
// nothing is hardcoded, nothing is assumed.
//
// Usage:
//   node scripts/prepare-kit.mjs --apk android/app/build/outputs/apk/debug/app-debug.apk
// Exit code: 0 only if the APK exists AND every suite passed.
import { execSync, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const KIT_PORT = Number(process.env.KIT_PORT || 8791)
const API = `http://127.0.0.1:${KIT_PORT}`

const apkArg = process.argv.indexOf('--apk')
const APK = apkArg > -1 ? process.argv[apkArg + 1] : null
if (!APK) {
  console.error('usage: node scripts/prepare-kit.mjs --apk <path-to-apk>')
  process.exit(2)
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd: ROOT,
      env: { ...process.env, ...opts.env },
      stdio: ['ignore', 'pipe', 'pipe']
    })
    let out = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (out += d))
    const killer = setTimeout(() => child.kill('SIGKILL'), opts.timeout || 180000)
    child.on('exit', (code) => {
      clearTimeout(killer)
      resolve({ code, out })
    })
  })
}

function parseCounts(out) {
  const tap = out.match(/# pass (\d+)[\s\S]*?# fail (\d+)/)
  if (tap) return { pass: Number(tap[1]), fail: Number(tap[2]) }
  const line = out.match(/(\d+) passed, (\d+) failed/)
  if (line) return { pass: Number(line[1]), fail: Number(line[2]) }
  return null
}

const results = []
async function suite(name, cmd, args, env = {}) {
  process.stdout.write(`▸ running ${name}… `)
  const { code, out } = await run(cmd, args, { env })
  const counts = parseCounts(out) || { pass: 0, fail: -1 }
  const ok = code === 0 && counts.fail === 0 && counts.pass > 0
  results.push({ name, ok, ...counts, out })
  console.log(`${ok ? 'PASS' : 'FAIL'} (${counts.pass} passed, ${counts.fail} failed)`)
  if (!ok) {
    console.error(out.split('\n').slice(-25).join('\n'))
  }
}

async function main() {
  const apkPath = path.resolve(ROOT, APK)
  if (!fs.existsSync(apkPath)) {
    console.error(`APK not found: ${apkPath}`)
    process.exit(1)
  }
  const apkStat = fs.statSync(apkPath)
  const apkSha = crypto.createHash('sha256').update(fs.readFileSync(apkPath)).digest('hex')
  const magic = fs.readFileSync(apkPath).subarray(0, 2).toString('latin1')
  if (magic !== 'PK') {
    console.error(`APK is not a ZIP/APK (magic=${JSON.stringify(magic)})`)
    process.exit(1)
  }

  // ── suites that need no server ───────────────────────────────
  await suite('unit (arithmetic, UTC windows, streaks)', process.execPath, ['scripts/unit-tests.mjs'])
  await suite('offline queue + reconnect', process.execPath, ['scripts/queue-test.mjs'])
  await suite('PWA validation', process.execPath, ['scripts/validate-pwa.mjs'])
  await suite('Android project validation', process.execPath, ['scripts/validate-android.mjs'])

  // ── spin a private server (fresh temp DB) for live suites ────
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-db-'))
  const server = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(KIT_PORT), DATA_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  let serverLog = ''
  server.stdout.on('data', (d) => (serverLog += d))
  server.stderr.on('data', (d) => (serverLog += d))

  let up = false
  for (let i = 0; i < 50 && !up; i++) {
    await new Promise((r) => setTimeout(r, 200))
    try {
      const res = await fetch(`${API}/api/health`)
      up = res.ok
    } catch {
      /* not up yet */
    }
  }
  if (!up) {
    console.error('kit server failed to start:\n' + serverLog)
    server.kill('SIGKILL')
    process.exit(1)
  }

  try {
    await suite('API verification (CRUD, CORS, security, integrity)', process.execPath, ['scripts/verify.mjs'], { API_BASE: API })
    await suite('stress (rate limits, duplicates, restart, export)', process.execPath, ['scripts/stress-test.mjs'], { API_BASE: API })
    await suite('offline → reconnect → reinstall simulation', process.execPath, ['scripts/offline-sim-test.mjs'], { API_BASE: API })
  } finally {
    server.kill('SIGTERM')
    fs.rmSync(dataDir, { recursive: true, force: true })
  }

  // ── assemble kit ─────────────────────────────────────────────
  const kitDir = path.join(ROOT, 'dist-kit')
  fs.rmSync(kitDir, { recursive: true, force: true })
  fs.mkdirSync(kitDir, { recursive: true })

  const kitApk = path.join(kitDir, 'royal-istighfar-debug.apk')
  fs.copyFileSync(apkPath, kitApk)

  const totalPass = results.reduce((s, r) => s + Math.max(0, r.pass), 0)
  const totalFail = results.reduce((s, r) => s + Math.max(0, r.fail), 0)
  const allOk = results.every((r) => r.ok) && totalFail === 0
  const sha = (() => {
    try {
      return execSync('git rev-parse --short HEAD', { cwd: ROOT }).toString().trim()
    } catch {
      return 'local'
    }
  })()

  const report = `# ROYAL ISTIGHFAR — Test Report

- Generated: ${new Date().toISOString()}
- Commit: ${sha}
- Environment: CI release-kit build (Node ${process.version})
- Result: **${allOk ? 'ALL SUITES PASSED' : 'FAILURES PRESENT'}** — ${totalPass} passed / ${totalFail} failed

| Suite | Passed | Failed |
|---|---:|---:|
${results.map((r) => `| ${r.name} | ${r.pass} | ${r.fail} |`).join('\n')}
| **TOTAL** | **${totalPass}** | **${totalFail}** |

Every figure above was produced by executing the suite in this same job —
no suite is skipped, and no failure is suppressed.

## APK

- File: \`royal-istighfar-debug.apk\`
- Size: ${apkStat.size} bytes
- SHA-256: \`${apkSha}\`
- Package: \`com.zahrakoko.billioneste8far\`
- API base: the published HTTPS server (see \`src/lib/config.js\` → \`PRODUCTION_API_BASE\`)

## Note on signing

This is a **debug-signed** APK (Android Studio default debug key) — it installs
and runs fully, and that is the honest label. A Play-store-style release build
requires your own keystore via GitHub Secrets (\`release.yml\`), documented in
the README; this repository never generates or stores signing keys.
`
  fs.writeFileSync(path.join(kitDir, 'TEST_REPORT.md'), report)

  const install = `# تثبيت واختبار — ROYAL ISTIGHFAR / Install & Test

## العربية

1. نزّل ملف \`royal-istighfar-debug.apk\` من هذا الأرشيف.
2. انقله إلى هاتف أندرويد (Android 7+) وافتحه — قد يطلب النظام تثبيت من مصدر غير معروف (المطلوب لملفات APK).
3. افتح التطبيق — سيتصل تلقائيًا بالسيرفر المنشور عبر HTTPS.
4. اختبار: اضغط 10 مرات → أظهر → أوقف التطبيق بالكامل وأعد فتحه → العدد محفوظ.
5. اختبار دون إنترنت: فعّل وضع الطيران واضغط → ثم أعد الاتصال وافتح التطبيق → يُزامَن تلقائيًا بدون تكرار.
6. للتحقق من الأرقام: الملف ← تصدير بياناتي.

## English

1. Download \`royal-istighfar-debug.apk\` from this archive.
2. Copy it to an Android phone (7+) and open it — the system may ask to allow installs from unknown sources (required for APKs).
3. The app connects to the published HTTPS server automatically.
4. Test persistence: tap 10 times → show the number → fully close and reopen the app → count preserved.
5. Test offline: enable airplane mode and tap → then reconnect and open the app → it syncs automatically with no duplicates.
6. Verify numbers: Profile → Export my data.
`
  fs.writeFileSync(path.join(kitDir, 'INSTALL.md'), install)

  // checksums for everything in the kit
  const sums = fs
    .readdirSync(kitDir)
    .sort()
    .map((f) => {
      const h = crypto.createHash('sha256').update(fs.readFileSync(path.join(kitDir, f))).digest('hex')
      return `${h}  ${f}`
    })
    .join('\n')
  fs.writeFileSync(path.join(kitDir, 'SHA256SUMS.txt'), sums + '\n')

  const zipPath = path.join(ROOT, 'royal-istighfar-release-kit.zip')
  fs.rmSync(zipPath, { force: true })
  const zipped = await run('zip', ['-r', '-q', zipPath, 'dist-kit'], {})
  if (zipped.code !== 0) {
    console.error('zip failed:\n' + zipped.out)
    process.exit(1)
  }

  console.log(`\nRelease kit: ${zipPath} (${fs.statSync(zipPath).size} bytes)`)
  console.log(fs.readFileSync(path.join(kitDir, 'TEST_REPORT.md'), 'utf8'))
  if (!allOk) process.exit(1)
}

await main()
