import type { CapacitorConfig } from '@capacitor/cli'
import packageJson from './package.json' with { type: 'json' }
import { mobileAppId } from './scripts/lib/mobileIdentity.ts'

// The mobile app (Android, iOS), in mobile/: the window built by mobile/vite.config.ts into out/mobile. Capacitor runs
// from the folder with package.json, so this file stays here. See docs/mobile.md.
const config: CapacitorConfig = {
  appId: mobileAppId(packageJson.repository),
  appName: 'BrainSpace',
  webDir: 'out/mobile',
  loggingBehavior: 'none',
  android: { path: 'mobile/android' },
  ios: { path: 'mobile/ios' },
  // the window ends above the on-screen keyboard, so a sheet's fields and buttons stay in view
  plugins: { Keyboard: { resize: 'native' } }
}

export default config
