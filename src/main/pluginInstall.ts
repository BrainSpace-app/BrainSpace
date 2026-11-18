import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { unzipSync, zipSync } from 'fflate'
import { parseManifest, type PluginManifest } from '../shared/plugins'

// Getting a plug-in's code into <data dir>/plugins/<id>/: from a .bsplugin file (a zip with plugin.json at its top) or a
// folder. A plug-in is first unpacked into a staging folder next to the others and looked at there; only then does it
// replace the installed one. No Electrobun import.

export const PLUGIN_EXTENSION = 'bsplugin'
/** What an unpacked plug-in may take: the Meaning plug-in with its libraries is about 200 MB. */
const MAX_BYTES = 600_000_000
const MAX_FILES = 20_000

export interface StagedPlugin {
  manifest: PluginManifest
  /** The folder with the plug-in's files, ready to be moved in. */
  dir: string
}

/** A relative path from an archive that stays inside the folder it is unpacked into. */
function inside(root: string, name: string): string | null {
  const clean = name.replace(/\\/g, '/')
  if (!clean || clean.startsWith('/') || /^[a-z]:/i.test(clean)) return null
  const target = resolve(root, clean)
  return target === resolve(root) || target.startsWith(resolve(root) + sep) ? target : null
}

/** The folder the manifest is in: the archive's top, or the single folder that holds everything. */
function manifestRoot(names: string[]): string {
  if (names.includes('plugin.json')) return ''
  const tops = new Set(names.map((n) => n.split('/')[0]))
  const [top] = [...tops]
  if (tops.size === 1 && names.includes(`${top}/plugin.json`)) return `${top}/`
  throw new Error('This is not a BrainSpace plug-in: there is no plugin.json in it')
}

/** Unpacks the archive into a new folder inside `stagingRoot`, refusing paths that lead out of it. */
export function stageArchive(archive: Uint8Array, stagingRoot: string): StagedPlugin {
  mkdirSync(stagingRoot, { recursive: true })
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(archive, { filter: (f) => !f.name.endsWith('/') })
  } catch {
    throw new Error('This file is not a plug-in: it cannot be unpacked')
  }
  const names = Object.keys(files)
  if (names.length > MAX_FILES) throw new Error('The plug-in has too many files')
  if (names.reduce((n, name) => n + files[name].length, 0) > MAX_BYTES) throw new Error('The plug-in is too large')
  const prefix = manifestRoot(names)
  const dir = mkdtempSync(join(stagingRoot, '.staging-'))
  try {
    for (const name of names) {
      if (!name.startsWith(prefix)) continue
      const target = inside(dir, name.slice(prefix.length))
      if (!target) throw new Error(`The plug-in has a file outside its folder: ${name}`)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, files[name])
    }
    return { manifest: readManifest(dir), dir }
  } catch (e) {
    rmSync(dir, { recursive: true, force: true })
    throw e
  }
}

/** Copies a folder into a staging folder; symbolic links are not followed or kept. */
export function stageFolder(source: string, stagingRoot: string): StagedPlugin {
  if (!existsSync(join(source, 'plugin.json'))) throw new Error('There is no plugin.json in this folder')
  mkdirSync(stagingRoot, { recursive: true })
  const dir = mkdtempSync(join(stagingRoot, '.staging-'))
  try {
    cpSync(source, dir, { recursive: true, filter: (from) => !lstatSync(from).isSymbolicLink() })
    return { manifest: readManifest(dir), dir }
  } catch (e) {
    rmSync(dir, { recursive: true, force: true })
    throw e
  }
}

/** The manifest of an unpacked plug-in, with its scripts there. */
export function readManifest(dir: string): PluginManifest {
  let json: unknown
  try {
    json = JSON.parse(readFileSync(join(dir, 'plugin.json'), 'utf8'))
  } catch {
    throw new Error('plugin.json cannot be read')
  }
  const manifest = parseManifest(json)
  for (const [what, file] of [['main script', manifest.main], ['ui module', manifest.ui], ['styles', manifest.styles]] as const) {
    if (!file) continue
    const path = resolve(dir, file)
    if (!path.startsWith(resolve(dir) + sep) || !existsSync(path) || !statSync(path).isFile()) throw new Error(`The ${what} ${file} is missing`)
  }
  return manifest
}

/** Packs a plug-in's folder as a .bsplugin file's bytes (plugin.json at its top). */
export function packFolder(folder: string): Uint8Array {
  const files: Record<string, Uint8Array> = {}
  const walk = (relative: string): void => {
    for (const entry of readdirSync(join(folder, relative), { withFileTypes: true })) {
      const path = relative ? `${relative}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(path)
      else if (entry.isFile()) files[path] = readFileSync(join(folder, path))
    }
  }
  walk('')
  return zipSync(files, { level: 6 })
}
