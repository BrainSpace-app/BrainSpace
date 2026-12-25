import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// The mobile app's window (Capacitor, see capacitor.config.ts and docs/mobile.md): its own screens for studying
// (mobile/src/ui, page mobile/index.html), built into out/mobile. The desktop window's modules it shows, such as a
// card's content, get the mobile bridge in place of the Electrobun one.

const path = (p: string): string => fileURLToPath(new URL(p, import.meta.url))
const desktopBridge = path('../src/renderer/src/bridge.ts')
const mobileBridge = path('./src/bridge.ts')

/** `./bridge` in the window's modules becomes mobile/src/bridge.ts. */
const mobileBridgePlugin = (): Plugin => ({
  name: 'brainspace-mobile-bridge',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    if (!importer || !source.endsWith('bridge')) return null
    const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
    return resolved?.id === desktopBridge ? mobileBridge : null
  }
})

export default defineConfig({
  root: path('.'),
  base: './',
  // import.meta.env.MODE: the window knows it is the mobile app (platform.ts)
  mode: 'mobile',
  plugins: [mobileBridgePlugin(), react()],
  resolve: {
    alias: [
      { find: '@', replacement: path('../src/renderer/src') },
      // the desktop-only parts of the modules the database worker shares with the desktop (mobile/src/node.ts)
      { find: /^node:(async_hooks|crypto|fs|module|os|path|worker_threads|zlib)$/, replacement: path('./src/node.ts') }
    ]
  },
  worker: { format: 'es' },
  // SQLite-WASM loads its .wasm file next to itself; Vite's dependency optimizer would move it
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
  build: { outDir: '../out/mobile', emptyOutDir: true, target: 'es2022' },
  server: { port: 5174, strictPort: true }
})
