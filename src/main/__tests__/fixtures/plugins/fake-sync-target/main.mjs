// A sync target that keeps its files in the plug-in's data folder.
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { serve } from './backend.mjs'

const store = join(process.env.BRAINSPACE_PLUGIN_DATA, 'store')
mkdirSync(store, { recursive: true })

const walk = (dir, base = '') =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name), `${base}${e.name}/`) : [`${base}${e.name}`]))

serve({
  'sync.target': (target, op, args) => {
    if (target !== 'disk') throw new Error(`no target ${target}`)
    if (op === 'list') return walk(store).filter((p) => p.startsWith(args.prefix)).map((path) => ({ path, size: statSync(join(store, path)).size, modified: statSync(join(store, path)).mtimeMs }))
    if (op === 'read') {
      try {
        return { base64: readFileSync(join(store, args.path)).toString('base64') }
      } catch {
        return { base64: null }
      }
    }
    if (op === 'write') {
      mkdirSync(dirname(join(store, args.path)), { recursive: true })
      writeFileSync(join(store, args.path), Buffer.from(args.base64, 'base64'))
      return {}
    }
    if (op === 'delete') {
      rmSync(join(store, args.path), { force: true })
      return {}
    }
    throw new Error(`unknown operation ${op}`)
  }
})
