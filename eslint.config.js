import { globals, js, reactHooks, tseslint } from '@brainspace/eslint'

// `pnpm lint`. TypeScript is linted with its types (the projects in tsconfig.node.json, tsconfig.web.json and tsconfig.plugins.json),
// through typescript-eslint's own TypeScript 6 (see tools/eslint/index.js); the scripts in plain JavaScript without.
export default tseslint.config(
  {
    ignores: ['out/', 'dist/', 'build/', 'data/', 'mobile/android/', 'mobile/ios/', '.hutch/', '.cottontail-tmp/', '.claude/', 'reference/', 'native/']
  },
  js.configs.recommended,
  {
    // `let [minimum, maximum] = …` where only one of them changes later
    rules: { 'prefer-const': ['error', { destructuring: 'all' }] }
  },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.web.json', './mobile/tsconfig.json', './tsconfig.plugins.json'],
        tsconfigRootDir: import.meta.dirname
      }
    },
    rules: {
      // `_name` for a parameter a signature needs but the body does not
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      // onClick={async () => …}: React ignores the promise, and useRun shows the errors
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { attributes: false } }],
      // Electrobun's RPCSchema takes `{}` for "no requests" or "no messages"
      '@typescript-eslint/no-empty-object-type': ['error', { allowObjectTypes: 'always' }]
    }
  },
  {
    // `declare var` is how a .d.ts adds a global
    files: ['**/*.d.ts'],
    rules: { 'no-var': 'off' }
  },
  {
    // the rules of hooks, without the React Compiler's rules (refs read during render, setState in effects, …):
    // the app does not use the compiler, and keeps the latest callbacks in refs on purpose
    files: ['src/renderer/**/*.{ts,tsx}', 'plugins/*/src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn'
    },
    languageOptions: { globals: globals.browser }
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: { globals: globals.node }
  }
)
