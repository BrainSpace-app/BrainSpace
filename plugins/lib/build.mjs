// Builds a plug-in into a folder the app can install (see plugins/lib/README.md and specs/plugins.md).
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, createServer } from 'vite'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

/** What a window module takes from the app instead of bundling it: import name → property of `window.__brainspaceHost`. */
const HOST_GLOBALS = {
  react: 'window.__brainspaceHost.react',
  'react/jsx-runtime': 'window.__brainspaceHost.jsxRuntime',
  'react/jsx-dev-runtime': 'window.__brainspaceHost.jsxRuntime',
  'react-dom': 'window.__brainspaceHost.reactDom'
}

const quiet = { logLevel: 'warn', configFile: false, envDir: false }
const absolute = (dir, path) => (isAbsolute(path) ? path : resolve(dir, path))

async function buildBackend({ dir, outDir, backend }) {
  await build({
    ...quiet,
    root,
    ssr: { target: 'node', noExternal: true },
    resolve: { conditions: ['node'] },
    build: {
      ssr: absolute(dir, backend.entry),
      outDir,
      emptyOutDir: false,
      target: 'node22',
      minify: false,
      sourcemap: false,
      copyPublicDir: false,
      rollupOptions: {
        external: [/^node:/, /^bun:/, ...(backend.external ?? [])],
        output: { format: 'es', entryFileNames: backend.output ?? 'main.mjs', codeSplitting: false }
      }
    }
  })
}

async function buildUi({ id, dir, outDir, ui }) {
  await build({
    ...quiet,
    root,
    mode: 'production',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    resolve: { alias: [{ find: /^@\//, replacement: join(root, 'src/renderer/src') + '/' }] },
    oxc: { jsx: { runtime: 'automatic' } },
    css: { modules: { generateScopedName: (name, file) => `${id}_${name}_${hash(file + name)}` } },
    build: {
      outDir,
      emptyOutDir: false,
      target: 'es2022',
      minify: ui.minify ?? true,
      cssCodeSplit: false,
      copyPublicDir: false,
      lib: { entry: absolute(dir, ui.entry), name: 'BrainSpacePlugin', formats: ['iife'], fileName: () => 'ui.js', cssFileName: 'ui' },
      rollupOptions: {
        external: Object.keys(HOST_GLOBALS),
        onwarn(warning, warn) {
          if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning)
        },
        output: { globals: HOST_GLOBALS }
      }
    }
  })
  if (!existsSync(join(outDir, 'ui.css'))) writeFileSync(join(outDir, 'ui.css'), '')
}

function hash(text) {
  let h = 5381
  for (const c of text) h = ((h << 5) + h + c.charCodeAt(0)) >>> 0
  return h.toString(36)
}

/** The .bsplugin file's bytes: `packFolder` of the app (src/main/pluginInstall.ts, TypeScript, so loaded through Vite). */
export async function packPlugin(folder) {
  const server = await createServer({ ...quiet, root, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', optimizeDeps: { noDiscovery: true } })
  try {
    const { packFolder } = await server.ssrLoadModule('/src/main/pluginInstall.ts')
    return packFolder(folder)
  } finally {
    await server.close()
  }
}

/**
 * buildPlugin({ id, dir, backend?, ui?, copy?, target?, pack? })
 * - dir: the plug-in's folder (holds plugin.json); relative paths below are relative to it
 * - backend: { entry, external?, output? } → main.mjs, one ESM file for the app's Bun (node: and bun: stay external)
 * - ui: { entry, minify? } → ui.js (IIFE `BrainSpacePlugin`, React from the app) and ui.css
 * - copy: files or folders to copy, as 'path' or { from, to }; plugin.json is always copied
 * - target: the output folder (default build/plugins/<id>); pack: also write <target>.bsplugin (true: next to the folder)
 */
export async function buildPlugin({ id, dir, backend, ui, copy = [], target, pack = false }) {
  const outDir = resolve(root, target ?? join('build', 'plugins', id))
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })
  cpSync(join(dir, 'plugin.json'), join(outDir, 'plugin.json'))
  const manifest = JSON.parse(readFileSync(join(dir, 'plugin.json'), 'utf8'))
  if (manifest.id !== id) throw new Error(`plugin.json has the id ${manifest.id}, not ${id}`)

  if (manifest.icon) {
    mkdirSync(dirname(join(outDir, manifest.icon)), { recursive: true })
    cpSync(absolute(dir, manifest.icon), join(outDir, manifest.icon))
  }
  if (backend) await buildBackend({ dir, outDir, backend })
  if (ui) await buildUi({ id, dir, outDir, ui })
  for (const item of copy) {
    const { from, to = from } = typeof item === 'string' ? { from: item } : item
    const source = absolute(dir, from)
    if (!existsSync(source)) continue
    mkdirSync(dirname(join(outDir, to)), { recursive: true })
    cpSync(source, join(outDir, to), { recursive: true })
  }
  if (pack) {
    const file = typeof pack === 'string' ? resolve(root, pack) : `${outDir}.bsplugin`
    writeFileSync(file, await packPlugin(outDir))
    return { outDir, file }
  }
  return { outDir, file: null }
}

/** Command line of a plug-in's build.mjs: `node plugins/<id>/build.mjs [target folder] [--pack]`. */
export function cliOptions(argv = process.argv.slice(2)) {
  const pack = argv.includes('--pack')
  const target = argv.find((a) => !a.startsWith('--'))
  return { target, pack }
}
