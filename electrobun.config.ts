import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import type { ElectrobunConfig } from 'electrobun'

// The desktop app: Electrobun runs src/main in Bun and shows the window (built by Vite into out/renderer) in the
// system's webview. `pnpm build` builds both; see README.md.

/**
 * The macOS icon. resources/BrainSpace.icon (Icon Composer) has its own look for the dark and tinted icon
 * styles of macOS 26, which would otherwise turn the icon black and white; it needs Xcode's actool to build.
 * Without Xcode, the plain icon set made from resources/icon.png (scripts/pre-build.ts).
 */
function macIcon(): string {
  try {
    execFileSync('xcrun', ['--find', 'actool'], { stdio: 'ignore' })
    return 'resources/BrainSpace.icon'
  } catch {
    return 'build/icon.iconset'
  }
}

// one version for the app, its packages and the release tag: package.json's
const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }

export default {
  app: {
    name: 'BrainSpace',
    identifier: 'com.brainspace.app',
    version,
    description: 'Spaced-repetition flashcards',
    // deck files (src/main/deckFile.ts) open in the app; their icon is made by scripts/pre-build.ts (macOS only)
    fileAssociations: [{ ext: ['bsdeck'], name: 'BrainSpace Deck', role: 'Editor', icon: 'build/deck-file.icns' }]
  },
  build: {
    bun: {
      entrypoint: 'src/main/index.ts',
      // only the tests use it; the app has bun:sqlite
      external: ['better-sqlite3']
    },
    copy: {
      ...(process.env.BRAINSPACE_RENDERER_URL ? {} : { 'out/renderer': 'views/mainview' }),
      // the native helpers (macOS): speech recognition for the dialog mode, and PDFs; see native/build.mjs
      'build/speech': 'speech',
      'build/pdf': 'pdf'
    },
    buildFolder: 'out/app',
    artifactFolder: 'dist',
    mac: {
      icons: process.platform === 'darwin' ? macIcon() : 'build/icon.iconset'
    },
    // Windows makes an .ico from it, whose PNG images may be at most 256 px
    win: { icon: 'resources/icon-256.png' },
    linux: { icon: 'resources/icon.png' }
  },
  scripts: {
    preBuild: 'scripts/pre-build.ts',
    postBuild: 'scripts/info-plist.ts',
    postWrap: 'scripts/info-plist.ts'
  }
} satisfies ElectrobunConfig
