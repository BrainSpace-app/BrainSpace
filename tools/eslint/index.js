// ESLint's plugins for eslint.config.js, in a package of their own: typescript-eslint parses and type-checks
// with TypeScript's JavaScript API, which TypeScript 7 (the project's, a native compiler) no longer has. Its peer
// `typescript` resolves to this package's TypeScript 6, the project's tsc stays on 7.
export { default as js } from '@eslint/js'
export { default as reactHooks } from 'eslint-plugin-react-hooks'
export { default as globals } from 'globals'
export { default as tseslint } from 'typescript-eslint'
