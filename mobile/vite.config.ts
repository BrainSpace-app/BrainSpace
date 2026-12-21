import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// The mobile app's window (Capacitor, see capacitor.config.ts and docs/mobile.md): the same window as the desktop's
// (vite.config.ts at the top), built into out/mobile, with the mobile bridge in place of the Electrobun one.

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

/**
 * The page for a phone: a viewport that fills the screen, and a content security policy that lets SQLite's
 * WebAssembly compile. Images come from the app's own origin (Capacitor's file URLs), not the desktop's local server.
 */
const mobileHtmlPlugin = (): Plugin => ({
  name: 'brainspace-mobile-html',
  transformIndexHtml: (html) =>
    html
      .replace(
        /<meta\s+http-equiv="Content-Security-Policy"[^>]*>/,
        `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; media-src blob:" />`
      )
      .replace('<meta charset="UTF-8" />', '<meta charset="UTF-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />')
})

export default defineConfig({
  root: path('../src/renderer'),
  base: './',
  // import.meta.env.MODE: the window knows it is the mobile app (platform.ts)
  mode: 'mobile',
  plugins: [mobileBridgePlugin(), mobileHtmlPlugin(), react()],
  resolve: {
    alias: [
      { find: '@', replacement: path('../src/renderer/src') },
      // the desktop-only parts of the modules the database worker shares with the desktop (mobile/src/node.ts)
      { find: /^node:(async_hooks|crypto|fs|module|os|path|worker_threads)$/, replacement: path('./src/node.ts') }
    ]
  },
  worker: { format: 'es' },
  // SQLite-WASM loads its .wasm file next to itself; Vite's dependency optimizer would move it
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
  build: { outDir: '../../out/mobile', emptyOutDir: true, target: 'es2022' },
  server: { port: 5174, strictPort: true }
})
