// Builds the Dialog mode plug-in:
//   node plugins/dialog/build.mjs [target folder] [--pack]      → build/plugins/dialog (and dialog.bsplugin with --pack)
//   node plugins/dialog/build.mjs data/plugins/dialog           (pnpm dev's data folder)
// On macOS it also compiles the speech recognition helper (native/speech) with swiftc, into build/dialog-speech.
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildPlugin, cliOptions } from '../lib/build.mjs'

const dir = dirname(fileURLToPath(import.meta.url))
const speech = join(dir, 'native', 'speech')
const compiled = join(dir, '..', '..', 'build', 'dialog-speech')

/** The helper's binary, built into build/dialog-speech; null where it cannot be built (not macOS, or no Xcode command line tools). */
function buildSpeechHelper() {
  if (process.platform !== 'darwin') return null
  try {
    execFileSync('xcrun', ['--find', 'swiftc'], { stdio: 'ignore' })
  } catch {
    console.log('dialog plug-in: swiftc not found (xcode-select --install), speech recognition skipped')
    return null
  }
  const out = join(compiled, 'brainspace-speech')
  const newer = (a, b) => statSync(a).mtimeMs > statSync(b).mtimeMs
  if (!existsSync(out) || !newer(out, join(speech, 'main.swift')) || !newer(out, join(speech, 'Info.plist'))) {
    mkdirSync(compiled, { recursive: true })
    // the Info.plist is built into the binary, so that macOS can ask for the microphone and speech permissions
    execFileSync('swiftc', ['-O', join(speech, 'main.swift'), '-o', out, '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist', '-Xlinker', join(speech, 'Info.plist')], { stdio: 'inherit' })
    execFileSync('codesign', ['--force', '--sign', '-', '--identifier', 'com.brainspace.speech', out], { stdio: 'inherit' })
  }
  chmodSync(out, 0o755)
  return out
}

export async function buildDialog({ target, pack } = {}) {
  const helper = buildSpeechHelper()
  const result = await buildPlugin({
    id: 'dialog',
    dir,
    backend: { entry: 'src/main.ts' },
    ui: { entry: 'src/ui.tsx' },
    copy: helper ? [{ from: helper, to: 'native/speech/brainspace-speech' }] : [],
    target,
    pack
  })
  console.log(`plug-in built: ${result.outDir}${result.file ? ` and ${result.file}` : ''}`)
  return result
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await buildDialog(cliOptions())
