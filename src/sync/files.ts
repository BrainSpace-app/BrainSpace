import type { Pulled, SyncTransport } from './transport'
import { sha256 } from './transport'
import { isSyncId } from '../shared/syncId'

// A sync target made of files: a folder that a cloud client keeps in sync (iCloud Drive, Dropbox, Syncthing, …) or
// a WebDAV server. The layout is described in docs/sync-format.md:
//
//   format.json                              what this is, and whether it is encrypted
//   keys.json                                the vault key, wrapped with the sync password (encrypted targets)
//   docs/<doc>/<device>/<seq>.yupd           an update a device wrote
//   docs/<doc>/<device>/snapshot-<seq>.ysnap the document's whole state as that device had it after update <seq>
//   docs/<doc>/keys/<key id>.key             a key of the document, wrapped with the vault key
//   docs/<doc>/media/<id>                    an image
//
// A device only writes files in its own <device> folders and never changes one, so two devices never write the
// same file and the cloud client has nothing to resolve.

export const FORMAT = 'brainspace-sync'
/** The version this BrainSpace writes; `compatible` is the oldest version that can read a target. */
export const FORMAT_VERSION = 3
/**
 * The oldest version that can read what this one writes; a reader that knows less refuses the target. Version 3 only
 * changed encrypted blobs, so an unencrypted target stays readable by version 2.
 */
export const compatibleVersion = (encryption: Format['encryption']): number => (encryption === 'none' ? 2 : 3)

export interface WriteOptions {
  /** Replace the file when it exists; without this, writing a file that exists throws FileExists. */
  replace?: boolean
}

/** The files of a target, by path with `/`. */
export interface Files {
  /** The names directly in the folder; none when it does not exist. */
  list(dir: string): Promise<string[]>
  read(path: string): Promise<Uint8Array | null>
  /** Writes the whole file, creating its folders; a reader never finds half of it under that name. */
  write(path: string, data: Uint8Array, options?: WriteOptions): Promise<void>
  remove(path: string): Promise<void>
  watch?(onEvent: (kind: string, data?: string) => void): () => void
}

/** The segments of a path below the sync target; throws for one that could lead outside it. */
export function safePath(path: string): string[] {
  if (!path) return []
  const segments = path.split('/')
  if (segments.some((s) => !s || s === '.' || s === '..' || /[\\\0]/.test(s))) throw new Error(`${path} is not a valid sync path`)
  return segments
}

/** A file that is written only once exists already. */
export class FileExists extends Error {
  constructor(readonly path: string) {
    super(`The file ${path} exists on the sync target already.`)
    this.name = 'FileExists'
  }
}

/** This device's folder holds a file this installation did not write: another one syncs under the same device id. */
export class DeviceIdTaken extends Error {
  constructor(readonly device: string) {
    super("Another installation writes to the sync target with this device's id.")
    this.name = 'DeviceIdTaken'
  }
}

export type BlobKind = 'update' | 'snapshot' | 'media' | 'presence'

/** How blobs are stored: as they are, or encrypted (crypto.ts). */
export interface Codec {
  readonly encryption: 'none' | 'aes-256-gcm'
  /** `place` is where the blob is written; an encrypted blob sealed with it opens only there. */
  seal(doc: string, kind: BlobKind, data: Uint8Array, place?: string): Promise<Uint8Array>
  /** The content, or null when the blob is incomplete, changed, not for this document or not for this place. */
  open(doc: string, kind: BlobKind, blob: Uint8Array, place?: string): Promise<Uint8Array | null>
  /** Whether the blob was sealed with its place, as from format version 3 on. */
  placed?(blob: Uint8Array): boolean
  /** The names an image with this content hash may have on the target, the one to write it under first. */
  mediaIds(doc: string, hash: string): Promise<string[]>
}

export interface Format {
  format: typeof FORMAT
  version: number
  compatible: number
  encryption: 'none' | 'aes-256-gcm'
}

const text = new TextEncoder()
const PLAIN = text.encode('BSP1')

const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

const startsWith = (data: Uint8Array, prefix: Uint8Array): boolean => data.length >= prefix.length && prefix.every((b, i) => data[i] === b)

const fromHex = (hex: string): Uint8Array => new Uint8Array(hex.match(/../g)?.map((b) => parseInt(b, 16)) ?? [])

