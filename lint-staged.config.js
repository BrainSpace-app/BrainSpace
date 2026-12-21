export default {
  '*.{ts,tsx,js,mjs,cjs}': [() => 'pnpm typecheck', 'eslint --fix --no-warn-ignored', 'vitest related --run --passWithNoTests']
}
