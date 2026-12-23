import { createHash } from 'node:crypto'
import type { MediaFiles } from '../../src/main/media'
import { hashedName, imageName, safeMediaName } from '../../src/shared/mediaNames'

/**
 * The mobile app's media folder as the database worker sees it. Capacitor's Filesystem only runs in the window, and
 * deck files and Anki packages read and save images synchronously (main/deckFile.ts, main/importApkg.ts), so the
 * worker works on what the window gave it: the names and sizes of the files there, and the content of some of them.
 * Reading a file that is there but was not loaded returns null and adds it to `wanted`, for the window to load and
 * the step to run again. Saving under the name of a file that was not loaded keeps that file and saves under the
 * content hash, as nothing tells the two apart; `load` them first to compare. Saved files are collected in
 * `written`, for the window to write.
 */
export class MemoryMedia implements MediaFiles {
  readonly written = new Map<string, Uint8Array>()
  readonly wanted = new Set<string>()
  private readonly existing: Map<string, number>
  private readonly loaded: Map<string, Uint8Array>

  constructor(
    /** The files in the folder: name -> size in bytes. */
    existing: ReadonlyMap<string, number>,
    loaded: ReadonlyMap<string, Uint8Array> = new Map()
  ) {
    this.existing = new Map(existing)
    this.loaded = new Map(loaded)
  }

  /** Of these names, the ones of files in the folder that were not loaded. */
  unloaded(names: Iterable<string>): string[] {
    return [...new Set(names)].filter((name) => this.existing.has(name) && !this.loaded.has(name) && !this.written.has(name))
  }

  /** Files the window read from the folder, in place of the ones loaded before (a large import loads in batches). */
  load(files: ReadonlyMap<string, Uint8Array>): void {
    this.loaded.clear()
    for (const [name, data] of files) this.loaded.set(name, data)
  }

  /** The files saved since the last time, for the window to write; from now on they count as in the folder. */
  takeWritten(): Map<string, Uint8Array> {
    const files = new Map(this.written)
    for (const [name, data] of files) this.existing.set(name, data.length)
    this.written.clear()
    return files
  }

  read(name: string): Uint8Array | null {
    const clean = safeMediaName(name)
    if (!clean) return null
    const data = this.written.get(clean) ?? this.loaded.get(clean)
    if (data) return data
    if (this.existing.has(clean)) this.wanted.add(clean)
    return null
  }

  /** As `MediaStore.save`: a name taken by a different file gets the content hash added. */
  save(name: string, data: Uint8Array): string {
    const clean = safeMediaName(name)
    if (!clean) throw new Error(`Invalid file name: ${name}`)
    if (this.holds(clean, data)) return clean
    const hashed = hashedName(clean, createHash('sha1').update(data).digest('hex'))
    // the same hash: the same file, which need not be written again
    if (!this.existing.has(hashed)) this.written.set(hashed, data)
    return hashed
  }

  saveImage(name: string, data: Uint8Array): string {
    return this.save(imageName(name, data.length), data)
  }

  /** Whether `name` is (now) this file; a free name takes it. */
  private holds(name: string, data: Uint8Array): boolean {
    const known = this.written.get(name) ?? this.loaded.get(name)
    if (known) return sameBytes(known, data)
    if (this.existing.has(name)) return false
    this.written.set(name, data)
    return true
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}
