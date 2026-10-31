// Builds the speech recognition helper into build/speech/ (macOS only; needs the Xcode command line tools).
// The Info.plist is built into the binary, so macOS can ask for the microphone and speech permissions.
// On Windows and Linux there is nothing to build: the dialog mode's speech recognition is macOS only.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'darwin') process.exit(0)

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const source = join(root, 'native/speech/main.swift')
const plist = join(root, 'native/speech/Info.plist')
const out = join(root, 'build/speech/brainspace-speech')

try {
  execFileSync('xcrun', ['--find', 'swiftc'], { stdio: 'ignore' })
} catch {
  console.log('speech helper: swiftc not found (xcode-select --install), skipped')
  process.exit(0)
}
// only when the source changed
const newer = (a, b) => statSync(a).mtimeMs > statSync(b).mtimeMs
if (existsSync(out) && newer(out, source) && newer(out, plist)) process.exit(0)

mkdirSync(dirname(out), { recursive: true })
execFileSync('swiftc', ['-O', source, '-o', out, '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist', '-Xlinker', plist], {
  stdio: 'inherit'
})
execFileSync('codesign', ['--force', '--sign', '-', '--identifier', 'com.brainspace.speech', out], { stdio: 'inherit' })
console.log(`speech helper: built ${out}`)
