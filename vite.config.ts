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
  build: { outDir: '../../out/renderer', emptyOutDir: true },
  server: { port: 5173, strictPort: true }
})
