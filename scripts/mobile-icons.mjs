// Makes the mobile app's icons and splash screens from resources/icon.svg (see docs/mobile.md):
//
//   BRAINSPACE_CHROMIUM=/path/to/chrome node scripts/mobile-icons.mjs
//
// It needs a Chromium-based browser (Chrome, Chromium or Chrome for Testing's headless shell) to draw the SVG, and
// writes the PNGs into mobile/android/ and mobile/ios/. Run it again when the icon changes.
//
// Android masks the launcher icon to the launcher's own shape (circle, squircle, …). It takes two layers of
// 108 dp: the dark tile with its halo and stars as the background, the cards and the orbit as the foreground, small
// enough to stay inside the 66 dp circle that every mask keeps. iOS takes one square image without transparency
// and rounds its corners itself.

import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = join(import.meta.dirname, '..')
const chrome = process.env.BRAINSPACE_CHROMIUM || 'chromium'
const source = readFileSync(join(root, 'resources/icon.svg'), 'utf8')

const part = (start, end) => {
  const from = source.indexOf(start)
  const to = source.indexOf(end, from)
  if (from < 0 || to < 0) throw new Error(`resources/icon.svg: cannot find ${start}`)
  return source.slice(from, to + end.length)
}
const defs = part('<defs>', '</defs>')
const halo = part('<circle cx="512" cy="500" r="400" fill="url(#halo)"', '/>')
const stars = part('<g fill="#f4ece2"', '</g>')
// the orbit, the cards and the moon: everything after the stars
const art = source.slice(source.indexOf('<!-- the orbit'), source.lastIndexOf('</svg>'))

/** The middle of the artwork, around which the layers are cut. */
const CENTER = { x: 512, y: 520 }
const box = (size) => `${CENTER.x - size / 2} ${CENTER.y - size / 2} ${size} ${size}`
const BACKGROUND_COLOR = '#111729'

const svg = (width, height, viewBox, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${viewBox}">${defs}${body}</svg>`

/** The tile without its rounded corners, filling `viewBox`. */
const tile = (size) => {
  const [x, y] = box(size).split(' ')
  return `<rect x="${x}" y="${y}" width="${size}" height="${size}" fill="url(#tile)" />${halo}${stars}`
}

// how much of the artwork each image shows: more around it makes the artwork smaller
const FOREGROUND = 1240 // Android's layers: the orbit stays inside the 66 dp safe circle of 108 dp
const FULL = 1000 // iOS and Android's old square icons

const images = {
  background: (px) => svg(px, px, box(FOREGROUND), tile(FOREGROUND)),
  foreground: (px) => svg(px, px, box(FOREGROUND), art),
  full: (px) => svg(px, px, box(FULL), tile(FULL) + art),
  rounded: (px) =>
    svg(px, px, box(FULL), `<clipPath id="r"><rect x="${CENTER.x - FULL / 2}" y="${CENTER.y - FULL / 2}" width="${FULL}" height="${FULL}" rx="${FULL * 0.2}" /></clipPath><g clip-path="url(#r)">${tile(FULL)}${art}</g>`),
  round: (px) =>
    svg(px, px, box(FULL), `<clipPath id="c"><circle cx="${CENTER.x}" cy="${CENTER.y}" r="${FULL / 2}" /></clipPath><g clip-path="url(#c)">${tile(FULL)}${art}</g>`),
  /** The icon in the middle of a dark screen, a quarter of its shorter side. */
  splash: (width, height) => {
    const size = Math.min(width, height) / 4
    const scale = size / FULL
    const x = width / 2 - size / 2
    const y = height / 2 - size / 2
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${defs}<rect width="${width}" height="${height}" fill="${BACKGROUND_COLOR}" /><g transform="translate(${x} ${y}) scale(${scale}) translate(${FULL / 2 - CENTER.x} ${FULL / 2 - CENTER.y})"><clipPath id="r"><rect x="${CENTER.x - FULL / 2}" y="${CENTER.y - FULL / 2}" width="${FULL}" height="${FULL}" rx="${FULL * 0.2}" /></clipPath><g clip-path="url(#r)">${tile(FULL)}${art}</g></g></svg>`
  }
}

const work = mkdtempSync(join(tmpdir(), 'brainspace-icons-'))
let count = 0
/** Draws the SVG into a PNG of its size. */
function render(markup, width, height, file) {
  const page = join(work, `${count++}.svg`)
  writeFileSync(page, markup)
  execFileSync(chrome, [
    '--headless',
    '--disable-gpu',
    '--hide-scrollbars',
    '--default-background-color=00000000',
    `--window-size=${width},${height}`,
    `--screenshot=${file}`,
    pathToFileURL(page).href
  ], { stdio: 'ignore' })
}

/** A PNG's width and height, from its header. */
function sizeOf(file) {
  const header = readFileSync(file).subarray(16, 24)
  return [header.readUInt32BE(0), header.readUInt32BE(4)]
}

try {
  const res = join(root, 'mobile/android/app/src/main/res')
  // dp × density: 48 dp for the old icons, 108 dp for the layers
  const densities = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 }
  for (const [name, d] of Object.entries(densities)) {
    const dir = join(res, `mipmap-${name}`)
    render(images.foreground(108 * d), 108 * d, 108 * d, join(dir, 'ic_launcher_foreground.png'))
    render(images.background(108 * d), 108 * d, 108 * d, join(dir, 'ic_launcher_background.png'))
    render(images.rounded(48 * d), 48 * d, 48 * d, join(dir, 'ic_launcher.png'))
    render(images.round(48 * d), 48 * d, 48 * d, join(dir, 'ic_launcher_round.png'))
  }
  // the splash screens keep the sizes Capacitor made them in
  for (const dir of readdirSync(res).filter((d) => d.startsWith('drawable'))) {
    const file = join(res, dir, 'splash.png')
    try {
      const [width, height] = sizeOf(file)
      render(images.splash(width, height), width, height, file)
    } catch (e) {
      if (e.code !== 'ENOENT') throw e
    }
  }

  const assets = join(root, 'mobile/ios/App/App/Assets.xcassets')
  render(images.full(1024), 1024, 1024, join(assets, 'AppIcon.appiconset/AppIcon-512@2x.png'))
  for (const file of readdirSync(join(assets, 'Splash.imageset')).filter((f) => f.endsWith('.png')))
    render(images.splash(2732, 2732), 2732, 2732, join(assets, 'Splash.imageset', file))
  console.log(`made ${count} images`)
} finally {
  rmSync(work, { recursive: true, force: true })
}
