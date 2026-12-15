#!/usr/bin/env node
// PWA configuration validation — runs against `dist/` (after npm run build)
// and `public/`. Fails (exit 1) on any missing/broken requirement.
//
// Usage: npm run validate:pwa
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIST = path.join(ROOT, 'dist')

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

console.log('\nPWA validation\n')

// ── dist exists (build ran) ────────────────────────────────────
ok('dist/index.html exists (build ran first)', fs.existsSync(path.join(DIST, 'index.html')))

// ── manifest ───────────────────────────────────────────────────
const manifestPath = path.join(DIST, 'manifest.webmanifest')
ok('manifest.webmanifest shipped in dist', fs.existsSync(manifestPath))
let manifest = null
try {
  manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
} catch (err) {
  ok('manifest parses as JSON', false, err.message)
}
if (manifest) {
  ok('manifest.name present', typeof manifest.name === 'string' && manifest.name === 'BILLION ESTE8FAR', manifest.name)
  ok('manifest locale and direction are Arabic RTL', manifest.lang === 'ar' && manifest.dir === 'rtl', `${manifest.lang}/${manifest.dir}`)
  ok('manifest.start_url = /', manifest.start_url === '/')
  ok('manifest.display = standalone', manifest.display === 'standalone')
  ok('manifest.theme_color set', /^#[0-9a-f]{6}$/i.test(manifest.theme_color || ''), manifest.theme_color)
  ok('manifest.background_color set', /^#[0-9a-f]{6}$/i.test(manifest.background_color || ''))
  ok('manifest.scope = /', manifest.scope === '/')
  const icons = manifest.icons || []
  ok('manifest declares at least one icon', icons.length >= 1)
  const pngs = icons.filter((i) => (i.type || '').includes('png'))
  ok(
    'manifest declares PNG icons (installability on Android/Chrome)',
    pngs.some((i) => parseInt(i.sizes, 10) >= 512),
    JSON.stringify(icons.map((i) => i.sizes))
  )
  for (const icon of icons) {
    ok(`icon exists: ${icon.src}`, fs.existsSync(path.join(DIST, icon.src.replace(/^\//, ''))))
  }
}

// ── index.html ─────────────────────────────────────────────────
const html = fs.existsSync(path.join(DIST, 'index.html'))
  ? fs.readFileSync(path.join(DIST, 'index.html'), 'utf8')
  : ''
ok('viewport lock present (user-scalable=no)', /user-scalable\s*=\s*no/.test(html))
ok('viewport-fit=cover (safe areas)', /viewport-fit=cover/.test(html))
ok('theme-color meta present', /name="theme-color"/.test(html))
ok('manifest linked', /rel="manifest"/.test(html))
ok('root mount point present', /id="root"/.test(html))
ok('no third-party font host in HTML (fonts are self-hosted)', !/fonts\.(googleapis|gstatic)\.com/.test(html))
ok('document is Arabic RTL (lang=ar dir=rtl)', /<html[^>]*lang="ar"/.test(html) && /<html[^>]*dir="rtl"/.test(html))

// referenced local assets exist
const refs = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1])
for (const ref of refs) {
  if (ref.startsWith('/api/')) continue
  const p = path.join(DIST, ref.replace(/^\//, ''))
  ok(`referenced asset exists: ${ref}`, fs.existsSync(p))
}
// hashed bundles exist
const assets = fs.existsSync(path.join(DIST, 'assets')) ? fs.readdirSync(path.join(DIST, 'assets')) : []
ok('JS bundle emitted', assets.some((f) => f.endsWith('.js')))
ok('CSS bundle emitted', assets.some((f) => f.endsWith('.css')))

// ── service worker ─────────────────────────────────────────────
const swPath = path.join(DIST, 'sw.js')
ok('sw.js shipped in dist', fs.existsSync(swPath))
if (fs.existsSync(swPath)) {
  const sw = fs.readFileSync(swPath, 'utf8')
  ok('sw.js has install handler', sw.includes("'install'") || sw.includes('"install"'))
  ok('sw.js has activate handler (cache cleanup)', sw.includes("'activate'"))
  ok('sw.js has fetch handler', sw.includes("'fetch'"))
  ok('sw.js never caches mutation requests', sw.includes("method !== 'GET'"))
  ok('sw.js never persists authenticated/API responses',
    sw.includes("if (url.pathname.startsWith('/api/')) return") && !sw.includes('API_CACHE'))
  ok('sw.js removes prior app cache namespaces on activate',
    sw.includes("'royal-istighfar-'") && sw.includes("'billion-este8far-'") && sw.includes('APP_CACHE_PREFIXES'))
  ok('sw.js skips cross-origin requests', sw.includes('location.origin'))
}

// registered by the app
const appJs = fs.existsSync(path.join(DIST, 'assets'))
  ? fs
      .readdirSync(path.join(DIST, 'assets'))
      .filter((f) => f.endsWith('.js'))
      .map((f) => fs.readFileSync(path.join(DIST, 'assets', f), 'utf8'))
      .join('\n')
  : ''
ok('app registers the service worker', appJs.includes('serviceWorker') && appJs.includes('sw.js'))

// ── icon ───────────────────────────────────────────────────────
ok('icon.svg shipped', fs.existsSync(path.join(DIST, 'icon.svg')))

// ── legal pages (privacy policy + terms of use) ────────────────
const privacyPath = path.join(DIST, 'privacy.html')
const termsPath = path.join(DIST, 'terms.html')
ok('privacy policy page shipped', fs.existsSync(privacyPath))
ok('terms of use page shipped', fs.existsSync(termsPath))
const privacyHtml = fs.existsSync(privacyPath) ? fs.readFileSync(privacyPath, 'utf8') : ''
const termsHtml = fs.existsSync(termsPath) ? fs.readFileSync(termsPath, 'utf8') : ''
ok('privacy page is bilingual (AR + EN)', privacyHtml.includes('سياسة الخصوصية') && privacyHtml.includes('Privacy Policy'))
ok('terms page is bilingual (AR + EN)', termsHtml.includes('شروط الاستخدام') && termsHtml.includes('Terms of Use'))
ok('legal pages cross-link each other', privacyHtml.includes('/terms.html') && termsHtml.includes('/privacy.html'))
ok(
  'legal pages load NO third-party resources (self-contained)',
  !/(src|href)\s*=\s*["']https?:\/\//i.test(privacyHtml) && !/(src|href)\s*=\s*["']https?:\/\//i.test(termsHtml)
)
ok(
  'markdown sources exist in docs/',
  fs.existsSync(path.join(ROOT, 'docs/PRIVACY_POLICY.md')) &&
    fs.existsSync(path.join(ROOT, 'docs/TERMS_OF_USE.md'))
)

console.log(`\n${passed} passed, ${failed} failed\n`)
process.exit(failed === 0 ? 0 : 1)
