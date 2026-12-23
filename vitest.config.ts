import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// The tests run in Node, for the whole project (vite.config.ts is the window's build).
export default defineConfig({
  resolve: { alias: [{ find: /^@\//, replacement: fileURLToPath(new URL('./src/renderer/src/', import.meta.url)) }] },
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'mobile/src/**/*.test.{ts,tsx}', 'scripts/**/*.test.mjs', 'plugins/**/*.test.{ts,tsx,mjs}'],
    css: { include: [/\.css\?raw$/] },
    // the slowest CI runners (Intel Mac, Windows on arm) need several times what a laptop does for the heavy tests
    testTimeout: 30_000
  }
})
