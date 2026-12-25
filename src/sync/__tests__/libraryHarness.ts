import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { Store } from '../../main/db'
import { DiskLibrary } from '../../main/library'
import { Notes } from '../../main/notes'
import { Service } from '../../main/service'
import { SyncEngine } from '../engine'
import { MemoryTransport, type Pulled, type SyncMedia } from '../transport'

export class HeldTransport extends MemoryTransport {
  refusePush = false
  hidden = false
  beforeDownload: (() => void) | null = null

  override push(doc: string, update: Uint8Array): Promise<void> {
    return this.refusePush ? Promise.reject(new Error('The storage is full.')) : super.push(doc, update)
  }

  override pull(doc: string, cursor: string | null): Promise<Pulled> {
    return this.hidden ? Promise.resolve({ updates: [], cursor }) : super.pull(doc, cursor)
  }

  override async getMedia(doc: string, hash: string): Promise<Uint8Array | null> {
    const data = await super.getMedia(doc, hash)
    const run = this.beforeDownload
    this.beforeDownload = null
    run?.()
    return data
  }
}

export interface Device {
  name: string
  root: string
  store: Store
  service: Service
  notes: Notes
  library: DiskLibrary
  engine: SyncEngine
  media: Map<string, Uint8Array>
  trashed: string[]
}

const WATCHED = ['move', 'list', 'item', 'rootId', 'write', 'makeFolder', 'trash', 'read', 'settings', 'setSetting'] as const

export class Bench {
  readonly dir = mkdtempSync(join(tmpdir(), 'brainspace-library-bench-'))
  readonly now = Date.UTC(2026, 11, 21)
  target = new HeldTransport()
  private readonly devices: Device[] = []
  private edits = 0

  device(name: string): Device {
    const root = join(this.dir, name)
    mkdirSync(root, { recursive: true })
    const store = new Store(join(this.dir, `${name}.db`))
    const d = { name, root, store, service: new Service(store, () => this.now), media: new Map(), trashed: [], notes: new Notes(root) } as unknown as Device
    const bin = join(this.dir, `${name}-trash`)
    mkdirSync(bin)
    d.library = new DiskLibrary({
      service: d.service,
      notes: () => d.notes,
      trash: (file) => {
        d.trashed.push(file.slice(d.root.length + 1))
        renameSync(file, join(bin, `${d.trashed.length}-${basename(file)}`))
        return Promise.resolve()
      }
    })
    this.start(d)
    this.devices.push(d)
    return d
  }

  start(d: Device): void {
    const media: SyncMedia = { has: (n) => d.media.has(n), read: (n) => d.media.get(n) ?? null, write: (n, data) => void d.media.set(n, data) }
    d.engine = new SyncEngine({ store: d.store, device: d.name, clock: () => this.now, media, library: d.library })
  }

  close(): void {
    for (const d of this.devices) d.store.close()
    rmSync(this.dir, { recursive: true, force: true })
  }

  put(d: Device, path: string, content: string | Uint8Array): void {
    const file = join(d.root, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, content)
    const at = new Date(1_700_000_000_000 + ++this.edits * 1000)
    utimesSync(file, at, at)
  }

  saveAsNewFile(d: Device, path: string, content: string | Uint8Array): void {
    const partial = `.partial-${this.edits}`
    this.put(d, partial, content)
    rename(d, partial, path)
  }

  async sync(d: Device): Promise<boolean> {
    return (await d.engine.sync(this.target)).changed
  }

  async syncWithoutSending(d: Device): Promise<void> {
    this.target.refusePush = true
    try {
      await this.sync(d)
    } catch (e) {
      if ((e as Error).message !== 'The storage is full.') throw e
    } finally {
      this.target.refusePush = false
    }
  }

  async syncAtOnce(first: Device, second: Device): Promise<void> {
    await this.sync(first)
    this.target.hidden = true
    await this.sync(second)
    this.target.hidden = false
  }

  async settle(...list: Device[]): Promise<void> {
    for (let round = 0; round < 6; round++) for (const d of list) await this.sync(d)
  }

  async crashDuringSync(d: Device, after: number): Promise<boolean> {
    const library = d.library as unknown as Record<string, (...args: unknown[]) => unknown>
    let calls = 0
    for (const name of WATCHED) {
      const real = library[name].bind(d.library)
      library[name] = (...args) => {
        if (++calls <= after) return real(...args)
        if (name === 'trash') return Promise.reject(new Error('quit'))
        throw new Error('quit')
      }
    }
    const died = await this.sync(d).then(
      () => false,
      () => true
    )
    for (const name of WATCHED) delete library[name]
    this.start(d)
    return died
  }
}

export const text = (d: Device, path: string): string => readFileSync(join(d.root, path), 'utf8')
export const rename = (d: Device, from: string, to: string): void => {
  mkdirSync(dirname(join(d.root, to)), { recursive: true })
  renameSync(join(d.root, from), join(d.root, to))
}
export const remove = (d: Device, path: string): void => rmSync(join(d.root, path), { recursive: true })
export function tree(d: Device): string[] {
  const visit = (folder: string): string[] =>
    readdirSync(join(d.root, folder)).flatMap((name) => {
      if (name.startsWith('.')) return []
      const path = folder ? `${folder}/${name}` : name
      return lstatSync(join(d.root, path)).isDirectory() ? [`${path}/`, ...visit(path)] : [path]
    })
  return visit('').sort()
}
export const contents = (d: Device): Record<string, string> => Object.fromEntries(tree(d).map((path) => [path, path.endsWith('/') ? '' : text(d, path)]))
