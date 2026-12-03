// Builds the Study time plug-in:
//   node plugins/study-time/build.mjs [target folder] [--pack]   → build/plugins/study-time (and study-time.bsplugin with --pack)
//   node plugins/study-time/build.mjs data/plugins/study-time    (pnpm dev's data folder)
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildPlugin, cliOptions } from '../lib/build.mjs'

const dir = dirname(fileURLToPath(import.meta.url))

export async function buildStudyTime({ target, pack } = {}) {
  const result = await buildPlugin({
    id: 'study-time',
    dir,
    backend: { entry: 'src/main.ts' },
    ui: { entry: 'src/ui.tsx' },
    target,
    pack
  })
  console.log(`plug-in built: ${result.outDir}${result.file ? ` and ${result.file}` : ''}`)
  return result
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await buildStudyTime(cliOptions())
