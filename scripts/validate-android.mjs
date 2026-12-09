#!/usr/bin/env node
// Android build-configuration validation — verifies the Capacitor project
// is complete and correctly branded WITHOUT needing the Android SDK
// (the real Gradle build runs in CI / on a dev machine).
//
// Usage: npm run validate:android
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const A = path.join(ROOT, 'android')

let passed = 0
let failed = 0
function ok(name, cond, detail = '') {
  if (cond) {
    passed++
    console.log(`  ✓ ${name}`)
  } else {
    failed++
    console.error(`  ✗ ${name} ${detail}`)
  }
}
function read(p) {
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null
}

console.log('\nAndroid configuration validation\n')

// ── Capacitor config ───────────────────────────────────────────
const capPath = path.join(ROOT, 'capacitor.config.json')
const cap = JSON.parse(read(capPath) || '{}')
ok('capacitor.config.json exists', fs.existsSync(capPath))
ok(
  'application ID is a valid reverse-domain id',
  /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(cap.appId || ''),
  cap.appId
)
ok('application ID matches gradle build.gradle', (read(path.join(A, 'app/build.gradle')) || '').includes(`applicationId "${cap.appId}"`))
ok('application name = BILLION ESTE8FAR', cap.appName === 'BILLION ESTE8FAR', cap.appName)
ok('webDir is the built PWA (dist, or web_build copied from it in CI)', ['dist', 'web_build'].includes(cap.webDir), cap.webDir)
ok('allowMixedContent disabled (production HTTPS posture)', cap.android?.allowMixedContent === false)
ok('background_color matches brand obsidian', cap.android?.backgroundColor === '#070709')

// ── Project skeleton ───────────────────────────────────────────
ok('gradlew wrapper present', fs.existsSync(path.join(A, 'gradlew')))
ok('gradle wrapper jar present', fs.existsSync(path.join(A, 'gradle/wrapper/gradle-wrapper.jar')))
ok('settings.gradle present', fs.existsSync(path.join(A, 'settings.gradle')))
ok('MainActivity present', fs.existsSync(path.join(A, 'app/src/main/java/com/zahrakoko/billioneste8far/MainActivity.java')) ||
  (() => {
    // package dirs follow appId
    const dir = path.join(A, 'app/src/main/java', cap.appId.replace(/\./g, '/'))
    return fs.existsSync(path.join(dir, 'MainActivity.java'))
  })())

// ── Manifest ───────────────────────────────────────────────────
const manifest = read(path.join(A, 'app/src/main/AndroidManifest.xml')) || ''
ok('manifest declares INTERNET permission only', (() => {
  const perms = [...manifest.matchAll(/uses-permission android:name="([^"]+)"/g)].map((m) => m[1])
  const allowed = new Set(['android.permission.INTERNET'])
  const extra = perms.filter((p) => !allowed.has(p))
  ok('permission list is minimal', extra.length === 0, `extra: ${extra.join(', ')}`)
  return perms.includes('android.permission.INTERNET')
})())
ok('cleartext uses a manifest placeholder (per-build control)', manifest.includes('usesCleartextTraffic="${usesCleartextTraffic}"'))
const gradleApp = read(path.join(A, 'app/build.gradle')) || ''
ok('release build sets cleartext=false (HTTPS-only production)',
  /release\s*\{[^}]*usesCleartextTraffic:\s*"false"/s.test(gradleApp))
ok('debug build opts into cleartext (dev LAN/emulator HTTP)',
  /debug\s*\{[^}]*usesCleartextTraffic:\s*"true"/s.test(gradleApp))
ok('launcher activity exported', /android:name="\.MainActivity"[\s\S]*?android:exported="true"/.test(manifest))
ok('label references @string/app_name', manifest.includes('android:label="@string/app_name"'))