/** Unencrypted: updates carry a checksum, so a file the cloud client has only half delivered is not read. */
export const plainCodec: Codec = {
  encryption: 'none',
  async seal(_doc, kind, data) {
    return kind === 'media' ? data : concat(PLAIN, data, fromHex(await sha256(data)))
  },
  async open(_doc, kind, blob) {
    if (kind === 'media') return blob
    if (!startsWith(blob, PLAIN) || blob.length < PLAIN.length + 32) return null
    const data = blob.subarray(PLAIN.length, blob.length - 32)
    const sum = blob.subarray(blob.length - 32)
    return fromHex(await sha256(data)).every((b, i) => b === sum[i]) ? data : null
  },
  mediaIds: (_doc, hash) => Promise.resolve([hash])
}

/** What a target is, or null when the place holds none yet. */
export async function readFormat(files: Files): Promise<Format | null> {
  const data = await files.read('format.json')
  if (!data) return null
  let format: Partial<Format>
  try {
    format = JSON.parse(new TextDecoder().decode(data)) as Partial<Format>
  } catch {
    throw new Error('This is not a BrainSpace sync folder: format.json cannot be read.')
  }
  if (format.format !== FORMAT || typeof format.compatible !== 'number') throw new Error('This is not a BrainSpace sync folder.')
  if (format.compatible > FORMAT_VERSION) throw new Error('This sync folder was made by a newer BrainSpace. Update BrainSpace to use it.')
  return { format: FORMAT, version: format.version ?? format.compatible, compatible: format.compatible, encryption: format.encryption === 'aes-256-gcm' ? 'aes-256-gcm' : 'none' }
}

export async function writeFormat(files: Files, encryption: Format['encryption']): Promise<void> {
  const format: Format = { format: FORMAT, version: FORMAT_VERSION, compatible: compatibleVersion(encryption), encryption }
  await files.write('format.json', text.encode(JSON.stringify(format, null, 2)), { replace: true })
}

/**
 * Rewrites the format.json of a target an older BrainSpace made. Version 2 writes author envelopes into updates,
 * which a reader that knows only version 1 cannot read but would still advance its cursor past, so it would silently
 * miss edits; with `compatible` raised, such a reader refuses the target when it reads format.json.
 */
export async function upgradeFormat(files: Files, format: Format): Promise<void> {
  if (format.version < FORMAT_VERSION) await writeFormat(files, format.encryption)
}

const SEQ = /^(\d{12})\.yupd$/
const SNAPSHOT = /^snapshot-(\d{12})\.ysnap$/
const pad = (seq: number): string => String(seq).padStart(12, '0')
/** Where a blob of a device's folder is: `<device>/<file>`, the document being bound separately. */
const placeOf = (dir: string, name: string): string => `${dir.split('/').at(-1)}/${name}`
const kindOf = (name: string): BlobKind => (SEQ.test(name) ? 'update' : 'snapshot')
/** A device's folder holds this many updates before they are replaced by a snapshot. */
const SNAPSHOT_AFTER = 50
const RESERVED = new Set(['keys', 'media'])

/** Per device: the last update and snapshot read, and `p` once a blob sealed with its place was read from it. */
type Cursor = Record<string, { u: number; s: number; p?: 1 }>

/** A sync target in `files`, written to as `device`. */
export class FileTransport implements SyncTransport {
  /** Files of the last sync that could not be read; they are tried again the next time. */
  readonly problems: string[] = []
  /** Which documents may be written to the target; all when not set. */
  canWrite?: (doc: string) => boolean
  /** This device's folder per document: the last number used, and which updates are there. */
  private readonly own = new Map<string, { last: number; updates: Set<number> }>()
  /** Updates this device wrote in this session: it need not read them back. */
  private readonly written = new Map<string, Set<number>>()

  constructor(
    private readonly files: Files,
    private readonly device: string,
    private readonly codec: Codec
  ) {}

  async listDocs(): Promise<string[]> {
    this.problems.length = 0
    return (await this.files.list('docs')).filter(isSyncId)
  }

