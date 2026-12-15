#!/usr/bin/env node
// Applies the BILLION ESTE8FAR Android brand kit to a generated Capacitor
// project. Run AFTER `npx cap add android` (CI and local dev).
//
//   node scripts/android-brand.mjs [android-dir]
//
// - Copies resources/android/res/** over app/src/main/res (icons, splash,
//   colours, strings, themes). Generated default icons/styles are replaced.
// - Removes Capacitor's default vector launcher foreground (superseded).
// - Manifest: cleartext is a per-build placeholder; RTL support enabled.
// - build.gradle: cleartext placeholders per build type
//   (debug = true for local HTTP testing, release = false, HTTPS only).
// Idempotent: re-running produces the same result.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ANDROID = path.resolve(process.argv[2] || path.join(ROOT, 'android'))
const APP = path.join(ANDROID, 'app')
const SRC_RES = path.join(ROOT, 'resources', 'android', 'res')
const DEST_RES = path.join(APP, 'src', 'main', 'res')

function copyTree(src, dest) {
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name)
    const d = path.join(dest, entry.name)
    if (entry.isDirectory()) {
      fs.mkdirSync(d, { recursive: true })
      copyTree(s, d)
    } else {
      fs.mkdirSync(path.dirname(d), { recursive: true })
      fs.copyFileSync(s, d)
    }
  }
}

function must(file) {
  if (!fs.existsSync(file)) throw new Error(`Expected generated file missing: ${file} (run "npx cap add android" first)`)
  return file
}

// 1. Resources
if (!fs.existsSync(DEST_RES)) throw new Error(`No Android resources at ${DEST_RES}`)
copyTree(SRC_RES, DEST_RES)
// Capacitor's template ships values/ic_launcher_background.xml, which defines the
// same colour as our colors.xml. Gradle fails with "Duplicate resources", so the
// template copy is removed and colors.xml is the only definition.
const templateBg = path.join(DEST_RES, 'values', 'ic_launcher_background.xml')
if (fs.existsSync(templateBg)) fs.rmSync(templateBg)
fs.rmSync(path.join(DEST_RES, 'drawable-v24', 'ic_launcher_foreground.xml'), { force: true })
console.log('[brand] resources applied')

// 2. Manifest
const manifestPath = must(path.join(APP, 'src', 'main', 'AndroidManifest.xml'))
let manifest = fs.readFileSync(manifestPath, 'utf8')
if (!manifest.includes('android:usesCleartextTraffic="${usesCleartextTraffic}"')) {
  if (/android:usesCleartextTraffic="[^"]*"/.test(manifest)) {
    manifest = manifest.replace(
      /android:usesCleartextTraffic="[^"]*"/,
      'android:usesCleartextTraffic="${usesCleartextTraffic}"'
    )
  } else {
    manifest = manifest.replace(
      /(<application\b)/,
      '$1\n        android:usesCleartextTraffic="${usesCleartextTraffic}"'
    )
  }
}
if (!manifest.includes('android:supportsRtl="true"')) {
  manifest = manifest.replace(/(<application\b)/, '$1\n        android:supportsRtl="true"')
}
manifest = manifest.replace(/android:label="[^"]*"(?=[\s\S]*?<activity)/, 'android:label="@string/app_name"')
fs.writeFileSync(manifestPath, manifest)
console.log('[brand] manifest patched (cleartext placeholder, RTL)')

// 3. build.gradle: cleartext placeholders per build type
const gradlePath = must(path.join(APP, 'build.gradle'))
let gradle = fs.readFileSync(gradlePath, 'utf8')
if (!/usesCleartextTraffic/.test(gradle)) {
  gradle = gradle.replace(
    /(defaultConfig\s*\{)/,
    '$1\n        manifestPlaceholders = [usesCleartextTraffic: "false"]'
  )
  gradle = gradle.replace(
    /(buildTypes\s*\{)/,
    '$1\n        debug {\n            manifestPlaceholders = [usesCleartextTraffic: "true"]\n        }'
  )
  gradle = gradle.replace(
    /(\n\s*release\s*\{)/,
    '$1\n            manifestPlaceholders = [usesCleartextTraffic: "false"]'
  )
  fs.writeFileSync(gradlePath, gradle)
}
console.log('[brand] build.gradle cleartext placeholders set (debug=true, release=false)')

// 3b. Release signing: reads android/keystore.properties when present (written
// only by the signed release workflow from secrets). Without it, release builds
// stay unsigned and the workflow's apksigner gate refuses to publish.
gradle = fs.readFileSync(gradlePath, 'utf8')
if (!gradle.includes('keystore.properties')) {
  const signing = `
def keystorePropertiesFile = rootProject.file("keystore.properties")
def keystoreProperties = new Properties()
if (keystorePropertiesFile.exists()) {
    keystoreProperties.load(new FileInputStream(keystorePropertiesFile))
}
`
  gradle = signing + gradle.replace(
    /(android\s*\{)/,
    `$1
    signingConfigs {
        release {
            if (keystorePropertiesFile.exists()) {
                storeFile rootProject.file(keystoreProperties['storeFile'])
                storePassword keystoreProperties['storePassword']
                keyAlias keystoreProperties['keyAlias']
                keyPassword keystoreProperties['keyPassword']
            }
        }
    }`
  )
  // Anchor on the release block INSIDE buildTypes (not signingConfigs.release).
  gradle = gradle.replace(
    /(buildTypes\s*\{[\s\S]*?\n\s*release\s*\{)/,
    '$1\n            signingConfig(keystorePropertiesFile.exists() ? signingConfigs.release : null)'
  )
  fs.writeFileSync(gradlePath, gradle)
}
console.log('[brand] release signing wired to keystore.properties (when present)')

// 3c. Capacitor Android runtime minimum. Some generated templates still emit
// 23; this project and the validator require API 24 or newer. Preserve any
// higher value already selected by the project.
const variablesPath = must(path.join(ANDROID, 'variables.gradle'))
let variables = fs.readFileSync(variablesPath, 'utf8')
const minSdk = variables.match(/minSdkVersion\s*=\s*(\d+)/)
if (!minSdk) throw new Error(`minSdkVersion missing from ${variablesPath}`)
if (Number(minSdk[1]) < 24) {
  variables = variables.replace(/minSdkVersion\s*=\s*\d+/, 'minSdkVersion = 24')
  fs.writeFileSync(variablesPath, variables)
}
console.log(`[brand] minSdkVersion=${Math.max(24, Number(minSdk[1]))}`)

// 4. Summary of what the validator will check
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'capacitor.config.json'), 'utf8'))
console.log(`[brand] done for ${cfg.appId} (${cfg.appName})`)
