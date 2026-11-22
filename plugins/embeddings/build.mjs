// Builds the "Meaning" plug-in into a folder that can be put into <data dir>/plugins/: its script, its manifest and
// the libraries it needs, for this computer's system and processor only (ONNX Runtime ships all of them, about
// 210 MB; one is about 30 MB). The model is not included: the plug-in downloads it when the user first asks.
//
//   node plugins/embeddings/build.mjs                    → build/plugins/embeddings
//   node plugins/embeddings/build.mjs data/plugins/embeddings   (pnpm dev's data folder: the app finds it at once)
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../..')
const target = resolve(process.argv[2] ?? join(root, 'build', 'plugins', 'embeddings'))

// keep a downloaded model when building again into the same folder
const models = join(target, 'models')
const keep = existsSync(models) ? join(target, '..', '.models-kept') : null
if (keep) cpSync(models, keep, { recursive: true })
rmSync(target, { recursive: true, force: true })
mkdirSync(target, { recursive: true })
for (const file of ['plugin.json', 'main.mjs', 'package.json']) cpSync(join(here, file), join(target, file))

// npm, not pnpm: a plain node_modules folder that works wherever the folder is copied
execFileSync('npm', ['install', '--omit=dev', '--no-audit', '--no-fund', '--no-package-lock'], { cwd: target, stdio: 'inherit' })

// what this system does not need: the browser runtime, and ONNX Runtime for other systems and processors
const modules = join(target, 'node_modules')
rmSync(join(modules, 'onnxruntime-web'), { recursive: true, force: true })
const bins = join(modules, 'onnxruntime-node', 'bin', 'napi-v3')
if (existsSync(bins)) {
  for (const system of readdirSync(bins)) {
    if (system !== process.platform) rmSync(join(bins, system), { recursive: true, force: true })
    else for (const arch of readdirSync(join(bins, system))) if (arch !== process.arch) rmSync(join(bins, system, arch), { recursive: true, force: true })
  }
}

// transformers.js: only its Node build (it also ships browser builds, a WebAssembly runtime and source maps)
const dist = join(modules, '@huggingface', 'transformers', 'dist')
if (existsSync(dist)) {
  for (const file of readdirSync(dist)) if (!/^transformers\.node\.(mjs|cjs)$/.test(file)) rmSync(join(dist, file), { recursive: true, force: true })
}
rmSync(join(modules, '@types'), { recursive: true, force: true })

if (keep) {
  cpSync(keep, models, { recursive: true })
  rmSync(keep, { recursive: true, force: true })
}
console.log(`plug-in built: ${target}`)
