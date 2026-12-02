import type { CapacitorConfig } from '@capacitor/cli'

// The mobile app (Android, iOS): the window built by vite.mobile.config.ts into out/mobile. See docs/mobile.md.
const config: CapacitorConfig = {
  appId: 'io.github.brainspaceapp.brainspace',
  appName: 'BrainSpace',
  webDir: 'out/mobile'
}

export default config
