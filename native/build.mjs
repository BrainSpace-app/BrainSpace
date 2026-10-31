// Builds the native helpers into build/ (macOS only; needs the Xcode command line tools):
// - build/speech/brainspace-speech: speech recognition for the dialog mode. Its Info.plist is built into the
//   binary, so macOS can ask for the microphone and speech permissions.
// - build/pdf/brainspace-pdf: prints the study sheet into a PDF.
// On Windows and Linux there is nothing to build: the dialog mode is macOS only, and the study sheet is printed
// from the browser there.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
mkdirSync(join(root, 'build/speech'), { recursive: true })
mkdirSync(join(root, 'build/pdf'), { recursive: true })
if (process.platform !== 'darwin') process.exit(0)

try {
  execFileSync('xcrun', ['--find', 'swiftc'], { stdio: 'ignore' })
} catch {
  console.log('native helpers: swiftc not found (xcode-select --install), skipped')
  process.exit(0)
}

const helpers = [
  { name: 'speech', binary: 'brainspace-speech', identifier: 'com.brainspace.speech', plist: 'native/speech/Info.plist' },
  { name: 'pdf', binary: 'brainspace-pdf', identifier: 'com.brainspace.pdf' }
]
// only when the source changed
const newer = (a, b) => statSync(a).mtimeMs > statSync(b).mtimeMs

for (const helper of helpers) {
  const source = join(root, `native/${helper.name}/main.swift`)
  const plist = helper.plist && join(root, helper.plist)
  const out = join(root, `build/${helper.name}/${helper.binary}`)
  if (existsSync(out) && newer(out, source) && (!plist || newer(out, plist))) continue
  const embed = plist ? ['-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist', '-Xlinker', plist] : []
  execFileSync('swiftc', ['-O', source, '-o', out, ...embed], { stdio: 'inherit' })
  execFileSync('codesign', ['--force', '--sign', '-', '--identifier', helper.identifier, out], { stdio: 'inherit' })
  console.log(`native helpers: built ${out}`)
}