  async pull(doc: string, cursor: string | null): Promise<Pulled> {
    const at = (cursor ? JSON.parse(cursor) : {}) as Cursor
    const updates: Uint8Array[] = []
    const sources: string[] = []
    const devices = (await this.files.list(`docs/${doc}`)).filter((name) => !RESERVED.has(name) && isSyncId(name))
    for (const device of devices) {
      const dir = `docs/${doc}/${device}`
      const names = await this.files.list(dir)
      const seen = (at[device] ??= { u: 0, s: 0 })
      const written = device === this.device ? this.written.get(doc) : undefined
      const snapshot = await this.newestSnapshot(doc, dir, names, seen, written)
      if (snapshot) {
        updates.push(snapshot.data)
        sources.push(`${dir}/snapshot-${pad(snapshot.seq)}.ysnap`)
        seen.s = snapshot.seq
        seen.u = Math.max(seen.u, snapshot.seq)
      }
      const seqs = names.map((n) => Number(SEQ.exec(n)?.[1] ?? 0)).filter((seq) => seq > seen.u).sort((a, b) => a - b)
      for (const seq of seqs) {
        // A cloud client can deliver a later file first. Reading on would leave the missing one out for good, and
        // Yjs cannot use what builds on it; a snapshot that arrives covers the gap.
        if (seq !== seen.u + 1) {
          this.problems.push(`${dir}/${pad(seen.u + 1)}.yupd`)
          break
        }
        if (!written?.has(seq)) {
          const data = await this.open(doc, 'update', dir, `${pad(seq)}.yupd`, seen)
          // unreadable for now: the later ones wait, so none is skipped for good
          if (!data) break
          updates.push(data)
          sources.push(`${dir}/${pad(seq)}.yupd`)
        }
        seen.u = seq
      }
    }
    return { updates, cursor: JSON.stringify(at), sources }
  }

  /**
   * The newest snapshot of a device's folder to read. One that does not open may be a copy under a higher number, and
   * an older one still holds all. Once the device writes blobs sealed with their place, an older blob can only be a
   * copy (#200): a snapshot sealed with its place wins, and an older one counts only while the reader has read none of
   * the device's new blobs and no update up to its number is a new one.
   */
  private async newestSnapshot(doc: string, dir: string, names: string[], seen: Cursor[string], written?: Set<number>): Promise<{ seq: number; data: Uint8Array } | null> {
    const seqs = names.map((n) => Number(SNAPSHOT.exec(n)?.[1] ?? 0)).filter((n) => n > seen.s).sort((a, b) => b - a)
    let older: { seq: number; data: Uint8Array } | null = null
    for (const seq of seqs) {
      if (written?.has(seq) && seen.u >= seq) break
      const name = `snapshot-${pad(seq)}.ysnap`
      const { data, placed } = await this.read(doc, 'snapshot', dir, name)
      if (data && placed) {
        seen.p = 1
        return { seq, data }
      }
      if (data && !older && !seen.p && !(await this.placedBelow(dir, names, seq))) older = { seq, data }
      else this.problems.push(`${dir}/${name}`)
    }
    return older
  }

  /** Whether the newest update up to `seq`, which a snapshot `seq` stands for, is sealed with its place. */
  private async placedBelow(dir: string, names: string[], seq: number): Promise<boolean> {
    const below = Math.max(0, ...names.map((n) => Number(SEQ.exec(n)?.[1] ?? 0)).filter((n) => n <= seq))
    if (!below || !this.codec.placed) return false
    const blob = await this.files.read(`${dir}/${pad(below)}.yupd`)
    return blob !== null && this.codec.placed(blob)
  }

  /** A blob of a device's folder: its content where it opens at its place, and whether it is sealed with its place. */
  private async read(doc: string, kind: BlobKind, dir: string, name: string): Promise<{ data: Uint8Array | null; placed: boolean }> {
    const blob = await this.files.read(`${dir}/${name}`)
    if (!blob) return { data: null, placed: false }
    return { data: await this.codec.open(doc, kind, blob, placeOf(dir, name)), placed: this.codec.placed?.(blob) ?? false }
  }

  /** Reads an update of a device's folder; an older one after the device's new ones can only be a copy (#200). */
  private async open(doc: string, kind: BlobKind, dir: string, name: string, seen: Cursor[string]): Promise<Uint8Array | null> {
    const { data, placed } = await this.read(doc, kind, dir, name)
    const taken = data && (placed || !seen.p) ? data : null
    if (!taken) this.problems.push(`${dir}/${name}`)
    else if (placed) seen.p = 1
    return taken
  }

  private async mine(doc: string): Promise<{ last: number; updates: Set<number> }> {
    const known = this.own.get(doc)
    if (known) return known
    const dir = `docs/${doc}/${this.device}`
    const names = await this.files.list(dir)
    const updates = new Set(names.map((n) => Number(SEQ.exec(n)?.[1] ?? 0)).filter(Boolean))
    const mine = { last: await this.lastOwn(doc, dir, names), updates }
    this.own.set(doc, mine)
    return mine
  }

