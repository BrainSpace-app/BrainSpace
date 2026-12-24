// Builds the native helpers into build/ (macOS only; needs the Xcode command line tools):
// - build/pdf/brainspace-pdf: prints the study sheet into a PDF.
// - build/calendar/brainspace-calendar: connects to Apple Calendar through EventKit.
// The speech recognition helper of the dialog mode is built by the plug-in (plugins/dialog/build.mjs).
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const helpers = [
  { name: 'pdf', binary: 'brainspace-pdf', identifier: 'com.brainspace.pdf' },
  { name: 'calendar', binary: 'brainspace-calendar', identifier: 'com.brainspace.calendar', plist: 'native/calendar/Info.plist' }
]
for (const helper of helpers) mkdirSync(join(root, 'build', helper.name), { recursive: true })
if (process.platform !== 'darwin') process.exit(0)

try {
  execFileSync('xcrun', ['--find', 'swiftc'], { stdio: 'ignore' })
} catch {
  console.log('native helper: swiftc not found (xcode-select --install), skipped')
  process.exit(0)
}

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
  console.log(`native helper: built ${out}`)
}
