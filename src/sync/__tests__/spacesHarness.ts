import type { SyncEngine } from '../engine'
import type { Pulled, SyncTransport } from '../transport'
import { Bench, type Device } from './libraryHarness'

type Role = 'owner' | 'write' | 'read'

export class PeopleServer {
  readonly updates = new Map<string, Uint8Array[]>()
  readonly media = new Map<string, Uint8Array>()
  readonly members = new Map<string, Map<string, Role>>()
  readonly log: string[] = []

  key(user: string, doc: string): string {
    return doc.startsWith('s-') ? doc : `${user}/${doc}`
  }

  roleOf(user: string, doc: string): Role | null {
    return doc.startsWith('s-') ? (this.members.get(doc)?.get(user) ?? null) : 'owner'
  }
}

export class PersonTransport implements SyncTransport {
  readonly decidesAccess = true
  offline = false
  afterPull: ((doc: string) => void | Promise<void>) | null = null
  beforeDownload: (() => void) | null = null

  constructor(
    private readonly server: PeopleServer,
    readonly user: string,
    private readonly sharing: () => string[]
  ) {}

  private check(): void {
    if (this.offline) throw new Error('offline')
  }

  listDocs(): Promise<string[]> {
    this.check()
    const own = [...this.server.updates.keys()].filter((key) => key.startsWith(`${this.user}/`)).map((key) => key.slice(this.user.length + 1))
    const shared = [...this.server.members].filter(([, members]) => members.has(this.user)).map(([doc]) => doc)
    return Promise.resolve([...own, ...shared])
  }

  canWrite(doc: string): boolean {
    const role = this.server.roleOf(this.user, doc)
    if (role === null) return !this.server.members.has(doc) && this.sharing().includes(doc)
    return role !== 'read'
  }

  async pull(doc: string, cursor: string | null): Promise<Pulled> {
    this.check()
    if (this.server.roleOf(this.user, doc) === null) return { updates: [], cursor, gone: cursor !== null }
    const all = this.server.updates.get(this.server.key(this.user, doc)) ?? []
    const pulled = { updates: all.slice(Number(cursor ?? 0)), cursor: String(all.length) }
    await this.afterPull?.(doc)
    return pulled
  }

  push(doc: string, update: Uint8Array): Promise<void> {
    this.check()
    if (!this.canWrite(doc)) throw new Error(`${this.user} may not write ${doc}`)
    if (doc.startsWith('s-') && !this.server.members.has(doc)) this.server.members.set(doc, new Map([[this.user, 'owner']]))
    const key = this.server.key(this.user, doc)
    this.server.updates.set(key, [...(this.server.updates.get(key) ?? []), update])
    this.server.log.push(`${this.user} ${doc}`)
    return Promise.resolve()
  }

  hasMedia(doc: string, hashes: readonly string[]): Promise<boolean[]> {
    return Promise.resolve(hashes.map((hash) => this.server.media.has(`${this.server.key(this.user, doc)}/${hash}`)))
  }

  getMedia(doc: string, hash: string): Promise<Uint8Array | null> {
    this.check()
    const run = this.beforeDownload
    this.beforeDownload = null
    run?.()
    return Promise.resolve(this.server.roleOf(this.user, doc) === null ? null : (this.server.media.get(`${this.server.key(this.user, doc)}/${hash}`) ?? null))
  }

  putMedia(doc: string, hash: string, data: Uint8Array): Promise<void> {
    this.check()
    if (!this.canWrite(doc)) throw new Error(`${this.user} may not write ${doc}`)
    this.server.media.set(`${this.server.key(this.user, doc)}/${hash}`, data)
    return Promise.resolve()
  }
}

export interface PersonDevice extends Device {
  user: string
  transport: PersonTransport
}

export class PeopleBench {
  readonly bench = new Bench()
  readonly server = new PeopleServer()

  person(user: string, name = user): PersonDevice {
    const d = this.bench.device(name) as PersonDevice
    d.service.setSetting('syncFiles', true)
    d.user = user
    d.engine.setUser(user)
    d.transport = new PersonTransport(this.server, user, () => d.engine.sharedSpaces.mounts().map((mount) => mount.doc))
    return d
  }

  async sync(...devices: PersonDevice[]): Promise<void> {
    for (const d of devices) await d.engine.sync(d.transport)
  }

  async settle(...devices: PersonDevice[]): Promise<void> {
    for (let round = 0; round < 6; round++) await this.sync(...devices)
  }

  async share(d: PersonDevice, path: string): Promise<string> {
    const { doc } = await d.engine.sharedSpaces.share(path)
    await this.sync(d)
    return doc
  }

  async join(d: PersonDevice, doc: string, name: string, role: Role = 'write'): Promise<string> {
    this.server.members.get(doc)!.set(d.user, role)
    return (await d.engine.sharedSpaces.mount(doc, name)).path
  }

  close(): void {
    this.bench.close()
  }
}

export const spacesOf = (engine: SyncEngine): string[] => engine.sharedSpaces.mounts().map((mount) => mount.path)

export function addDeck(d: Device, name: string, folder: string | null, fronts: string[]): number {
  const { id } = d.service.createDeck(name, null)
  if (folder !== null) placeDeck(d, id, folder)
  for (const front of fronts) d.service.addCard({ deckId: id, front, back: 'x', tags: '' })
  return id
}

export function placeDeck(d: Device, id: number, folder: string | null): void {
  const { [String(id)]: _, ...others } = (d.service.settings().deckFolders ?? {}) as Record<string, string>
  d.service.setSetting('deckFolders', folder === null ? others : { ...others, [id]: folder })
}

export function decksOf(d: Device): Record<string, string[]> {
  const folders = (d.service.settings().deckFolders ?? {}) as Record<string, string>
  return Object.fromEntries(
    d.store.listDecks().filter((deck) => deck.name !== 'Default').map((deck) => [
      `${folders[String(deck.id)] ?? ''}/${deck.name}`,
      d.service.searchCards('', deck.id, 1000).map((card) => card.front).sort()
    ])
  )
}

export function editCard(d: Device, containing: string, front: string): void {
  const card = d.service.searchCards(containing, null, 10)[0]
  d.service.updateCard(card.id, { deckId: card.deckId, front, back: 'x', tags: '' })
}
