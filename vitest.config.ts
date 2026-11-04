import { defineConfig } from 'vitest/config'

// The tests run in Node, for the whole project (vite.config.ts is the window's build).
export default defineConfig({
  test: { include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.mjs'] }
})
