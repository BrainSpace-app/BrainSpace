#!/usr/bin/env node
// Checks that a packaged app carries only native code for the system and architecture it was packaged for:
// - exactly one Bun binary (it runs the main process, and its bun:sqlite is the app's SQLite), built for it;
// - no better-sqlite3 and no other Node addon (.node): only the tests use better-sqlite3, it is `external` in
//   electrobun.config.ts, and an addon in the package would be a prebuild for whatever system ran pnpm install;
// - every other executable and library (ELF, Mach-O, PE: the launcher, Electrobun's libraries, the native
//   helpers) built for it too.
//
//   node scripts/check-binaries.mjs <path> [--platform linux|darwin|win32] [--arch x64|arm64]
//
// <path> is an app folder (e.g. out/app/stable-linux-x64), or a package: .tar.zst (Electrobun's update archive),
// .zip, .deb, .AppImage (run with --appimage-extract, so only on a matching machine), .dmg (only on macOS).
// Archives inside it, such as the installer's payload, are not opened. Without --platform/--arch the current
// system is expected. Exit code 0 if the check passes, 1 if not, 2 on wrong usage.
import { execFileSync } from 'node:child_process'
import { closeSync, existsSync, mkdtempSync, openSync, readSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, relative, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'
import { extractTarZst, unpackPackage } from './lib/archive.mjs'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { platform: { type: 'string', default: process.platform }, arch: { type: 'string', default: process.arch } }
})
if (positionals.length !== 1) {
  console.error('usage: check-binaries.mjs <app folder or package> [--platform <p>] [--arch <a>]')
  process.exit(2)
}
const target = resolve(positionals[0])
const expected = `${values.platform}-${values.arch}`
if (!existsSync(target)) {
  console.error(`not found: ${target}`)
  process.exit(2)
}

const cleanups = []
process.on('exit', () => cleanups.forEach((fn) => fn()))
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-check-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'], ...opts })

/** The package's contents as a folder. */
function contents(path) {
  if (statSync(path).isDirectory()) return path
  const name = basename(path).toLowerCase()
  const dir = tempDir()
  if (/\.(tar\.zst|zip|deb)$/.test(name)) unpackPackage(path, dir)
  else if (name.endsWith('.appimage')) {
    // the AppImage unpacks itself into ./squashfs-root
    run(path, ['--appimage-extract'], { cwd: dir, stdio: 'ignore' })
  } else if (name.endsWith('.dmg')) {
    if (process.platform !== 'darwin') throw new Error('.dmg can only be checked on macOS')
    const mount = join(dir, 'mount')
    run('hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mount, path])
    cleanups.unshift(() => run('hdiutil', ['detach', mount, '-force']))
    return mount
  } else throw new Error(`unsupported package type: ${path}`)
  return dir
}

/** All files below dir (not following symlinks), as absolute paths. */
function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (entry.isFile()) out.push(full)
  }
  return out
}

const MACHO_CPU = { 0x01000007: 'x64', 0x0100000c: 'arm64' }

/** The system-arch(s) an ELF, Mach-O or PE file is built for, or null for any other file. */
function binaryTargets(file) {
  const fd = openSync(file, 'r')
  try {
    return targetsOf(fd)
  } finally {
    closeSync(fd)
  }
}

function targetsOf(fd) {
  const b = Buffer.alloc(4096)
  const n = readSync(fd, b, 0, b.length, 0)
  if (n < 64) return null
  if (b.readUInt32BE(0) === 0x7f454c46) {
    const machine = b.readUInt16LE(18)
    return [`linux-${{ 0x3e: 'x64', 0xb7: 'arm64' }[machine] ?? `elf-0x${machine.toString(16)}`}`]
  }
  if (b.readUInt32LE(0) === 0xfeedfacf) {
    const cpu = b.readUInt32LE(4)
    return [`darwin-${MACHO_CPU[cpu] ?? `macho-0x${cpu.toString(16)}`}`]
  }
  // a universal binary: one entry per architecture
  if (b.readUInt32BE(0) === 0xcafebabe && b.readUInt32BE(4) < 20) {
    const count = b.readUInt32BE(4)
    return Array.from({ length: count }, (_, i) => {
      const cpu = b.readUInt32BE(8 + i * 20)
      return `darwin-${MACHO_CPU[cpu] ?? `macho-0x${cpu.toString(16)}`}`
    })
  }
  if (b.readUInt16BE(0) === 0x4d5a) {
    // the PE header can be anywhere in the file: the DOS header says where
    const pe = Buffer.alloc(6)
    if (readSync(fd, pe, 0, pe.length, b.readUInt32LE(0x3c)) < pe.length || pe.readUInt32BE(0) !== 0x50450000) return null
    const machine = pe.readUInt16LE(4)
    return [`win32-${{ 0x8664: 'x64', 0xaa64: 'arm64' }[machine] ?? `pe-0x${machine.toString(16)}`}`]
  }
  return null
}

let root
try {
  root = contents(target)
} catch (e) {
  console.error(String(e.message ?? e))
  process.exit(1)
}

const problems = []
const files = walk(root)
// where each unpacked archive's files are, to name them
const unpacked = new Map([[root, '']])
// a stable build's app (in out/app/, and the one in the .dmg) is a launcher that unpacks the app from
// Resources/<hash>.tar.zst on first start: look inside
for (const archive of files.filter((f) => f.endsWith('.tar.zst'))) {
  const inner = tempDir()
  extractTarZst(archive, inner)
  unpacked.set(inner, `${relative(root, archive)} > `)
  files.push(...walk(inner))
}
const rel = (f) => {
  for (const [dir, label] of unpacked) if (f.startsWith(dir + sep)) return label + relative(dir, f)
  return f
}

for (const f of files)
  if (f.endsWith('.node') || /[/\\](better-sqlite3|node_modules)[/\\]/.test(f)) problems.push(`Node addon or package in the app: ${rel(f)}`)

const natives = files.map((f) => ({ file: f, targets: binaryTargets(f) })).filter((x) => x.targets)
for (const { file, targets } of natives)
  if (!targets.includes(expected)) problems.push(`${rel(file)} is built for ${targets.join(', ')}, expected ${expected}`)

const buns = natives.filter(({ file }) => /^bun(\.exe)?$/i.test(basename(file)))
// Windows' installer keeps the app in a payload of its own format
const installer = /-setup\.zip$/i.test(target)
if (installer && !buns.length) console.log('no Bun binary visible in the installer (its payload is not opened)')
else if (buns.length !== 1) problems.push(`expected one Bun binary, found ${buns.length}`)
for (const { file, targets } of buns) console.log(`${rel(file)}: ${targets.join(', ')}`)
console.log(`${natives.length} native files checked`)

if (problems.length) {
  for (const p of problems) console.error(`FAIL ${p}`)
  process.exit(1)
}
console.log(`OK only ${expected} binaries, one Bun, no Node addons in ${basename(target)}`)
