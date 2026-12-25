// Writes docs/help/licenses.md, the help page "Third-party licenses": every open-source package whose code is in the
// app, with its license text. The window's packages are the ones its Vite build really bundles (vite.config.ts,
// BRAINSPACE_LICENSES); the main process's are the app's production dependencies; Bun and Electrobun run it.
//
//   node scripts/licenses.mjs           write the page
//   node scripts/licenses.mjs --check   fail when the page is not what it would be written as (CI)
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const PAGE = join(root, 'docs/help/licenses.md')

/** The packages the window's bundle takes code from. */
function windowPackages() {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-licenses-'))
  try {
    const list = join(dir, 'packages.json')
    execFileSync('pnpm', ['exec', 'vite', 'build', '--outDir', join(dir, 'out'), '--emptyOutDir', '--logLevel', 'error'], {
      cwd: root,
      stdio: ['ignore', 'ignore', 'inherit'],
      env: { ...process.env, BRAINSPACE_LICENSES: list }
    })
    return JSON.parse(readFileSync(list, 'utf8'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** The app's production dependencies with theirs, which the main process is built from. */
function mainPackages() {
  const out = execFileSync('pnpm', ['licenses', 'list', '--prod', '--json', '--filter', 'brainspace'], { cwd: root, encoding: 'utf8' })
  return Object.values(JSON.parse(out)).flatMap((list) =>
    list.flatMap((p) => p.versions.map((version, i) => ({ name: p.name, version, path: p.paths[i] ?? p.paths[0] })))
  )
}

const electrobun = () => {
  const path = join(root, 'node_modules/electrobun')
  const pkg = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'))
  return { name: 'electrobun', version: pkg.version, path }
}

const LICENSE_FILE = /^(licen[cs]e|copying|notice)(\.[a-z]+)?$/i

const LICENSES_IN_FOLDERS = {
  'pdfjs-dist': [
    'cmaps/LICENSE',
    'standard_fonts/LICENSE_FOXIT',
    'standard_fonts/LICENSE_LIBERATION',
    ...['JBIG2', 'OPENJPEG', 'QCMS', 'PDFJS_JBIG2', 'PDFJS_OPENJPEG', 'PDFJS_QCMS'].map((part) => `wasm/LICENSE_${part}`)
  ]
}

/** The package's license and its text: the license files it ships, else its package.json's field only. */
function details({ name, version, path }) {
  const pkg = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'))
  const license = typeof pkg.license === 'string' ? pkg.license : (pkg.license?.type ?? pkg.licenses?.map((l) => l.type).join(' OR ') ?? 'see its files')
  const files = [...readdirSync(path).filter((f) => LICENSE_FILE.test(f)).sort(), ...(LICENSES_IN_FOLDERS[name] ?? [])]
  const text = files.map((f) => readFileSync(join(path, f), 'utf8').replace(/\r\n/g, '\n').trim()).join('\n\n')
  const home = typeof pkg.homepage === 'string' ? pkg.homepage : typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url
  return { name, version, license, text, home: home?.replace(/^git\+/, '').replace(/\.git$/, '') }
}

// Bun is the app's runtime, built into it, not an npm package of the project
const BUN = {
  name: 'Bun',
  version: 'the runtime of the app',
  license: 'MIT, with parts under other licenses (among them WebKit’s JavaScriptCore, LGPL-2.1)',
  home: 'https://github.com/oven-sh/bun/blob/main/LICENSE.md',
  text: 'Bun is licensed under the MIT license. It contains code under other licenses, listed with their texts at https://github.com/oven-sh/bun/blob/main/LICENSE.md, among them WebKit’s JavaScriptCore under the GNU Lesser General Public License 2.1.'
}

const SOUNDS = [
  { file: 'music.mp3', title: 'Ambient Space 4', author: 'DylanTheFish', id: 442181 },
  { file: 'whoosh.mp3', title: 'quick woosh', author: 'florianreichelt', id: 683101 },
  { file: 'sparkle.mp3', title: 'achievement-sparkle', author: 'SkySpeira', id: 715067 }
]

function page() {
  const all = new Map()
  for (const p of [...windowPackages(), ...mainPackages(), electrobun()]) {
    if (p.name === 'brainspace' || !existsSync(join(p.path, 'package.json'))) continue
    all.set(`${p.name}@${p.version}`, p)
  }
  const packages = [...all.values()].map(details).sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
  packages.push(BUN)

  // each different text once, with the packages that come with it
  const texts = new Map()
  for (const p of packages) {
    const key = p.text || `(${p.license}: the package has no license file of its own)`
    texts.set(key, [...(texts.get(key) ?? []), p])
  }
  const cell = (s) => String(s).replace(/\|/g, '\\|')
  const lines = [
    '# Third-party licenses',
    '',
    'BrainSpace is free software under the GNU Affero General Public License 3.0. It is built with the open-source',
    `parts below, ${packages.length} in all, whose code is in the app. Each is listed with its license, and the license texts`,
    'follow, each one once with the parts that come with it.',
    '',
    '<!-- Written by scripts/licenses.mjs (pnpm licenses); do not change it by hand. -->',
    '',
    '## The parts',
    '',
    '| Part | Version | License |',
    '| --- | --- | --- |',
    ...packages.map((p) => `| ${cell(p.name)} | ${cell(p.version)} | ${cell(p.license)} |`),
    '',
    '## Sounds',
    '',
    'The introduction’s sounds come from Freesound and are in the public domain (Creative Commons 0).',
    '',
    '| Sound | By | Source |',
    '| --- | --- | --- |',
    ...SOUNDS.map((s) => `| ${s.title} | ${s.author} | https://freesound.org/s/${s.id}/ |`),
    '',
    '## The license texts',
    ''
  ]
  for (const [text, users] of texts) {
    lines.push(`For ${users.map((u) => `**${u.name}**`).join(', ')}:`, '', '```text', text.replace(/```/g, "'''"), '```', '')
  }
  return lines.join('\n')
}

const written = page()
if (process.argv.includes('--check')) {
  const now = existsSync(PAGE) ? readFileSync(PAGE, 'utf8') : ''
  if (now !== written) {
    console.error('docs/help/licenses.md is behind the dependencies: run `pnpm licenses` and commit it.')
    process.exit(1)
  }
  console.log('docs/help/licenses.md is up to date')
} else {
  writeFileSync(PAGE, written)
  console.log(`Wrote docs/help/licenses.md`)
}
