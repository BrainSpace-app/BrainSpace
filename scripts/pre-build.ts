// Runs before `electrobun build` (see electrobun.config.ts): builds what the app bundle takes from build/.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')

// the native helpers (speech recognition, PDF); macOS only, their folders stay empty elsewhere
execFileSync(process.execPath, [join(root, 'native/build.mjs')], { stdio: 'inherit' })

// macOS takes icons as .iconsets, made here from 1024 px PNGs: the app's (resources/icon.png), and the deck files'
// (resources/deck-file.png), which iconutil turns into the .icns that Finder shows for .bsdeck files
function iconset(png: string, out: string): void {
  if (existsSync(out) && statSync(out).mtimeMs > statSync(png).mtimeMs) return
  mkdirSync(out, { recursive: true })
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const name = `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`
      const px = String(size * scale)
      execFileSync('sips', ['-z', px, px, png, '--out', join(out, name)], { stdio: 'ignore' })
    }
  }
}

if (process.platform === 'darwin') {
  iconset(join(root, 'resources/icon.png'), join(root, 'build/icon.iconset'))
  const deckFile = join(root, 'build/deck-file.iconset')
  iconset(join(root, 'resources/deck-file.png'), deckFile)
  execFileSync('iconutil', ['-c', 'icns', deckFile, '-o', join(root, 'build/deck-file.icns')])
}
