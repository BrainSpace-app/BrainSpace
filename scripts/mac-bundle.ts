// Runs after `electrobun build` built the app, and again after it wrapped it for release (see
// electrobun.config.ts). On macOS it adds what Electrobun's Info.plist does not have (the About window's subtitle
// and credits, resources/Credits.html), then signs the bundle.
import { copyFileSync, readdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

const dir = process.env.ELECTROBUN_BUILD_DIR ?? ''
const app = readdirSync(dir).find((name) => name.endsWith('.app'))
const bundle = process.env.ELECTROBUN_WRAPPER_BUNDLE_PATH ?? (app && join(dir, app))
if (process.platform === 'darwin' && bundle) {
  const plist = join(bundle, 'Contents/Info.plist')
  const set = (key: string, value: string): void => {
    execFileSync('plutil', ['-replace', key, '-string', value, plist])
  }
  const calendarUsage = 'BrainSpace reads the calendars you select and keeps your study plan in its own Apple calendar.'
  set('NSCalendarsFullAccessUsageDescription', calendarUsage)
  set('NSCalendarsUsageDescription', calendarUsage)
  set('LSApplicationCategoryType', 'public.app-category.education')
  set('NSHumanReadableCopyright', 'Learn anything, a little every day.')
  copyFileSync(join(import.meta.dirname, '..', 'resources/Credits.html'), join(bundle, 'Contents/Resources/Credits.html'))

  // Electrobun leaves the launcher ad-hoc signed without its Info.plist, and the bun inside it signed as Oven's
  // `bun`: macOS then refuses notifications (UNErrorDomain 1) without asking. Signed as one bundle under the app's
  // identifier, it asks once and remembers the answer.
  const identifier = execFileSync('plutil', ['-extract', 'CFBundleIdentifier', 'raw', plist], { encoding: 'utf8' }).trim()
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', '--identifier', identifier, bundle])
}