const strings = read(path.join(A, 'app/src/main/res/values/strings.xml')) || ''
ok('app_name string = BILLION ESTE8FAR', /<string name="app_name">BILLION ESTE8FAR<\/string>/.test(strings))
ok('title_activity_main = BILLION ESTE8FAR', /<string name="title_activity_main">BILLION ESTE8FAR<\/string>/.test(strings))
ok('package_name string matches appId', strings.includes(`<string name="package_name">${cap.appId}</string>`))

// ── Gradle SDK levels ──────────────────────────────────────────
const variables = read(path.join(A, 'variables.gradle')) || ''
const minSdk = Number((variables.match(/minSdkVersion\s*=\s*(\d+)/) || [])[1])
const targetSdk = Number((variables.match(/targetSdkVersion\s*=\s*(\d+)/) || [])[1])
ok('minSdk >= 24 (Capacitor requirement)', minSdk >= 24, String(minSdk))
ok('targetSdk >= 34 (Play policy)', targetSdk >= 34, String(targetSdk))

// ── Theming resources (the build-breakers we fixed) ────────────
const res = path.join(A, 'app/src/main/res')
const styles = read(path.join(res, 'values/styles.xml')) || ''
const colors = read(path.join(res, 'values/colors.xml')) || ''
const colorNames = new Set([...colors.matchAll(/<color name="([^"]+)"/g)].map((m) => m[1]))
const referenced = new Set(
  [...styles.matchAll(/@color\/([A-Za-z0-9_]+)/g)].map((m) => m[1])
)
for (const name of referenced) {
  ok(`style-referenced color defined: ${name}`, colorNames.has(name))
}
ok('brand colors present (colorPrimary=#D4AF37, colorPrimaryDark=#070709)',
  /name="colorPrimary">#D4AF37/.test(colors) && /name="colorPrimaryDark">#070709/.test(colors))

// ── Icons & splash ─────────────────────────────────────────────
for (const d of ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']) {
  ok(`launcher icon ${d}`, fs.existsSync(path.join(res, `mipmap-${d}`, 'ic_launcher.png')))
  ok(`round launcher icon ${d}`, fs.existsSync(path.join(res, `mipmap-${d}`, 'ic_launcher_round.png')))
  ok(`adaptive foreground ${d}`, fs.existsSync(path.join(res, `mipmap-${d}`, 'ic_launcher_foreground.png')))
}
ok('adaptive icon xml (v26+)', fs.existsSync(path.join(res, 'mipmap-anydpi-v26', 'ic_launcher.xml')))
const bg = read(path.join(res, 'values/colors.xml')) || ''
ok('adaptive icon background = obsidian', bg.includes('<color name="ic_launcher_background">#070709</color>'))
ok('splash drawable present (obsidian)', fs.existsSync(path.join(res, 'drawable', 'splash.png')))

// ── Resource merge (Gradle fails on any name defined twice across values/*.xml) ──
{
  const valuesDir = path.join(res, 'values')
  const seen = new Map()
  const dupes = []
  for (const f of fs.existsSync(valuesDir) ? fs.readdirSync(valuesDir).filter((n) => n.endsWith('.xml')) : []) {
    const body = read(path.join(valuesDir, f)) || ''
    for (const m of body.matchAll(/<(color|string|dimen|integer|bool|style|drawable)\s+name="([^"]+)"/g)) {
      const key = `${m[1]}:${m[2]}`
      if (seen.has(key)) dupes.push(`${key} in ${seen.get(key)} and ${f}`)
      else seen.set(key, f)
    }
  }
  ok('no duplicate resource names across values/*.xml', dupes.length === 0, dupes.join('; '))
}

// ── Web assets pipeline ────────────────────────────────────────
ok('root PWA built to dist/ (run npm run build first)', fs.existsSync(path.join(ROOT, 'dist', 'index.html')))
const pkg = JSON.parse(read(path.join(ROOT, 'package.json')) || '{}')
ok('package.json has cap sync script', Boolean(pkg.scripts?.['android:sync']))
ok('package.json has android validation script', Boolean(pkg.scripts?.['validate:android']))

console.log(`\n${passed} passed, ${failed} failed\n`)
process.exit(failed === 0 ? 0 : 1)