  /**
   * The number this device last wrote. A file sealed with its place counts only where it opens, and once there is
   * one, older files above it do not count; without one, the newest older file counts. A copy under a huge number
   * would otherwise use up the numbers, or make the device write names no reader lists (#200).
   */
  private async lastOwn(doc: string, dir: string, names: string[]): Promise<number> {
    const numbered = names
      .map((name) => ({ name, seq: Number(SEQ.exec(name)?.[1] ?? SNAPSHOT.exec(name)?.[1] ?? 0) }))
      .filter((n) => n.seq > 0)
      .sort((a, b) => b.seq - a.seq)
    if (!this.codec.placed) return numbered[0]?.seq ?? 0
    let older = 0
    for (const { name, seq } of numbered) {
      const { data, placed } = await this.read(doc, kindOf(name), dir, name)
      if (data && placed) return seq
      if (!placed) older ||= seq
    }
    return older
  }

  /**
   * Whether a snapshot of this device's folder is one a reader would take. One that is not may be a copy, or one of
   * its own files that has not arrived completely, so its updates are not removed for it.
   */
  private async readable(doc: string, dir: string, names: string[], seq: number): Promise<boolean> {
    const { data, placed } = await this.read(doc, 'snapshot', dir, `snapshot-${pad(seq)}.ysnap`)
    return !!data && (placed || !(await this.placedBelow(dir, names, seq)))
  }

  /** Writes a file of this device's folder, which must not exist yet. */
  private async writeOwn(doc: string, dir: string, name: string, blob: Uint8Array): Promise<void> {
    try {
      await this.files.write(`${dir}/${name}`, blob)
    } catch (e) {
      if (e instanceof FileExists) throw new DeviceIdTaken(this.device)
      // the write may have arrived even so: the folder is listed again before the next number is chosen
      this.own.delete(doc)
      throw e
    }
  }

  async push(doc: string, update: Uint8Array): Promise<void> {
    const mine = await this.mine(doc)
    const seq = mine.last + 1
    const dir = `docs/${doc}/${this.device}`
    const name = `${pad(seq)}.yupd`
    await this.writeOwn(doc, dir, name, await this.codec.seal(doc, 'update', update, placeOf(dir, name)))
    mine.last = seq
    mine.updates.add(seq)
    this.written.set(doc, (this.written.get(doc) ?? new Set()).add(seq))
  }

  wantsSnapshot(doc: string): boolean {
    return (this.own.get(doc)?.updates.size ?? 0) >= SNAPSHOT_AFTER
  }

  /** `state` holds everything this device has pushed: it replaces the device's updates. */
  async snapshot(doc: string, state: Uint8Array): Promise<boolean> {
    const mine = await this.mine(doc)
    const dir = `docs/${doc}/${this.device}`
    const names = await this.files.list(dir)
    const before = names.filter((n) => SNAPSHOT.test(n))
    const name = `snapshot-${pad(mine.last)}.ysnap`
    // there already when an earlier snapshot was written but its updates were not all removed; the updates are only
    // removed when it is that snapshot
    if (!before.includes(name)) await this.writeOwn(doc, dir, name, await this.codec.seal(doc, 'snapshot', state, placeOf(dir, name)))
    else if (!(await this.readable(doc, dir, names, mine.last))) throw new DeviceIdTaken(this.device)
    this.written.set(doc, (this.written.get(doc) ?? new Set()).add(mine.last))
    for (const seq of [...mine.updates].filter((n) => n <= mine.last)) {
      await this.files.remove(`${dir}/${pad(seq)}.yupd`)
      mine.updates.delete(seq)
    }
    for (const old of before) if (Number(SNAPSHOT.exec(old)?.[1]) < mine.last) await this.files.remove(`${dir}/${old}`)
    return true
  }

  async hasMedia(doc: string, hashes: readonly string[]): Promise<boolean[]> {
    const there = new Set(await this.files.list(`docs/${doc}/media`))
    return Promise.all(hashes.map(async (hash) => (await this.codec.mediaIds(doc, hash)).some((id) => there.has(id))))
  }

  async getMedia(doc: string, hash: string): Promise<Uint8Array | null> {
    for (const id of await this.codec.mediaIds(doc, hash)) {
      const blob = await this.files.read(`docs/${doc}/media/${id}`)
      const data = blob && (await this.codec.open(doc, 'media', blob))
      if (data) return data
    }
    return null
  }

  async putMedia(doc: string, hash: string, data: Uint8Array): Promise<void> {
    const [id] = await this.codec.mediaIds(doc, hash)
    try {
      await this.files.write(`docs/${doc}/media/${id}`, await this.codec.seal(doc, 'media', data))
    } catch (e) {
      // named by its content: another device has put the same image there
      if (!(e instanceof FileExists)) throw e
    }
  }

  watch(onEvent: (kind: string, data?: string) => void): () => void {
    return this.files.watch?.(() => onEvent('doc')) ?? (() => {})
  }
}
