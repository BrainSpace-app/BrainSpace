// Runs before `electrobun build` (see electrobun.config.ts): builds what the app bundle takes from build/.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')

// the native helper that prints PDFs; macOS only, its folder stays empty elsewhere
execFileSync(process.execPath, [join(root, 'native/build.mjs')], { stdio: 'inherit' })

// macOS takes icons as .iconsets, made here from 1024 px PNGs: the app's (resources/icon.png), and the deck files'
// (resources/deck-file.png), which iconutil turns into the .icns that Finder shows for .bsdeck files, and the space files'
// (resources/space-file.png) for .bsspace files, and the plug-in files' (resources/plugin-file.png) for .bsplugin files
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
  // only when it changed: electrobun.config.ts names this file, so `electrobun dev --watch` would see it written
  // on every build and rebuild again and again, closing and reopening the app each time
  const icns = join(root, 'build/deck-file.icns')
  if (!existsSync(icns) || statSync(icns).mtimeMs < statSync(deckFile).mtimeMs) execFileSync('iconutil', ['-c', 'icns', deckFile, '-o', icns])
  const spaceFile = join(root, 'build/space-file.iconset')
  iconset(join(root, 'resources/space-file.png'), spaceFile)
  const spaceIcns = join(root, 'build/space-file.icns')
  if (!existsSync(spaceIcns) || statSync(spaceIcns).mtimeMs < statSync(spaceFile).mtimeMs) execFileSync('iconutil', ['-c', 'icns', spaceFile, '-o', spaceIcns])
  const pluginFile = join(root, 'build/plugin-file.iconset')
  iconset(join(root, 'resources/plugin-file.png'), pluginFile)
  const pluginIcns = join(root, 'build/plugin-file.icns')
  if (!existsSync(pluginIcns) || statSync(pluginIcns).mtimeMs < statSync(pluginFile).mtimeMs) execFileSync('iconutil', ['-c', 'icns', pluginFile, '-o', pluginIcns])
}
