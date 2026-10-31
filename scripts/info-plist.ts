// Runs after `electrobun build` built the app, and again after it wrapped it for release (see
// electrobun.config.ts). On macOS it adds what Electrobun's Info.plist does not have: the texts macOS shows when
// the dialog mode asks for the microphone and speech recognition, and the About window's subtitle and credits
// (resources/Credits.html).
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
  set('NSMicrophoneUsageDescription', 'BrainSpace listens to your answers in the dialog mode.')
  set('NSSpeechRecognitionUsageDescription', 'BrainSpace turns your spoken answers into text in the dialog mode.')
  set('LSApplicationCategoryType', 'public.app-category.education')
  set('NSHumanReadableCopyright', 'Learn anything, a little every day.')
  copyFileSync(join(import.meta.dirname, '..', 'resources/Credits.html'), join(bundle, 'Contents/Resources/Credits.html'))
}
