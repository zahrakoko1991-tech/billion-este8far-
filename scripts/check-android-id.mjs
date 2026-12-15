#!/usr/bin/env node
// Verifies that a generated Capacitor Android project carries the approved
// application ID, and that the legacy ID is absent. Runs in CI right after
// `cap init` and `cap add android`. Run from the project root.
import fs from 'node:fs'
import path from 'node:path'

const EXPECTED = 'com.zahrakoko.billioneste8far'
const LEGACY = 'royalistighfar'
const root = process.cwd()
const read = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '')

const cap = JSON.parse(read(path.join(root, 'capacitor.config.json')) || '{}')
const gradle = read(path.join(root, 'android/app/build.gradle'))
const mainActivity = path.join(root, 'android/app/src/main/java', ...EXPECTED.split('.'), 'MainActivity.java')

const checks = [
  ['capacitor.config.json appId is the approved ID', cap.appId === EXPECTED, String(cap.appId)],
  [
    'app/build.gradle applicationId is the approved ID',
    new RegExp(`applicationId\\s+"${EXPECTED.replace(/\./g, '\\.')}"`).test(gradle)
  ],
  ['MainActivity lives under the approved package', fs.existsSync(mainActivity)],
  ['legacy ID absent from build.gradle', !gradle.includes(LEGACY)],
  ['legacy ID absent from capacitor.config.json', !JSON.stringify(cap).includes(LEGACY)]
]

let failed = 0
for (const [name, ok, detail = ''] of checks) {
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ` ${detail}`}`)
  if (!ok) failed++
}
console.log(`\n${checks.length - failed} passed, ${failed} failed`)
process.exit(failed === 0 ? 0 : 1)
