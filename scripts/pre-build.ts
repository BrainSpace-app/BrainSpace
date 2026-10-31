// Runs before `electrobun build` (see electrobun.config.ts): builds what the app bundle takes from build/.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')

// the dialog mode's speech helper; macOS only, the folder stays empty elsewhere
mkdirSync(join(root, 'build/speech'), { recursive: true })
execFileSync(process.execPath, [join(root, 'native/speech/build.mjs')], { stdio: 'inherit' })

// macOS takes the app icon as an .iconset, made here from resources/icon.png (1024 px)
const icon = join(root, 'resources/icon.png')
const iconset = join(root, 'build/icon.iconset')
if (process.platform === 'darwin' && !(existsSync(iconset) && statSync(iconset).mtimeMs > statSync(icon).mtimeMs)) {
  mkdirSync(iconset, { recursive: true })
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const name = `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`
      const px = String(size * scale)
      execFileSync('sips', ['-z', px, px, icon, '--out', join(iconset, name)], { stdio: 'ignore' })
    }
  }
}
