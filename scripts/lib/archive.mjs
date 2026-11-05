// Unpacks the app's packages for scripts/package.mjs, check-binaries.mjs and smoke.mjs. Electrobun's update
// archive (.tar.zst, the whole app) and .zip files are read without system tools: Windows has no zstd, and the
// same code then unpacks them on every system.
import { execFileSync } from 'node:child_process'
import { chmodSync, lstatSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, normalize, relative, sep } from 'node:path'
import { unzipSync } from 'fflate'
import { decompress } from 'fzstd'

const field = (block, start, length) => {
  const bytes = block.subarray(start, start + length)
  const end = bytes.indexOf(0)
  return new TextDecoder().decode(end < 0 ? bytes : bytes.subarray(0, end))
}
const octal = (block, start, length) => parseInt(field(block, start, length).trim() || '0', 8)

/**
 * The entries of a .tar.zst: { path, type: 'file' | 'dir' | 'symlink', mode, data, link }. Reads ustar, with the
 * GNU (L) and pax (x) records for long names.
 */
export function readTarZst(file) {
  const tar = decompress(readFileSync(file))
  const entries = []
  let longName = null
  for (let at = 0; at + 512 <= tar.length; ) {
    const block = tar.subarray(at, at + 512)
    if (block.every((b) => b === 0)) break
    const size = octal(block, 124, 12)
    const type = String.fromCharCode(block[156] || 48)
    const data = tar.subarray(at + 512, at + 512 + size)
    at += 512 + Math.ceil(size / 512) * 512
    if (type === 'L') {
      longName = field(data, 0, data.length)
      continue
    }
    if (type === 'x') {
      const path = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(new TextDecoder().decode(data))
      if (path) longName = path[1]
      continue
    }
    if (type === 'g') continue
    const prefix = field(block, 345, 155)
    const path = longName ?? (prefix ? `${prefix}/${field(block, 0, 100)}` : field(block, 0, 100))
    longName = null
    const mode = octal(block, 100, 8)
    if (type === '5') entries.push({ path, type: 'dir', mode })
    else if (type === '2') entries.push({ path, type: 'symlink', mode, link: field(block, 157, 100) })
    else if (type === '0' || type === '7') entries.push({ path, type: 'file', mode, data })
    else throw new Error(`${file}: unsupported tar entry type ${type} (${path})`)
  }
  return entries
}

/** Unpacks a .tar.zst into dir, keeping the executable bits. */
export function extractTarZst(file, dir) {
  for (const entry of readTarZst(file)) {
    const target = normalize(join(dir, entry.path))
    if (!target.startsWith(normalize(dir) + sep) && target !== normalize(dir)) throw new Error(`unsafe path ${entry.path}`)
    // an entry never goes through a symlink, which could lead out of dir; a symlink itself only stays a link
    let at = dir
    for (const part of relative(dir, target).split(sep)) {
      at = join(at, part)
      if (lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`unsafe path ${entry.path}: ${part} is a symlink`)
    }
    if (entry.type === 'dir') {
      mkdirSync(target, { recursive: true })
      continue
    }
    mkdirSync(dirname(target), { recursive: true })
    if (entry.type === 'symlink') symlinkSync(entry.link, target)
    else {
      writeFileSync(target, entry.data)
      if (process.platform !== 'win32') chmodSync(target, entry.mode & 0o777)
    }
  }
}

/** Writes a file below dir, refusing paths that lead out of it. */
function writeBelow(dir, path, data) {
  const target = normalize(join(dir, path))
  if (!target.startsWith(normalize(dir) + sep)) throw new Error(`unsafe path ${path}`)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, data)
  return target
}

/**
 * Unpacks a package into the empty folder dir: .tar.zst, .zip (files only, without executable bits: the zip is
 * Windows'), or .deb (with dpkg-deb, so on Linux).
 */
export function unpackPackage(path, dir) {
  const name = basename(path).toLowerCase()
  if (name.endsWith('.tar.zst')) extractTarZst(path, dir)
  else if (name.endsWith('.zip')) {
    for (const [file, data] of Object.entries(unzipSync(readFileSync(path)))) if (!file.endsWith('/')) writeBelow(dir, file, data)
  } else if (name.endsWith('.deb')) execFileSync('dpkg-deb', ['-x', path, dir], { stdio: 'inherit' })
  else throw new Error(`unsupported package type: ${path}`)
}
