#!/usr/bin/env node
// Renders the Royal crest (public/icon.svg) into crisp PNG assets for:
//   · PWA manifest icons (192 / 512 / 512 maskable)
//   · Android launcher icons (mdpi→xxxhdpi + adaptive foreground)
// Run: npm run icons   (requires `sharp`, a devDependency)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SVG = path.join(ROOT, 'public', 'icon.svg')

const { default: sharp } = await import('sharp')

if (!fs.existsSync(SVG)) {
  console.error(`✗ missing ${SVG}`)
  process.exit(1)
}

const svg = fs.readFileSync(SVG)

async function render(out, size, { pad = 0, bg = null } = {}) {
  fs.mkdirSync(path.dirname(out), { recursive: true })
  let img = sharp(svg, { density: 300 })
    .resize(size, size, { fit: 'contain', background: bg || { r: 7, g: 7, b: 9, alpha: 1 } })

  if (pad > 0) {
    // Maskable-safe: shrink crest to center, solid obsidian field around it.
    const inner = Math.round(size * (1 - pad * 2))
    const crest = await sharp(svg, { density: 300 })
      .resize(inner, inner, { fit: 'contain', background: { r: 7, g: 7, b: 9, alpha: 1 } })
      .png()
      .toBuffer()
    img = sharp({
      create: { width: size, height: size, channels: 4, background: { r: 7, g: 7, b: 9, alpha: 1 } }
    }).composite([{ input: crest, gravity: 'centre' }])
  }

  await img.png().toFile(out)
  console.log(`  • ${path.relative(ROOT, out)} (${size}×${size})`)
}

console.log('Rendering PWA icons…')
await render(path.join(ROOT, 'public', 'icons', 'icon-192.png'), 192)
await render(path.join(ROOT, 'public', 'icons', 'icon-512.png'), 512)
await render(path.join(ROOT, 'public', 'icons', 'icon-512-maskable.png'), 512, { pad: 0.18 })

const ANDROID = path.join(ROOT, 'android', 'app', 'src', 'main', 'res')
if (fs.existsSync(ANDROID)) {
  console.log('Rendering Android launcher icons…')
  const dens = [
    ['mdpi', 48],
    ['hdpi', 72],
    ['xhdpi', 96],
    ['xxhdpi', 144],
    ['xxxhdpi', 192]
  ]
  const fg = [
    ['mdpi', 108],
    ['hdpi', 162],
    ['xhdpi', 216],
    ['xxhdpi', 324],
    ['xxxhdpi', 432]
  ]
  for (const [d, px] of dens) {
    await render(path.join(ANDROID, `mipmap-${d}`, 'ic_launcher.png'), px)
    await render(path.join(ANDROID, `mipmap-${d}`, 'ic_launcher_round.png'), px)
  }
  // Adaptive-icon foreground (safe zone ≈ 66% of the 108dp canvas)
  for (const [d, px] of fg) {
    await render(path.join(ANDROID, `mipmap-${d}`, 'ic_launcher_foreground.png'), px, { pad: 0.22 })
  }
  // Splash: centered crest on obsidian field (density variants removed —
  // one high-res default scales cleanly across densities)
  await render(path.join(ANDROID, 'drawable', 'splash.png'), 512)
}

console.log('✓ icons generated')
