import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { electrobunViteAliases } from './.hutch/devkit/api/config/electrobun-vite.ts'

// The window (src/renderer), built into out/renderer, which electrobun.config.ts copies into the app.
export default defineConfig({
  root: 'src/renderer',
  // the app loads it from views://mainview/
  base: './',
  plugins: [react()],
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
