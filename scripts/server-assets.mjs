// The sync server's sign-in pages use the app's look. Go can only build files from inside server/ into the
// binary, so the shared files are copied there: `pnpm server:assets` after a change to one of them. The server's
// tests compare the copies with these sources and fail when they differ.
import { copyFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const assets = join(root, 'server/internal/server/assets')
const shared = [
  ['src/renderer/src/theme.css', 'theme.css'],
  ['resources/icon.svg', 'icon.svg']
]
for (const [from, to] of shared) {
  copyFileSync(join(root, from), join(assets, to))
  console.log(`${from} -> server/internal/server/assets/${to}`)
}
