import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// The tests run in Node, for the whole project (vite.config.ts is the window's build).
export default defineConfig({
  // the window's `@/` imports, as in vite.config.ts
  resolve: { alias: [{ find: '@', replacement: fileURLToPath(new URL('./src/renderer/src', import.meta.url)) }] },
  test: { include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.mjs'] }
})
