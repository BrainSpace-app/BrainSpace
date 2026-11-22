import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { electrobunViteAliases } from './.hutch/devkit/api/config/electrobun-vite.ts'

/** With BRAINSPACE_LICENSES set, writes there which packages the window's bundle took code from (scripts/licenses.mjs). */
function bundledPackages(file: string | undefined): Plugin[] {
  if (!file) return []
  return [
    {
      name: 'brainspace-bundled-packages',
      generateBundle(_, bundle) {
        const dirs = new Set<string>()
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== 'chunk') continue
          for (const id of Object.keys(chunk.modules)) {
            const match = /^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(id.replace(/\\/g, '/'))
            if (match) dirs.add(match[1])
          }
        }
        const packages = [...dirs].map((dir) => {
          const pkg = JSON.parse(readFileSync(`${dir}/package.json`, 'utf8')) as { name: string; version: string }
          return { name: pkg.name, version: pkg.version, path: dir }
        })
        writeFileSync(file, JSON.stringify(packages))
      }
    }
  ]
}

// The window (src/renderer), built into out/renderer, which electrobun.config.ts copies into the app.
export default defineConfig({
  root: 'src/renderer',
  // the app loads it from views://mainview/
  base: './',
  plugins: [react(), ...bundledPackages(process.env.BRAINSPACE_LICENSES)],
  resolve: {
    alias: [
      ...electrobunViteAliases('.hutch/devkit'),
      { find: '@', replacement: fileURLToPath(new URL('./src/renderer/src', import.meta.url)) }
    ]
  },
  build: {
    outDir: '../../out/renderer',
    emptyOutDir: true,
    // the window loads its scripts from the app bundle, not over the network: the formula renderer (math) and
    // the code highlighter are large and load when first needed, the main script is about 1.5 MB
    chunkSizeWarningLimit: 2000
  },
  server: { port: 5173, strictPort: true }
})
