import type { ElectrobunConfig } from 'electrobun'

// The desktop app: Electrobun runs src/main in Bun and shows the window (built by Vite into out/renderer) in the
// system's webview. `pnpm build` builds both; see README.md.

export default {
  app: {
    name: 'BrainSpace',
    identifier: 'com.brainspace.app',
    version: '0.1.0',
    description: 'Spaced-repetition flashcards'
  },
  build: {
    bun: {
      entrypoint: 'src/main/index.ts',
      // only the tests use it; the app has bun:sqlite
      external: ['better-sqlite3']
    },
    copy: {
      'out/renderer': 'views/mainview',
      // the native helpers (macOS): speech recognition for the dialog mode, and PDFs; see native/build.mjs
      'build/speech': 'speech',
      'build/pdf': 'pdf'
    },
    buildFolder: 'out/app',
    artifactFolder: 'dist',
    mac: {
      icons: 'build/icon.iconset'
    },
    win: { icon: 'resources/icon.png' },
    linux: { icon: 'resources/icon.png' }
  },
  scripts: {
    preBuild: 'scripts/pre-build.ts',
    postBuild: 'scripts/info-plist.ts',
    postWrap: 'scripts/info-plist.ts'
  }
} satisfies ElectrobunConfig
