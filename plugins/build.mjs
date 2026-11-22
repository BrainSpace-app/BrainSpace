// Builds every plug-in that has a build.mjs into build/plugins/<id>/ and packs build/plugins/<id>.bsplugin.
//   node plugins/build.mjs [id ...]
// The Meaning plug-in (embeddings) is built on its own, it installs its libraries with npm: node plugins/embeddings/build.mjs
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const own = new Set(['embeddings', 'lib'])
const wanted = process.argv.slice(2)
const ids = readdirSync(here, { withFileTypes: true })
  .filter((e) => e.isDirectory() && existsSync(join(here, e.name, 'build.mjs')) && (wanted.length ? wanted.includes(e.name) : !own.has(e.name)))
  .map((e) => e.name)
for (const id of ids) execFileSync(process.execPath, [join(here, id, 'build.mjs'), '--pack'], { stdio: 'inherit' })
if (!ids.length) console.log('no plug-ins to build')
