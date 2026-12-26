import type * as Y from 'yjs'
import { conflictName, mergeText } from '../shared/mergeText'
import { separate } from '../shared/separateText'
import { isWithin, movedPath, parentPath } from '../shared/notes'
import { CALENDAR_SETTING, readCalendarEvents } from '../shared/calendar'
import { isExam, type ExamEvent } from '../shared/exam'
import type { PdfAnnotation } from '../shared/pdfs'
import { readSpaces, type Space } from '../shared/spaces'
import { BLOCK, decodeValues, encodeValues, EVENT, imagesIn, isRepeatedBlock, MARK, mergeMark, parse, PLACE, renameSpaceImages, renameValueImages, SPACE, type LocalValues, type Places, type Values } from './libraryValues'
import { ALIASES, childKey, FILES, isName, isPath, isUid, joined, nameOf, numbered, same, setText, Tree, VALUES, unseenTexts, versionOf, type ItemKind, type Node, type TreeRules, type Version } from './libraryTree'
import { PRIVATE_FOLDER, readSharedSpaces, SHARED_SPACES_SETTING } from '../shared/sharedSpaces'
import { isOwnKey, OwnParts, spaceOfOwnKey } from './ownParts'
import { insideOf, isPrivateIn, OwnFolder, SpaceFolder, SpaceMoved } from './libraryHosts'
import { USER_SCOPE, type FileRow, type MountRow, type ScopedRows, type SyncRows } from './rows'
import type { KeptSpace } from './sharedSpaceEngine'
import type { ItemLog, SentValue } from './activityLog'
import { isSharedDoc } from './spaceLinks'
import { Ahead, eachOf } from './parallel'
import { ELSEWHERE, sha256, type ExpectedTransfer, type TransferStage } from './transport'

export type { ItemKind }

export interface LibraryItem {
  path: string
  kind: ItemKind
  fileId: string
  modified: number
  size: number
}

export interface LibraryHost {
  root(): string
  rootId(): string
  withFiles(): boolean
  signature(): string
  list(): LibraryItem[] | null
  item(path: string): LibraryItem | null
  nameWorks(name: string): boolean
  read(path: string): Uint8Array
  makeFolder(path: string): LibraryItem
  write(path: string, data: Uint8Array, replaces: LibraryItem | null): LibraryItem | null
  move(from: string, to: string): void
  relocate(from: string, to: string): void
  trash(path: string): Promise<void>
  holdsMore(path: string): boolean
  settings(): Record<string, unknown>
  setSetting(key: string, value: unknown): void
  annotations(): Map<string, PdfAnnotation[]>
  setAnnotations(path: string, annotations: PdfAnnotation[]): void
}

export interface LibraryProblem {
  path: string
  reason: string
}

export interface EmptiedSpace {
  path: string
  files: number
  decks: number
  cards: number
}

export const NOTE_LIMIT = 2 * 1024 * 1024
export const FILE_LIMIT = 50 * 1024 * 1024
const EMPTIED_FROM = 5
export const MANY = 5
const MAX_FAILURES = 3

interface OnDisk {
  item: LibraryItem
  text: string | null
  hash: string | null
  frozen?: boolean
}

type Transact = (fn: () => void) => void
type Fetch = (hash: string) => Promise<Uint8Array | null>
export interface TransferPlan {
  isFirst: boolean
  expect: (stage: TransferStage, scope: string, transfers: readonly ExpectedTransfer[], target?: string) => void
}

const MOVING = 'moving-'
const movingUid = (path: string): string | null => /^moving-([0-9a-z-]{36})-[^/]*$/i.exec(path)?.[1] ?? null

class SendingStopped extends Error {}

const NOT_THERE_YET = 'the device that changed it has not sent the content yet'
const NAME_TAKEN = 'something else has this name here'
const depthOf = (path: string): number => path.split('/').length
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const sameItem = (a: LibraryItem | null, b: LibraryItem): boolean =>
  a !== null && a.kind === b.kind && a.modified === b.modified && a.size === b.size && a.fileId === b.fileId

function decodeText(data: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)
  } catch {
    return null
  }
}

export interface SharedImages {
  noteOwn(scope: string, names: ReadonlySet<string>): void
  here(scope: string, names: ReadonlySet<string>): Map<string, string>
  there(scope: string): Map<string, string>
}

export interface LiveTexts {
  readonly isOpen: boolean
  readonly isEdited: boolean
  exchange(scope: string, doc: Y.Doc): string[]
  give(scope: string, doc: Y.Doc): string[]
  holds(scope: string, uid: string, text: string): boolean
  takeBase(scope: string, uid: string, synced: string | null): string | null
}

export interface LibraryDeps {
  rows: SyncRows
  host: LibraryHost
  doc: (scope: string) => Y.Doc
  hasContent: (doc: string) => boolean
  holder: (deckUid: string) => string | null
  rootDecks: (doc: string) => number[]
  transact: Transact
  clock: () => number
  device: string
  images: SharedImages
  log: (doc: string) => ItemLog | null
  live?: () => LiveTexts | null
}

interface Area {
  scope: string
  host: LibraryHost
  rows: ScopedRows
  doc: () => Y.Doc
  rules: TreeRules
  pins: Map<string, string>
  absent: Set<string>
  transact: Transact
  clock: () => number
  device: string
  log: () => ItemLog | null
  live: () => LiveTexts | null
}

export const SHARED = 'shared/'

export function announcedIn(user: Y.Doc): Map<string, string> {
  const spaces = new Map<string, string>()
  user.getMap<unknown>(VALUES).forEach((json, key) => {
    const uid = key.startsWith(SHARED) && typeof json === 'string' ? parse(json) : null
    const doc = key.slice(SHARED.length)
    if (typeof uid === 'string' && isUid(uid) && isSharedDoc(doc)) spaces.set(doc, uid)
  })
  return spaces
}

const inKeyOrder = (value: unknown): string =>
  JSON.stringify(value, (_key, part: unknown) => (typeof part === 'object' && part !== null && !Array.isArray(part) ? Object.fromEntries(Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1))) : part))

export class Library {
  private stale = true
  private unfinished = false
  private seen = ''
  private missing = false
  private left: LibraryProblem[] = []
  private failed: LibraryProblem[] = []
  private readonly unsent = new Map<string, LibraryProblem[]>()
  private readonly emptied = new Map<string, EmptiedSpace>()
  private readonly edited = new Map<string, Set<string>>()

  constructor(private readonly deps: LibraryDeps) {}

  watch(doc: Y.Doc, remote: string): void {
    for (const name of [FILES, VALUES, ALIASES]) {
      doc.getMap(name).observeDeep((_events, tx) => {
        if (tx.origin === remote) this.stale = true
      })
    }
  }

  changedHere(): boolean {
    return this.deps.live?.()?.isEdited === true || this.deps.host.signature() !== this.seen
  }

  needsExchange(): boolean {
    return this.stale || this.unfinished || this.deps.live?.()?.isOpen === true || this.changedHere()
  }

  status(): { missing: boolean; left: LibraryProblem[]; emptied: EmptiedSpace[] } {
    return { missing: this.missing, emptied: [...this.emptied.values()], left: [...this.left, ...this.failed, ...[...this.unsent.values()].flat()] }
  }

  noteEmptied(doc: string, lost: Partial<Omit<EmptiedSpace, 'path'>>): void {
    const path = this.pathOf(doc)
    if (path !== null) this.emptied.set(doc, { files: 0, decks: 0, cards: 0, ...this.emptied.get(doc), ...lost, path })
  }

  images(doc: Y.Doc): Set<string> {
    return imagesIn(new Map(doc.getMap<string>(VALUES).entries()))
  }

  renameImages(scope: string, renamed: ReadonlyMap<string, string>): void {
    const { host } = this.deps
    host.setSetting('spaces', renameSpaceImages(host.settings().spaces, renamed, (path, group, module) => {
      const owner = this.ownerOf(path) ?? USER_SCOPE
      return (group.private || module.private ? USER_SCOPE : owner) === scope
    }))
  }

  absentFiles(scope: string): ExpectedTransfer[] {
    if (!this.deps.host.withFiles()) return []
    const here = new Set(this.deps.rows.scoped(scope).files().map((row) => row.hash))
    return [...new Tree(this.deps.doc(scope)).nodes.values()].flatMap((node) => (node.kind === 'file' && !here.has(node.hash) ? [{ id: node.hash, size: node.size }] : []))
  }

  async send(scope: string, target: { has(hashes: string[]): Promise<boolean[]>; put(hash: string, data: Uint8Array): Promise<void> }, known: (hash: string) => boolean, note: (hash: string) => void, atOnce = 1, plan?: TransferPlan): Promise<void> {
    const unsent: LibraryProblem[] = []
    this.unsent.set(scope, unsent)
    const { rows, host } = this.area(scope)
    const waiting = rows.files().filter((row) => row.kind === 'file' && row.hash && !known(row.hash))
    if (!waiting.length) return
    const there = await target.has(waiting.map((row) => row.hash!))
    plan?.expect('files-out', scope, waiting.flatMap(({ hash, size }, i) => (there[i] ? [] : [{ id: hash!, size }])))
    const sendFile = async (row: FileRow, i: number): Promise<void> => {
      if (!there[i]) {
        try {
          const data = host.read(row.path)
          if ((await sha256(data)) !== row.hash) return
          await target.put(row.hash, data)
        } catch (e) {
          if (e instanceof SpaceMoved) throw new SendingStopped()
          unsent.push({ path: joined(this.pathOf(scope) ?? '', row.path), reason: message(e) })
          this.unfinished = true
          if (unsent.length >= MAX_FAILURES) throw new SendingStopped()
          return
        }
      }
      note(row.hash!)
    }
    try {
      await eachOf(waiting, atOnce, sendFile, ({ size }) => size)
    } catch (e) {
      if (!(e instanceof SendingStopped)) throw e
    }
  }

  fileHashes(scope: string): string[] {
    return [...new Tree(this.deps.doc(scope)).nodes.values()].flatMap((node) => (node.kind === 'file' ? [node.hash] : []))
  }

  keepLive(scope: string, ending: readonly string[]): void {
    const live = this.deps.live?.()
    const mount = this.deps.rows.mounts().find((row) => row.doc === scope)
    if (!live || mount?.readOnly !== false) return
    const typed = live.give(scope, this.deps.doc(scope)).filter((uid) => ending.includes(uid))
    const tree = new Tree(this.deps.doc(scope))
    for (const uid of typed) {
      tree.noteEdit(uid, 'text', this.deps.device)
      this.logOf(scope)?.edit(uid)
    }
    const { host, rows } = this.area(scope)
    const files = rows.files()
    const next = files.map((row) => {
      const text = ending.includes(row.uid) ? this.textOf(host, row.path) : null
      return text !== null && text !== row.text && live.holds(scope, row.uid, text) ? { ...row, text } : row
    })
    if (next.some((row, i) => row !== files[i])) rows.setFiles(next)
  }

  private textOf(host: LibraryHost, path: string): string | null {
    try {
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(host.read(path))
    } catch {
      return null
    }
  }

  readFile(scope: string, hash: string): Uint8Array | null {
    const row = this.deps.rows.scoped(scope).files().find((file) => file.kind === 'file' && file.hash === hash)
    try {
      return row ? this.area(scope).host.read(row.path) : null
    } catch {
      return null
    }
  }

  pathOf(doc: string): string | null {
    return readSharedSpaces(this.deps.host.settings()[SHARED_SPACES_SETTING]).find((mount) => mount.doc === doc)?.path ?? null
  }

  setPath(doc: string, path: string | null): void {
    const { host } = this.deps
    const { [doc]: before, ...others } = Object.fromEntries(readSharedSpaces(host.settings()[SHARED_SPACES_SETTING]).map((mount) => [mount.doc, mount.path]))
    if (before !== (path ?? undefined)) host.setSetting(SHARED_SPACES_SETTING, path === null ? others : { ...others, [doc]: path })
  }

  mounted(): { mount: MountRow; path: string | null }[] {
    return this.deps.rows.mounts().map((mount) => ({ mount, path: this.pathOf(mount.doc) }))
  }

  ownerOf(path: string): string | null {
    for (const { mount, path: space } of this.mounted()) {
      const inside = space === null ? null : insideOf(space, path)
      if (inside !== null && !isPrivateIn(inside)) return mount.doc
    }
    return null
  }

  isLost(doc: string): boolean {
    const mount = this.deps.rows.mounts().find((row) => row.doc === doc)
    const path = this.pathOf(doc)
    if (!mount || path === null) return false
    const item = this.deps.host.item(path)
    return item?.kind !== 'folder' || (mount.fileId !== '' && item.fileId !== '' && item.fileId !== mount.fileId)
  }

  private userRules(): TreeRules {
    return { pinned: new Set(this.deps.rows.mounts().map((mount) => mount.uid)), reserved: null }
  }

  private logOf(scope: string): ItemLog | null {
    const mount = scope === USER_SCOPE ? undefined : this.deps.rows.mounts().find((row) => row.doc === scope)
    return mount && !mount.fresh && mount.readOnly === false ? this.deps.log(scope) : null
  }

  area(scope: string): Area {
    const { rows, host, doc, transact, clock, device } = this.deps
    const common = { scope, rows: rows.scoped(scope), doc: () => doc(scope), transact, clock, device, log: () => this.logOf(scope), live: () => this.deps.live?.() ?? null }
    if (scope !== USER_SCOPE) {
      const fileId = rows.mounts().find((mount) => mount.doc === scope)?.fileId ?? ''
      return { ...common, host: new SpaceFolder(host, scope, fileId, () => this.pathOf(scope)), rules: { pinned: new Set(), reserved: PRIVATE_FOLDER }, pins: new Map(), absent: new Set() }
    }
    const spaces = this.mounted()
    const known = spaces.filter(({ path }) => path !== null)
    const lost = new Set(known.filter(({ mount }) => this.isLost(mount.doc)).map(({ mount }) => mount.doc))
    return {
      ...common,
      host: new OwnFolder(host, () => this.mounted().flatMap(({ path }) => path ?? [])),
      rules: this.userRules(),
      pins: new Map(known.filter(({ mount }) => !lost.has(mount.doc)).map(({ mount, path }) => [path!, mount.uid])),
      absent: new Set(known.filter(({ mount }) => lost.has(mount.doc)).map(({ mount }) => mount.uid))
    }
  }

  locate(): void {
    const { rows, host } = this.deps
    if (!rows.mounts().length) return
    let folders: LibraryItem[] | null = null
    const all = (): LibraryItem[] => (folders ??= (host.list() ?? []).filter((item) => item.kind === 'folder'))
    const userRows = rows.scoped(USER_SCOPE)
    for (const { mount, path } of this.mounted()) {
      if (path === null) continue
      const now = host.item(path)
      const isIt = (item: LibraryItem | null): item is LibraryItem => item?.kind === 'folder' && item.fileId !== '' && item.fileId === mount.fileId
      const found = mount.fileId ? all().find(isIt) : undefined
      const elsewhere = found && found.path !== path && (!isIt(now) || same(found.path) === same(path)) ? found : null
      if (elsewhere) host.relocate(path, elsewhere.path)
      else if (now?.kind === 'folder' && now.fileId !== mount.fileId) rows.setMount({ ...mount, fileId: now.fileId, fresh: mount.fresh || mount.fileId !== '' })
      const before = userRows.files().find((row) => row.uid === mount.uid)?.path
      const place = elsewhere?.path ?? path
      if (before !== undefined && before !== place && !host.item(before)) host.relocate(before, place)
    }
    this.separate()
  }

  private separate(): void {
    const { host } = this.deps
    for (const { mount, path } of this.mounted()) {
      const around = this.mounted().find((other) => other.mount.doc !== mount.doc && other.path !== null && path !== null && isWithin(path, other.path) && path !== other.path)
      if (!around || path === null || this.isLost(mount.doc)) continue
      const to = this.freeName(nameOf(path))
      host.move(path, to)
      host.relocate(path, to)
    }
  }

  freeName(name: string): string {
    const taken = (candidate: string): boolean => this.deps.host.item(candidate) !== null || this.mounted().some(({ path }) => path !== null && same(path) === same(candidate))
    return taken(name) ? numbered(name, taken) : name
  }

  absorb(): void {
    const { doc } = this.deps
    const own = new Tree(doc(USER_SCOPE), this.userRules())
    for (const { mount, path } of this.mounted()) {
      this.absorbRows(mount, path)
      const strays = own.children(mount.uid).filter((node) => !isPrivateIn(node.name))
      if (!strays.length || mount.readOnly === null || !this.deps.hasContent(mount.doc)) continue
      this.stale = true
      if (mount.readOnly) {
        const hidden = own.children(mount.uid).find((node) => node.kind === 'folder' && isPrivateIn(node.name))?.uid ?? crypto.randomUUID()
        if (!own.nodes.has(hidden)) own.add(hidden, 'folder', mount.uid, PRIVATE_FOLDER)
        for (const node of strays) own.set(node.uid, { parent: hidden, name: own.taken(hidden)(node.name) ? numbered(node.name, own.taken(hidden)) : node.name })
        continue
      }
      const shared = new Tree(doc(mount.doc))
      for (const stray of strays) {
        for (const node of [stray, ...own.below(stray.uid)]) {
          if (shared.nodes.has(node.uid)) own.remove(node.uid)
          else shared.adopt(own, node, node === stray ? '' : node.parent)
        }
      }
    }
  }

  announce(doc: string, uid: string): void {
    this.deps.doc(USER_SCOPE).getMap<string>(VALUES).set(SHARED + doc, JSON.stringify(uid))
  }

  withdraw(doc: string): void {
    this.deps.doc(USER_SCOPE).getMap<string>(VALUES).delete(SHARED + doc)
  }

  register(doc: string, uid: string): void {
    const { rows } = this.deps
    const row = rows.scoped(USER_SCOPE).files().find((file) => file.uid === uid)
    rows.setMount({ doc, uid, fileId: row?.fileId ?? '', readOnly: null, joined: false, fresh: true })
    if (row) this.setPath(doc, row.path)
    this.stale = true
  }

  folderAt(path: string): FileRow | null {
    return this.deps.rows.scoped(USER_SCOPE).files().find((row) => row.path === path && row.kind === 'folder') ?? null
  }

  shareFolder(doc: string, folder: FileRow): void {
    this.deps.rows.setMount({ doc, uid: folder.uid, fileId: folder.fileId, readOnly: false, joined: false, fresh: false })
    this.setPath(doc, folder.path)
    this.announce(doc, folder.uid)
    this.stale = true
  }

  mountFolder(doc: string, wanted: string): string {
    const { rows, host } = this.deps
    const name = this.freeName(wanted)
    const item = host.makeFolder(name)
    const uid = crypto.randomUUID()
    const own = new Tree(this.deps.doc(USER_SCOPE), this.userRules())
    own.add(uid, 'folder', '', own.taken('')(name) ? numbered(name, own.taken('')) : name)
    rows.setMount({ doc, uid, fileId: item.fileId, readOnly: null, joined: true, fresh: true })
    const files = rows.scoped(USER_SCOPE)
    files.setFiles([...files.files(), { uid, path: name, kind: 'folder', fileId: item.fileId, modified: item.modified, size: 0, text: null, hash: null, kept: false, sentTo: [], version: {}, base: null }])
    this.setPath(doc, name)
    this.announce(doc, uid)
    this.stale = true
    return name
  }

  remakeFolder(doc: string, wanted: string): string {
    const { rows, host } = this.deps
    const mount = rows.mounts().find((row) => row.doc === doc)!
    const before = this.pathOf(doc)
    const name = this.freeName(wanted)
    const { fileId, modified } = host.makeFolder(name)
    rows.setMount({ ...mount, fileId, fresh: true })
    const files = rows.scoped(USER_SCOPE)
    files.setFiles(files.files().map((row) => (row.uid === mount.uid ? { ...row, path: name, fileId, modified, sentTo: [] } : row)))
    if (before !== null) host.relocate(before, name)
    this.setPath(doc, name)
    this.stale = true
    return name
  }

  release(mount: MountRow): KeptSpace {
    const { rows, doc } = this.deps
    const path = this.pathOf(mount.doc)
    const isLost = this.isLost(mount.doc)
    const own = new Tree(doc(USER_SCOPE), this.userRules())
    const shared = new Tree(doc(mount.doc), { pinned: new Set(), reserved: PRIVATE_FOLDER })
    const files = rows.scoped(mount.doc).files()
    const here = new Map(files.map((row) => [row.uid, row]))
    const paths = shared.paths()
    const notDownloaded: string[] = []
    if (!own.nodes.has(mount.uid) && !isLost && (path !== null || files.length)) own.add(mount.uid, 'folder', '', path === null ? 'Shared space' : nameOf(path))
    if (!isLost) {
      const order = [...shared.nodes.values()].sort((a, b) => depthOf(paths.get(a.uid)!) - depthOf(paths.get(b.uid)!))
      const kept = new Set<string>()
      for (const node of order) if (here.has(node.uid)) for (let at: Node | undefined = node; at && !kept.has(at.uid); at = shared.nodes.get(at.parent)) kept.add(at.uid)
      for (const node of order) {
        if (own.nodes.has(node.uid) || own.wasDeleted(node.uid)) continue
        if (node.kind === 'folder' && !kept.has(node.uid)) continue
        if (!kept.has(node.uid)) {
          notDownloaded.push(paths.get(node.uid)!)
          continue
        }
        const hash = here.get(node.uid)?.hash
        own.copy(node, node.parent || mount.uid, node.kind === 'file' ? { hash: hash ?? node.hash } : {})
      }
      own.repair()
      const mine = rows.scoped(USER_SCOPE)
      if (path !== null) {
        const known = mine.files()
        const uids = new Set(known.map((row) => row.uid))
        mine.setFiles([...known, ...files.filter((row) => !uids.has(row.uid)).map((row) => ({ ...row, path: joined(path, row.path), sentTo: [] }))])
      }
    }
    this.withdraw(mount.doc)
    this.setPath(mount.doc, null)
    this.unsent.delete(mount.doc)
    this.edited.delete(mount.doc)
    this.stale = true
    return { path: isLost ? null : path, notDownloaded }
  }

  private absorbRows(mount: MountRow, path: string | null): void {
    if (path === null || mount.readOnly) return
    const { rows } = this.deps
    const own = rows.scoped(USER_SCOPE)
    const files = own.files()
    const moving = files.flatMap((row): FileRow[] => {
      const inside = insideOf(path, row.path)
      return inside && !isPrivateIn(inside) ? [{ ...row, path: inside, sentTo: row.sentTo ?? [] }] : []
    })
    if (!moving.length) return
    const uids = new Set(moving.map((row) => row.uid))
    this.noteEdited(mount, uids, files)
    const shared = rows.scoped(mount.doc)
    const there = shared.files()
    const known = new Set(there.map((row) => row.uid))
    shared.setFiles([...there, ...moving.filter((row) => !known.has(row.uid))])
    shared.setFilesRoot(`${mount.doc}\n${mount.fileId}`)
    own.setFiles(files.filter((row) => !uids.has(row.uid)))
  }

  private noteEdited(mount: MountRow, uids: ReadonlySet<string>, files: FileRow[]): void {
    if (!mount.fresh) return
    const byPath = new Map(files.map((row) => [row.path, row.uid]))
    const ref = (path: string): string => (path === '' ? '' : (byPath.get(path) ?? `${ref(parentPath(path))}/${nameOf(path)}`))
    const here = encodeValues(localValues(this.deps.host), { deckUid: (id) => this.deps.rows.deckById(id)?.uid ?? null, deckId: () => null, ref, path: () => null, shared: false })
    const base = this.deps.rows.scoped(USER_SCOPE).values()
    const edited = this.edited.get(mount.doc) ?? new Set<string>()
    for (const key of new Set([...here.keys(), ...base.keys()])) {
      if ((here.get(key) ?? null) === (base.get(key)?.local ?? null)) continue
      if (key.startsWith(PLACE)) edited.add(key)
      const [, uid] = key.split('/')
      if (key.startsWith(MARK) && uids.has(uid)) edited.add(key)
      if ((key.startsWith(SPACE) || key.startsWith(BLOCK)) && (uid === mount.uid || uids.has(uid))) edited.add(SPACE + (uid === mount.uid ? '' : uid))
    }
    this.edited.set(mount.doc, edited)
  }

  async exchange(fetch: (scope: string) => Fetch, target: string, atOnce = 1, plan?: TransferPlan): Promise<boolean> {
    const signature = this.deps.host.signature()
    this.stale = false
    this.unfinished = false
    this.missing = false
    this.left = []
    this.failed = []
    try {
      const changed = await this.run(fetch, target, atOnce, plan)
      this.seen = changed ? '' : signature
      return changed
    } catch (e) {
      this.stale = true
      throw e
    }
  }

  private async run(fetch: (scope: string) => Fetch, target: string, atOnce: number, plan?: TransferPlan): Promise<boolean> {
    const { rows } = this.deps
    this.locate()
    rows.transaction(() => this.deps.transact(() => this.absorb()))
    const own = new Exchange(this.area(USER_SCOPE), fetch(USER_SCOPE), target, atOnce, plan)
    let changed = await own.run()
    this.collect(own, '')
    if (own.missing || !own.arranged) return changed
    this.follow(own)
    const running = new Map<string, Exchange>()
    for (const { mount } of this.mounted()) {
      const path = this.pathOf(mount.doc)
      if (path === null || !this.deps.hasContent(mount.doc)) continue
      if (this.isLost(mount.doc)) {
        this.left.push({ path, reason: 'the folder of this shared space is missing. Nothing is deleted for the others. Put the folder back, or join again' })
        continue
      }
      const exchange = new Exchange(this.area(mount.doc), fetch(mount.doc), target, atOnce, plan)
      try {
        changed = (await exchange.run()) || changed
        if (exchange.arranged && !exchange.changedLately && !this.isLost(mount.doc)) running.set(mount.doc, exchange)
        if (exchange.lostMany()) this.noteEmptied(mount.doc, { files: exchange.trashedFiles })
        if (exchange.emptied) this.left.push({ path, reason: 'everything in this shared space was gone from this device. Nothing was deleted for the others, and it comes back' })
      } catch (e) {
        changed = true
        this.unfinished = true
        if (!(e instanceof SpaceMoved)) this.failed.push({ path, reason: message(e) })
      }
      this.collect(exchange, path)
    }
    if (own.changedLately) return changed
    return this.exchangeValues(own, running) || changed
  }

  private collect(run: Exchange, folder: string): void {
    const outer = (problem: LibraryProblem): LibraryProblem => ({ ...problem, path: joined(folder, problem.path) })
    this.missing ||= run.missing && folder === ''
    this.left.push(...run.left.map(outer))
    this.failed.push(...run.failed.map(outer))
    this.unfinished ||= run.waiting
  }

  private follow(own: Exchange): void {
    const { rows, host } = this.deps
    for (const { mount, path } of this.mounted()) {
      const now = own.pathOf(mount.uid)
      if (now === undefined || now === path) continue
      if (path === null) this.setPath(mount.doc, now)
      else host.relocate(path, now)
      const item = host.item(now)
      if (item) rows.setMount({ ...mount, fileId: item.fileId })
    }
  }

  private exchangeValues(own: Exchange, running: ReadonlyMap<string, Exchange>): boolean {
    const { rows, rootDecks, holder } = this.deps
    let changed = false
    rows.transaction(() => {
      const spaces = this.mounted().flatMap(({ mount, path }) => (path === null ? [] : [{ mount, path, places: running.get(mount.doc)?.places() ?? storedPlaces(rows.scoped(mount.doc).files()) }]))
      const spaceAt = (path: string): (typeof spaces)[number] | undefined => spaces.find((space) => inside(space, path) !== null)
      const inside = (space: { path: string }, path: string): string | null => {
        const at = insideOf(space.path, path)
        return at === null || isPrivateIn(at) ? null : at
      }
      const deckFolders = (this.deps.host.settings().deckFolders ?? {}) as Record<string, string>
      const folderOfDeck = (id: number): string => {
        let deck = rows.deckById(id)
        while (deck?.parent_id != null) deck = rows.deckById(deck.parent_id)
        return (deck && deckFolders[String(deck.id)]) ?? ''
      }
      const everywhere = (mine: FilePlaces, settled: boolean): Places => ({
        shared: false,
        isPrivate: (module) => {
          const place = module.kind === 'deck' ? folderOfDeck(module.deckId) : 'path' in module ? module.path : ''
          return spaces.some((space) => isPrivateIn(insideOf(space.path, place) ?? ''))
        },
        deckUid: (id) => rows.deckById(id)?.uid ?? null,
        deckId: (uid) => rows.deck(uid)?.id ?? null,
        ref: (path) => {
          const space = spaceAt(path)
          return space ? `${space.mount.doc}:${space.places.ref(inside(space, path)!, settled)}` : mine.ref(path, settled)
        },
        path: (ref) => {
          const shared = /^(s-[0-9a-f-]+):(.*)$/s.exec(ref)
          if (!shared) return mine.path(ref)
          const space = spaces.find(({ mount }) => mount.doc === shared[1])
          const at = space?.places.path(shared[2]) ?? null
          return space && at !== null ? under(space.path, at) : null
        }
      })
      const within = (space: (typeof spaces)[number], settled: boolean): Places => {
        let exams: ExamEvent[] | undefined
        const values = this.deps.doc(space.mount.doc).getMap<unknown>(VALUES)
        return {
          shared: true,
          exams: () => (exams ??= readCalendarEvents(this.deps.host.settings()[CALENDAR_SETTING]).filter(isExam)),
          known: (key) => {
            const json = values.get(key)
            return typeof json === 'string' ? json : undefined
          },
          roundOf: (page, id) => ownParts.get(space.mount.doc)?.roundOf(page, id, settled) ?? 0,
          deckUid: (id) => {
            const uid = rows.deckById(id)?.uid
            return uid !== undefined && holder(uid) === space.mount.doc ? uid : null
          },
          deckId: (uid) => (holder(uid) === space.mount.doc ? (rows.deck(uid)?.id ?? null) : null),
          ref: (path) => {
            const at = inside(space, path)
            return at === null ? null : space.places.ref(at, settled)
          },
          path: (ref) => {
            const at = space.places.path(ref)
            return at === null || isPrivateIn(at) || !at.split('/').every((name) => name === '' ? at === '' : isName(name)) ? null : under(space.path, at)
          }
        }
      }
      const ownPlaces = own.places()
      const parts = [
        { scope: USER_SCOPE, fresh: false, live: true, places: (settled: boolean) => everywhere(ownPlaces, settled), path: '' },
        ...spaces.map((space) => ({ scope: space.mount.doc, fresh: space.mount.fresh, live: running.has(space.mount.doc), places: (settled: boolean) => within(space, settled), path: space.path }))
      ]
      const valuesIn = (scope: string) => (): Values => new Map([...this.deps.doc(scope).getMap<unknown>(VALUES).entries()].filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
      const userBase = spaces.length ? rows.scoped(USER_SCOPE).values() : new Map<string, never>()
      const ownParts = new Map(
        spaces
          .filter(({ mount }) => running.has(mount.doc))
          .map(({ mount }) => [
            mount.doc,
            new OwnParts(mount.doc, (settled) => everywhere(ownPlaces, settled), valuesIn(USER_SCOPE), valuesIn(mount.doc), userBase, rows.scoped(mount.doc).values(), mount.readOnly === true)
          ])
      )
      const pagesIn = (local: LocalValues): Record<string, Space> => readSpaces(local.settings.spaces)
      const withPages = (local: LocalValues, pages: Record<string, Space>): LocalValues => ({ ...local, settings: { ...local.settings, spaces: pages } })
      const ownValues = (all: ReadonlyMap<string, LocalValues>, settled: boolean): Values => {
        const own: Values = new Map()
        for (const [doc, parts] of ownParts) for (const [key, json] of parts.encode(pagesIn(all.get(doc)!), settled)) own.set(key, json)
        const isWaiting = (key: string): boolean => isOwnKey(key) && !ownParts.has(spaceOfOwnKey(key)) && spaces.some(({ mount }) => mount.doc === spaceOfOwnKey(key))
        for (const [key, { local }] of userBase) if (local !== null && isWaiting(key)) own.set(key, local)
        return own
      }
      const before = this.local()
      const split = (local: LocalValues): Map<string, LocalValues> => this.split(local, parts.map((part) => part.scope), (path) => spaceAt(path)?.mount.doc ?? USER_SCOPE)
      const locals = split(before)
      for (const [doc, parts] of ownParts) locals.set(doc, withPages(locals.get(doc)!, parts.marked(pagesIn(locals.get(doc)!))))
      const values = new Map<string, Values>()
      const results = parts.map((part): LocalValues => {
        const whole = locals.get(part.scope)!
        if (!part.live) return whole
        const places = part.places(false)
        const aside = ownParts.get(part.scope)
        const mine = aside ? withPages(whole, aside.without(pagesIn(whole), false)) : whole
        const typed = encodeValues(mine, places)
        if (part.scope === USER_SCOPE) for (const [key, json] of ownValues(locals, false)) typed.set(key, json)
        const here = renameValueImages(typed, this.deps.images.there(part.scope))
        this.deps.transact(() => {
          const sent = this.sendValues(part.scope, here, imagesIn(typed), part.fresh, (key) => aside?.wasOwn(key) === true)
          aside?.withdraw(this.deps.doc(part.scope).getMap<string>(VALUES))
          const log = sent.length ? this.logOf(part.scope) : null
          if (!log) return
          const known: Values = new Map([...rows.scoped(part.scope).values()].flatMap(([key, { local }]) => (local === null ? [] : [[key, local]])))
          log.values(this.deps.doc(part.scope), new Tree(this.deps.doc(part.scope)), sent, known, here)
        })
        const shared = this.deps.doc(part.scope).getMap<string>(VALUES)
        const usable: Values = new Map([...shared.entries()].filter(([key, json]) => typeof json === 'string' && (own.withFiles || !key.startsWith(MARK))))
        values.set(part.scope, usable)
        const after = decodeValues(renameValueImages(usable, this.deps.images.here(part.scope, imagesIn(usable))), places, mine)
        if (part.scope === USER_SCOPE) return after
        const folders = after.settings.deckFolders as Record<string, string>
        for (const id of rootDecks(part.scope)) folders[id] ??= part.path
        const pages = after.settings.spaces as Record<string, unknown>
        const page = readSpaces(mine.settings.spaces)[part.path]
        if (page) pages[part.path] ??= page
        return aside ? withPages(after, aside.restored(pagesIn(after), pagesIn(whole))) : after
      })
      const after = this.combine(before, results)
      changed = this.applySettings(before, after)
      if (own.withFiles) changed = this.applyAnnotations(before, after, parts[0].places(false)) || changed
      const settled = split(this.local())
      const unsent = results.flatMap((result) => (result.movedExams ?? []).map((exam) => EVENT + exam.id))
      for (const part of parts) {
        if (!part.live) continue
        const remote = values.get(part.scope)!
        const local = settled.get(part.scope)!
        const aside = ownParts.get(part.scope)
        const typed = encodeValues(aside ? withPages(local, aside.without(pagesIn(local), true)) : local, part.places(true))
        if (part.scope === USER_SCOPE) for (const [key, json] of ownValues(settled, true)) typed.set(key, json)
        const here = renameValueImages(typed, this.deps.images.there(part.scope))
        if (part.scope === USER_SCOPE) for (const key of unsent) here.set(key, remote.get(key) ?? '')
        rows.scoped(part.scope).setValues(here, remote)
        this.edited.delete(part.scope)
      }
      for (const { mount } of spaces) if (mount.fresh && running.has(mount.doc)) rows.setMount({ ...rows.mounts().find((row) => row.doc === mount.doc)!, fresh: false })
    })
    return changed
  }

  private local(): LocalValues {
    return localValues(this.deps.host)
  }

  private split(local: LocalValues, scopes: string[], ownerOf: (path: string) => string): Map<string, LocalValues> {
    const { rows, holder } = this.deps
    const deckOwner = (id: string): string => {
      const uid = rows.deckById(Number(id))?.uid
      const doc = uid === undefined ? null : holder(uid)
      return doc !== null && scopes.includes(doc) ? doc : USER_SCOPE
    }
    const pick = (stored: unknown, scope: string, ownerOfKey: (key: string) => string): Record<string, unknown> =>
      Object.fromEntries(Object.entries((stored ?? {}) as Record<string, unknown>).filter(([key]) => ownerOfKey(key) === scope))
    return new Map(
      scopes.map((scope) => {
        const { deckFolders, spaces, ...personal } = local.settings
        const own = { deckFolders: pick(deckFolders, scope, deckOwner), spaces: pick(spaces, scope, ownerOf) }
        return [scope, { settings: scope === USER_SCOPE ? { ...personal, ...own } : own, annotations: new Map([...local.annotations].filter(([path]) => ownerOf(path) === scope)) }]
      })
    )
  }

  private combine(before: LocalValues, parts: LocalValues[]): LocalValues {
    const merged = (key: 'deckFolders' | 'spaces'): Record<string, unknown> => Object.assign({}, ...parts.map((part) => part.settings[key])) as Record<string, unknown>
    const spaces = merged('spaces')
    const moved = new Map(parts.flatMap((part) => part.movedExams ?? []).map((exam) => [exam.id, exam]))
    const calendar = parts[0].settings[CALENDAR_SETTING]
    const events = moved.size ? readCalendarEvents(calendar).map((event) => moved.get(event.id) ?? event) : calendar
    const order = [...Object.keys((before.settings.spaces ?? {})), ...Object.keys(spaces).sort()]
    return {
      settings: { ...parts[0].settings, [CALENDAR_SETTING]: events, deckFolders: merged('deckFolders'), spaces: Object.fromEntries(order.filter((path) => Object.hasOwn(spaces, path)).map((path) => [path, spaces[path]])) },
      annotations: new Map(parts.flatMap((part) => [...part.annotations]))
    }
  }

  private sendValues(scope: string, here: Values, typed: ReadonlySet<string>, fresh: boolean, wasOwn: (key: string) => boolean): SentValue[] {
    const shared = this.deps.doc(scope).getMap<string>(VALUES)
    const there = new Map([...shared.entries()].filter(([, json]) => typeof json === 'string'))
    const withFiles = this.deps.host.withFiles()
    const imagesThere = imagesIn(there)
    const sent: SentValue[] = []
    const send = (key: string, mine: string): void => {
      sent.push({ key, before: there.get(key), after: mine })
      shared.set(key, mine)
      this.deps.images.noteOwn(scope, new Set([...imagesIn(new Map([[key, mine]]))].filter((name) => typed.has(name) && !imagesThere.has(name))))
    }
    if (fresh) {
      const edited = this.edited.get(scope) ?? new Set<string>()
      const isEdited = (key: string): boolean => edited.has(key.startsWith(BLOCK) ? SPACE + key.slice(BLOCK.length, key.indexOf('/', BLOCK.length)) : key)
      for (const [key, mine] of here) if (isEdited(key) && there.get(key) !== mine) send(key, mine)
      return sent
    }
    const base = this.deps.rows.scoped(scope).values()
    for (const key of [...new Set([...base.keys(), ...here.keys()])].sort((a, b) => Number(here.has(a)) - Number(here.has(b)))) {
      if (!withFiles && key.startsWith(MARK)) continue
      const mine = here.get(key)
      const known = base.get(key)
      const theirs = there.get(key)
      if (mine === (known?.local ?? undefined)) continue
      if (mine === undefined) {
        if (theirs === known?.remote && (scope === USER_SCOPE || key !== SPACE)) {
          sent.push({ key, before: theirs, after: undefined })
          shared.delete(key)
          there.delete(key)
        }
      } else if (known?.local && theirs && theirs !== known.remote && key.startsWith(MARK)) {
        const merged = mergeMark(known.local, mine, theirs)
        if (merged !== theirs) send(key, merged)
      } else if (known ? theirs !== mine : theirs === undefined && (wasOwn(key) || !isRepeatedBlock(key, mine, there))) send(key, mine)
    }
    return sent
  }

  private applySettings(before: LocalValues, after: LocalValues): boolean {
    let changed = false
    for (const [key, value] of Object.entries(after.settings)) {
      if (!SYNCED.has(key)) continue
      const now = before.settings[key]
      const empty = Array.isArray(value) ? !value.length : !Object.keys(value as object).length
      if ((now === undefined && empty) || inKeyOrder(now) === inKeyOrder(value)) continue
      this.deps.host.setSetting(key, value)
      changed = true
    }
    return changed
  }

  private applyAnnotations(before: LocalValues, after: LocalValues, places: Places): boolean {
    let changed = false
    for (const path of new Set([...before.annotations.keys(), ...after.annotations.keys()])) {
      const next = after.annotations.get(path) ?? []
      if (JSON.stringify(before.annotations.get(path) ?? []) === JSON.stringify(next)) continue
      if (!after.annotations.has(path) && places.ref(path)?.includes('/')) continue
      this.deps.host.setAnnotations(path, next)
      changed = true
    }
    return changed
  }
}

const SYNCED = new Set(['deckFolders', 'folderLimits', 'favoriteSpaces', 'spaceDefaults', CALENDAR_SETTING, 'spaces'])

function localValues(host: LibraryHost): LocalValues {
  const settings = host.settings()
  const spaces = settings.spaces === undefined ? undefined : readSpaces(settings.spaces)
  const calendar = settings[CALENDAR_SETTING] === undefined ? undefined : readCalendarEvents(settings[CALENDAR_SETTING])
  return { settings: { ...settings, spaces, [CALENDAR_SETTING]: calendar }, annotations: host.withFiles() ? host.annotations() : new Map<string, PdfAnnotation[]>() }
}

interface FilePlaces {
  ref(path: string, settled: boolean): string
  path(ref: string): string | null
}

const under = (space: string, inside: string): string => (inside === '' ? space : joined(space, inside))

const refBy = (uidOf: (path: string) => string | null): ((path: string) => string) => {
  const ref = (path: string): string => (path === '' ? '' : (uidOf(path) ?? `${ref(parentPath(path))}/${nameOf(path)}`))
  return ref
}

function pathBy(ref: string, pathOf: (uid: string) => string | undefined): string | null {
  const cut = ref.indexOf('/')
  const head = cut < 0 ? ref : ref.slice(0, cut)
  const rest = cut < 0 ? '' : ref.slice(cut + 1)
  const folder = head === '' ? '' : pathOf(head)
  return folder === undefined ? null : rest ? joined(folder, rest) : folder
}

function storedPlaces(files: FileRow[]): FilePlaces {
  const uids = new Map(files.map((row) => [row.path, row.uid]))
  const paths = new Map(files.map((row) => [row.uid, row.path]))
  return { ref: refBy((path) => uids.get(path) ?? null), path: (ref) => pathBy(ref, (uid) => paths.get(uid)) }
}

class Exchange {
  missing = false
  waiting = false
  arranged = false
  changedLately = false
  emptied = false
  trashedFiles = 0
  private filesBefore = 0
  readonly left: LibraryProblem[] = []
  readonly failed: LibraryProblem[] = []
  private changed = false
  private readonly rows: ScopedRows
  private readonly host: LibraryHost
  private readonly onDisk = new Map<string, OnDisk>()
  private readonly current = new Map<string, string>()
  private readonly oldPaths = new Map<string, string>()
  private readonly scanned = new Map<string, string>()
  private readonly kept = new Set<string>()
  private readonly matched = new Map<string, OnDisk>()
  private readonly lostHere = new Set<string>()
  private readonly sentTo = new Map<string, string[] | null>()
  private readonly listed = new Set<string>()
  private readonly spares: FileRow[] = []
  private readonly rewritten = new Set<string>()
  private readonly seenVersions = new Map<string, Version>()
  readonly withFiles: boolean

  constructor(
    private readonly deps: Area,
    private readonly fetch: Fetch,
    private readonly target: string,
    private readonly atOnce: number,
    private readonly plan?: TransferPlan
  ) {
    this.rows = deps.rows
    this.host = deps.host
    this.withFiles = deps.host.withFiles()
  }

  async run(): Promise<boolean> {
    const listed = this.host.list()
    for (const item of listed ?? []) this.listed.add(same(item.path))
    const index = this.index(listed)
    if (index === null) return false
    this.filesBefore = [...index.values()].filter((row) => row.kind !== 'folder').length
    const items = (listed ?? []).filter((item) => (this.withFiles || item.kind === 'folder') && this.nameFits(item))
    const matches = await this.match(items, index)
    this.rows.transaction(() => {
      const typed = this.deps.live()?.exchange(this.deps.scope, this.deps.doc()) ?? []
      this.deps.transact(() => this.takeIn(matches, index, typed))
      this.remember(this.tree(), index)
      this.rows.addFiles(this.spares)
    })
    const tree = this.tree()
    const gone = [...index.values(), ...this.spares].filter((row) => !tree.nodes.has(row.uid) && !tree.unfit.has(row.uid) && this.current.has(row.uid))
    await this.trashGone(gone)
    if (tree.unfit.size) this.left.push({ path: '', reason: `${tree.unfit.size} items have a name or a path that is too long` })
    const paths = tree.paths()
    const blocked = this.arrange(tree, paths)
    await this.trashEmptied(gone)
    await this.fill(tree, paths, blocked, index)
    this.remember(tree, index)
    this.arranged = true
    if (listed && this.changedMeanwhile(listed)) this.waiting = this.changedLately = true
    return this.changed
  }

  lostMany(): boolean {
    return this.trashedFiles >= MANY && this.trashedFiles * 2 >= this.filesBefore
  }

  private changedMeanwhile(before: LibraryItem[]): boolean {
    const now = this.host.list()
    if (!now) return true
    const untracked = new Set(before.filter((item) => !this.scanned.has(item.path)).map((item) => item.path))
    const tracked = new Map([...this.current].map(([uid, path]) => [path, uid]))
    return now.some((item) => {
      if (!this.withFiles && item.kind !== 'folder') return false
      const uid = tracked.get(item.path)
      if (uid === undefined) return !untracked.has(item.path)
      return item.kind === 'folder' && !this.isFolderOf(uid, item)
    })
  }

  private isFolderOf(uid: string, item: LibraryItem | null): boolean {
    const known = (this.onDisk.get(uid) ?? this.matched.get(uid))?.item.fileId
    return item?.kind === 'folder' && (!known || !item.fileId || known === item.fileId)
  }

  private folderIsInPlace(uid: string): boolean {
    return uid === '' || this.isFolderOf(uid, this.host.item(this.pathNow(uid)))
  }

  private hasUnlistedItem(path: string): boolean {
    const parts = path.split('/')
    const first = parts.map((_, i) => parts.slice(0, i + 1).join('/')).find((at) => !this.listed.has(same(at)))
    return first !== undefined && this.host.item(first) !== null
  }

  private tree(): Tree {
    return new Tree(this.deps.doc(), this.deps.rules)
  }

  pathOf(uid: string): string | undefined {
    return this.current.get(uid)
  }

  private heldNodes(tree: Tree): Set<string> {
    const held = [...this.deps.absent].flatMap((uid) => [uid, ...tree.below(uid).map((node) => node.uid)])
    const strays = [...this.deps.rules.pinned].flatMap((uid) => tree.children(uid).filter((node) => !isPrivateIn(node.name)))
    return new Set([...held, ...strays.flatMap((node) => [node.uid, ...tree.below(node.uid).map(({ uid }) => uid)])])
  }

  private isHeld(row: FileRow, index: Map<string, FileRow>): boolean {
    return [...this.deps.absent].some((uid) => row.uid === uid || isWithin(row.path, index.get(uid)?.path ?? '\n'))
  }

  private index(listed: LibraryItem[] | null): Map<string, FileRow> | null {
    let rows = this.rows.files()
    for (const row of rows) this.oldPaths.set(row.path, row.uid)
    const known = this.rows.filesRoot()
    const rootId = this.host.rootId()
    if (listed === null && rows.length && known?.startsWith(`${this.host.root()}\n`)) {
      this.missing = true
      return null
    }
    const moved = known !== rootId
    const emptied = rows.length >= (this.deps.scope === USER_SCOPE ? EMPTIED_FROM : 2) && !listed?.length
    this.emptied = emptied && !moved
    if (moved || emptied) {
      this.rows.clearFiles()
      this.rows.forgetValues(MARK)
      rows = []
    }
    if (!this.withFiles) {
      this.rows.forgetValues(MARK)
      rows = rows.filter((row) => row.kind === 'folder')
    } else rows = rows.filter((row) => !row.kept || this.host.item(row.path))
    return new Map(rows.map((row) => [row.uid, row]))
  }

  private nameFits(item: LibraryItem): boolean {
    if (isPath(item.path)) return true
    this.left.push({ path: item.path, reason: 'this name does not work on every device' })
    return false
  }

  private tooLarge(item: LibraryItem): boolean {
    return item.kind !== 'folder' && item.size > (item.kind === 'note' ? NOTE_LIMIT : FILE_LIMIT)
  }

  private async content(item: LibraryItem): Promise<OnDisk | null> {
    if (item.kind === 'folder') return { item, text: null, hash: null }
    if (this.tooLarge(item)) {
      this.left.push({ path: item.path, reason: item.kind === 'note' ? 'larger than 2 MB' : 'larger than 50 MB' })
      return null
    }
    try {
      const data = this.host.read(item.path)
      if (!sameItem(this.host.item(item.path), item)) {
        this.waiting = true
        return null
      }
      if (item.kind === 'file') return { item, text: null, hash: await sha256(data) }
      const text = decodeText(data)
      if (text !== null) return { item, text, hash: null }
      this.left.push({ path: item.path, reason: 'not a UTF-8 text' })
    } catch (e) {
      this.failed.push({ path: item.path, reason: message(e) })
    }
    return null
  }

  private async match(items: LibraryItem[], index: Map<string, FileRow>): Promise<{ row: FileRow | null; disk: OnDisk }[]> {
    const byPath = new Map([...index.values()].map((row) => [same(row.path), row]))
    const byFileId = new Map([...index.values()].map((row) => [`${row.kind}/${row.fileId}`, row]))
    const found = new Map<LibraryItem, FileRow>()
    const used = new Set<string>()
    const claim = (item: LibraryItem, row: FileRow | undefined): void => {
      if (!row || used.has(row.uid) || row.kind !== item.kind || found.has(item)) return
      used.add(row.uid)
      found.set(item, row)
    }
    for (const item of items) claim(item, index.get(movingUid(item.path) ?? ''))
    for (const item of items) claim(item, index.get(this.deps.pins.get(item.path) ?? ''))
    for (const uid of [...this.deps.pins.values(), ...this.deps.absent]) used.add(uid)
    for (const item of items) claim(item, byPath.get(same(item.path)))
    for (const item of items) if (item.fileId) claim(item, byFileId.get(`${item.kind}/${item.fileId}`))
    const byItemPath = new Map(items.map((item) => [item.path, item]))
    for (const item of [...items].sort((a, b) => depthOf(a.path) - depthOf(b.path))) {
      const folder = byItemPath.get(parentPath(item.path))
      const folderRow = folder && found.get(folder)
      if (folderRow) claim(item, byPath.get(same(joined(folderRow.path, nameOf(item.path)))))
    }

    const out: { row: FileRow | null; disk: OnDisk }[] = []
    const unknown: OnDisk[] = []
    for (const item of items) {
      const row = found.get(item)
      const unchanged = row && (item.kind === 'folder' || (row.modified === item.modified && row.size === item.size && row.fileId === item.fileId))
      const disk = unchanged ? { item, text: row.text, hash: row.hash } : await this.content(item)
      if (disk && row) out.push({ row, disk })
      else if (disk) unknown.push(disk)
      else if (row) out.push({ row, disk: { item, text: row.text, hash: row.hash, frozen: true } })
    }
    for (const disk of unknown) {
      const same = [...index.values()].filter(
        (row) => !used.has(row.uid) && row.kind === disk.item.kind && row.size > 0 && (disk.hash ? row.hash === disk.hash : !!disk.text && row.text === disk.text)
      )
      const row = same.length === 1 ? same[0] : null
      if (row) used.add(row.uid)
      out.push({ row, disk })
    }
    return out.sort((a, b) => depthOf(a.disk.item.path) - depthOf(b.disk.item.path) || (a.disk.item.path < b.disk.item.path ? -1 : 1))
  }

  private takeIn(matches: { row: FileRow | null; disk: OnDisk }[], index: Map<string, FileRow>, typed: readonly string[]): void {
    const tree = this.tree()
    const log = this.deps.log()
    for (const uid of typed) {
      if (!tree.nodes.has(uid)) continue
      tree.noteEdit(uid, 'text', this.deps.device)
      log?.edit(uid)
    }
    for (const [path, uid] of this.deps.pins) if (!tree.nodes.has(uid)) tree.add(uid, 'folder', '', nameOf(path))
    tree.repair()
    const claimed = new Set(matches.flatMap(({ row }) => row?.uid ?? []))
    const byPlace = new Map([...tree.nodes.values()].map((node) => [childKey(node.parent, node.name), node.uid]))
    const folders = new Map<string, string>([['', '']])

    const holder = (path: string): string => {
      const uid = folders.get(path)!
      if (path === '' || tree.nodes.has(uid)) return uid
      tree.add(uid, 'folder', holder(parentPath(path)), nameOf(path))
      this.kept.delete(uid)
      this.onDisk.set(uid, this.matched.get(uid)!)
      return uid
    }

    const holders = this.folderHolders(tree, matches)
    for (const { row, disk } of matches) {
      const { item } = disk
      const { path, kind } = item
      const name = nameOf(path)
      if (row && this.isRepeated(tree, row, disk) && this.isAsBefore(row, disk) && this.isOutdated(tree, row)) {
        this.setAside(row, disk)
        continue
      }
      if (row && !this.isRepeated(tree, row, disk)) {
        const node = tree.nodes.get(row.uid) ?? tree.nodes.get(tree.alias(row.uid))
        const uid = node?.uid ?? row.uid
        this.scanned.set(path, uid)
        if (kind === 'folder') folders.set(path, uid)
        if (kind === 'folder' && holders.get(uid) !== item) {
          this.setAside(row, disk)
          continue
        }
        this.matched.set(uid, disk)
        const wasIn = tree.alias(this.oldPaths.get(parentPath(row.path)) ?? '')
        const moved = movingUid(path) !== row.uid && (nameOf(row.path) !== name || (parentPath(path) !== parentPath(row.path) && folders.get(parentPath(path)) !== wasIn))
        const edited = kind === 'note' ? disk.text !== row.text : disk.hash !== row.hash
        const before = log && node && (moved || edited) ? log.before(tree, node, edited) : null
        if (!node) {
          this.current.set(uid, path)
          if (row.kept) this.kept.add(uid)
          if (row.kept || (!moved && !edited && tree.unfit.has(row.uid)) || (!moved && !edited && !this.isUnsent(row) && !tree.deletedUnseen(row.uid, row.version))) continue
          if (kind !== 'folder') {
            const back = this.bringBack(tree, row, disk, holder(parentPath(path)))
            if (edited) log?.edit(back)
            continue
          }
          tree.add(uid, kind, holder(parentPath(path)), name, disk)
        } else if (moved) {
          tree.set(uid, { parent: holder(parentPath(path)), name })
          tree.noteEdit(uid, 'place', this.deps.device)
        }
        this.place(tree, uid, disk, uid === row.uid || (!edited && this.isOutdated(tree, row)) ? row : null, !node || moved || edited ? [] : row.sentTo)
        if (before && this.onDisk.has(uid)) log!.changedFrom(uid, before)
        continue
      }
      const parent = folders.get(parentPath(path))!
      const there = byPlace.get(childKey(parent, name))
      const pin = this.deps.pins.get(path)
      const adopted = pin ?? (there !== undefined && !this.deps.rules.pinned.has(there) && !claimed.has(there) && !this.onDisk.has(there) && tree.nodes.get(there)?.kind === kind ? there : null)
      const uid = adopted ?? crypto.randomUUID()
      const known = adopted ? (index.get(adopted) ?? null) : null
      if (adopted) claimed.add(adopted)
      this.scanned.set(path, uid)
      if (kind === 'folder') folders.set(path, uid)
      if (!adopted) {
        tree.add(uid, kind, holder(parentPath(path)), name, disk)
        log?.add(uid)
      }
      this.place(tree, uid, disk, known, adopted && this.holds(tree.nodes.get(uid)!, disk) ? null : [])
    }
    this.takeOut(tree, claimed, index, log)
    tree.repair()
    log?.finish(tree)
  }

  private folderHolders(tree: Tree, matches: { row: FileRow | null; disk: OnDisk }[]): Map<string, LibraryItem> {
    const paths = tree.paths()
    const holders = new Map<string, LibraryItem>()
    for (const { row, disk } of matches) {
      if (!row || row.kind !== 'folder') continue
      const uid = tree.alias(row.uid)
      if (!holders.has(uid) || paths.get(uid) === disk.item.path) holders.set(uid, disk.item)
    }
    return holders
  }

  private isRepeated(tree: Tree, row: FileRow, disk: OnDisk): boolean {
    return row.kind !== 'folder' && this.onDisk.has(tree.alias(row.uid)) && disk.frozen !== true
  }

  private isAsBefore(row: FileRow, disk: OnDisk): boolean {
    return row.path === disk.item.path && row.text === disk.text && row.hash === disk.hash
  }

  private setAside(row: FileRow, disk: OnDisk): void {
    const uid = crypto.randomUUID()
    this.spares.push({ ...row, uid })
    this.matched.set(uid, disk)
    this.current.set(uid, disk.item.path)
  }

  private bringBack(tree: Tree, row: FileRow, disk: OnDisk, parent: string): string {
    const uid = crypto.randomUUID()
    const { path, kind } = disk.item
    this.current.delete(row.uid)
    this.matched.delete(row.uid)
    this.scanned.set(path, uid)
    this.matched.set(uid, disk)
    tree.add(uid, kind, parent, nameOf(path), disk)
    tree.standFor(row.uid, uid)
    this.place(tree, uid, disk, null, [])
    return uid
  }

  private isOutdated(tree: Tree, row: FileRow): boolean {
    return (tree.wasDeleted(row.uid) || tree.alias(row.uid) !== row.uid) && !this.isUnsent(row) && !tree.deletedUnseen(row.uid, row.version)
  }

  private isUnsent(row: FileRow): boolean {
    return row.sentTo !== null && !row.sentTo.includes(this.target)
  }

  private holds(node: Node, disk: OnDisk): boolean {
    return node.kind === 'folder' || (node.kind === 'note' ? node.text!.toJSON() === disk.text : node.hash === disk.hash)
  }

  private place(tree: Tree, uid: string, disk: OnDisk, row: FileRow | null, sentTo: string[] | null): void {
    const node = tree.nodes.get(uid)!
    const conflict = node.kind === 'note' ? !this.mergeNote(tree, node, disk.text!, row) : node.kind === 'file' && !this.mergeFile(tree, node, disk, row)
    let at = uid
    if (conflict) {
      at = crypto.randomUUID()
      tree.add(at, node.kind, node.parent, conflictName(node.name, this.deps.clock(), tree.taken(node.parent)), disk)
    }
    this.sentTo.set(at, conflict ? [] : sentTo)
    this.onDisk.set(at, disk)
    this.current.set(at, disk.item.path)
  }

  private mergeNote(tree: Tree, node: Node, mine: string, row: FileRow | null): boolean {
    const theirs = node.text!.toJSON()
    if (mine === theirs) return true
    const live = this.deps.live()
    if (live?.holds(this.deps.scope, node.uid, mine)) return true
    if (mine === row?.text) return row.base === null || !unseenTexts(node, row.version, this.deps.device).length || this.separateNote(tree, node, row.base, mine)
    const synced = row?.text ?? null
    const base = live ? live.takeBase(this.deps.scope, node.uid, synced) : synced
    const merged = base !== null ? mergeText(base, mine, theirs) : theirs === '' ? mine : mine === '' ? theirs : null
    if (merged === null) return false
    this.writeNote(tree, node, merged)
    return true
  }

  private separateNote(tree: Tree, node: Node, base: string, mine: string): boolean {
    const { text, keepsMine } = separate(base, mine, node.text!.toJSON())
    if (!keepsMine || text !== node.text!.toJSON()) this.writeNote(tree, node, text)
    return keepsMine
  }

  private writeNote(tree: Tree, node: Node, text: string): void {
    setText(node.text!, text)
    this.noteText(tree, node)
  }

  private noteText(tree: Tree, node: Node, seen?: Version): void {
    tree.noteEdit(node.uid, 'text', this.deps.device, seen)
    this.rewritten.add(node.uid)
  }

  private mergeFile(tree: Tree, node: Node, disk: OnDisk, row: FileRow | null): boolean {
    const mine = disk.hash!
    if (mine === node.hash) return true
    if (mine === row?.hash && !unseenTexts(node, row.version, this.deps.device).length) return true
    if (node.hash !== row?.hash) {
      this.noteText(tree, node)
      return false
    }
    const seen = this.takenIn(node, row)
    this.seenVersions.set(node.uid, seen)
    tree.set(node.uid, { hash: mine, size: disk.item.size })
    this.noteText(tree, node, seen)
    return true
  }

  private takenIn(node: Node, row: FileRow | null): Version {
    const version = versionOf(node)
    if (node.kind !== 'file' || !row || node.hash !== row.hash) return version
    for (const key of unseenTexts(node, row.version, this.deps.device)) version[key] = row.version[key] ?? 0
    return version
  }

  private takeOut(tree: Tree, claimed: Set<string>, index: Map<string, FileRow>, log: ItemLog | null): void {
    const lost = [...index.values()].filter((row) => !claimed.has(row.uid) && !row.kept && !this.deps.rules.pinned.has(row.uid) && !this.isHeld(row, index)).sort((a, b) => depthOf(b.path) - depthOf(a.path))
    for (const row of lost) {
      const node = tree.nodes.get(row.uid)
      if (!node || this.hasUnlistedItem(row.path)) continue
      const unchanged = node.kind === 'folder' ? !tree.children(node.uid).length : node.kind === 'note' ? node.text!.toJSON() === row.text : node.hash === row.hash
      if (!unchanged || this.movedElsewhere(tree, node, row)) continue
      log?.remove(node)
      tree.delete(node.uid, this.takenIn(node, row))
      this.lostHere.add(row.uid)
    }
  }

  private movedElsewhere(tree: Tree, node: Node, row: FileRow): boolean {
    if (node.kind === 'folder') return false
    return node.name !== nameOf(row.path) || node.parent !== tree.alias(this.oldPaths.get(parentPath(row.path)) ?? '')
  }

  private pathNow(uid: string): string {
    return this.current.get(uid)!
  }

  private moveTo(uid: string, to: string): void {
    const from = this.pathNow(uid)
    this.host.move(from, to)
    this.changed = true
    for (const [other, path] of this.current) this.current.set(other, movedPath(path, from, to))
    this.rows.setFilePaths(this.current)
  }

  private async trash(path: string): Promise<void> {
    await this.host.trash(path)
    this.changed = true
    for (const [uid, at] of [...this.current]) {
      if (!isWithin(at, path)) continue
      this.current.delete(uid)
      if ((this.matched.get(uid)?.item.kind ?? 'folder') !== 'folder') this.trashedFiles++
    }
  }

  private untouched(row: FileRow): boolean {
    if (row.kind === 'folder') return true
    const disk = this.matched.get(row.uid)
    const now = this.host.item(this.pathNow(row.uid))
    return !!disk && !disk.frozen && now !== null && now.modified === disk.item.modified && now.size === disk.item.size
  }

  private async trashGone(gone: FileRow[]): Promise<void> {
    if (!gone.length) return
    const leaving = new Set(gone.filter((row) => this.untouched(row)).map((row) => this.pathNow(row.uid)))
    const all = this.host.list() ?? []
    const whole = (path: string): boolean => leaving.has(path) && all.every((item) => !isWithin(item.path, path) || leaving.has(item.path))
    for (const row of [...gone].sort((a, b) => depthOf(a.path) - depthOf(b.path))) {
      const path = this.current.get(row.uid)
      if (path === undefined || !whole(path) || (row.kind === 'folder' && this.host.holdsMore(path))) continue
      try {
        await this.trash(path)
      } catch (e) {
        this.failed.push({ path, reason: message(e) })
        this.waiting = true
      }
    }
  }

  private async trashEmptied(gone: FileRow[]): Promise<void> {
    await this.trashGone(gone.filter((row) => row.kind === 'folder' && this.current.has(row.uid)))
    for (const row of gone) if (row.kind === 'folder' && this.current.has(row.uid)) this.kept.add(row.uid)
  }

  private arrange(tree: Tree, paths: Map<string, string>): Set<string> {
    const blocked = this.heldNodes(tree)
    const target = (uid: string): string => paths.get(uid)!
    const block = (uid: string, reason: string | null): void => {
      blocked.add(uid)
      if (reason) this.failed.push({ path: target(uid), reason })
    }
    const wanted = [...tree.nodes.values()].filter((node) => !blocked.has(node.uid) && (node.kind === 'folder' || this.onDisk.has(node.uid))).sort((a, b) => depthOf(target(a.uid)) - depthOf(target(b.uid)))
    const open = new Set(wanted.filter((node) => this.current.get(node.uid) !== target(node.uid)))
    const at = (path: string): string | undefined => [...this.current].find(([, now]) => same(now) === same(path))?.[0]
    const step = (node: Node): boolean => {
      const { uid } = node
      const to = target(uid)
      if (this.current.get(uid) === to) return true
      if (!this.host.nameWorks(node.name)) return block(uid, 'this name does not work on this device'), true
      if (blocked.has(node.parent)) return block(uid, null), true
      if (node.parent && this.current.get(node.parent) !== target(node.parent)) return false
      const other = at(to)
      if (other !== undefined && other !== uid) return false
      try {
        const there = this.host.item(to)
        if (this.current.has(uid)) {
          if (there && other !== uid) return block(uid, NAME_TAKEN), true
          this.moveTo(uid, to)
        } else {
          if (there && there.kind !== 'folder') return block(uid, NAME_TAKEN), true
          const item = there ?? this.host.makeFolder(to)
          this.changed ||= !there
          this.onDisk.set(uid, { item, text: null, hash: null })
          this.current.set(uid, to)
        }
      } catch (e) {
        block(uid, message(e))
      }
      return true
    }
    while (open.size) {
      const before = open.size
      for (const node of [...open]) if (step(node)) open.delete(node)
      if (open.size < before) continue
      if (this.clearTheWay(tree, [...open].map((node) => target(node.uid)), at)) continue
      const wantedPaths = new Map([...open].map((node) => [same(target(node.uid)), node.uid]))
      const stuck = [...open].find((node) => this.current.has(node.uid) && (wantedPaths.get(same(this.pathNow(node.uid))) ?? node.uid) !== node.uid)
      if (!stuck) {
        for (const node of open) block(node.uid, NAME_TAKEN)
        break
      }
      try {
        this.moveTo(stuck.uid, `${MOVING}${stuck.uid}-${stuck.name}`)
      } catch (e) {
        block(stuck.uid, message(e))
        open.delete(stuck)
      }
    }
    return blocked
  }

  private clearTheWay(tree: Tree, wanted: string[], at: (path: string) => string | undefined): boolean {
    const inTheWay = wanted.map(at).find((uid) => uid !== undefined && !tree.nodes.has(uid))
    if (inTheWay === undefined) return false
    const from = this.pathNow(inTheWay)
    try {
      this.moveTo(inTheWay, this.freePath(from))
      return true
    } catch (e) {
      this.failed.push({ path: from, reason: message(e) })
      return false
    }
  }

  private freePath(path: string): string {
    const taken = (name: string): boolean => this.host.item(joined(parentPath(path), name)) !== null
    return joined(parentPath(path), numbered(nameOf(path), taken))
  }

  private expectFiles(tree: Tree, blocked: Set<string>, { isFirst, expect }: TransferPlan): void {
    const incoming: ExpectedTransfer[] = []
    const outgoing: ExpectedTransfer[] = []
    const elsewhere: ExpectedTransfer[] = []
    for (const { uid, kind, parent, hash, size } of tree.nodes.values()) {
      if (kind !== 'file' || blocked.has(uid) || blocked.has(parent)) continue
      const disk = this.onDisk.get(uid)
      if (disk?.frozen) continue
      if (disk?.hash !== hash) {
        incoming.push({ id: hash, size })
        continue
      }
      const sentTo = this.sentTo.get(uid)
      if (isFirst || (sentTo && !sentTo.includes(this.target))) outgoing.push({ id: hash, size: disk.item.size })
      if (sentTo && !sentTo.some((target) => target !== this.target)) elsewhere.push({ id: hash, size: disk.item.size })
    }
    expect('files-in', this.deps.scope, incoming)
    expect('files-out', this.deps.scope, outgoing)
    expect('files-out', this.deps.scope, elsewhere, ELSEWHERE)
  }

  private missingFiles(tree: Tree, paths: Map<string, string>, blocked: Set<string>): string[] {
    return [...tree.nodes.values()].flatMap((node) => {
      if (node.kind !== 'file' || node.text || blocked.has(node.uid) || blocked.has(node.parent)) return []
      const disk = this.onDisk.get(node.uid)
      if (disk ? disk.frozen || disk.hash === node.hash : this.host.item(paths.get(node.uid)!)) return []
      return this.host.nameWorks(node.name) ? [node.hash] : []
    })
  }

  private async fill(tree: Tree, paths: Map<string, string>, blocked: Set<string>, index: Map<string, FileRow>): Promise<void> {
    if (!this.withFiles) return
    if (this.plan) this.expectFiles(tree, blocked, this.plan)
    const ahead = new Ahead(this.missingFiles(tree, paths, blocked), this.atOnce, this.fetch)
    for (const node of tree.nodes.values()) {
      if (node.kind === 'folder' || blocked.has(node.uid) || blocked.has(node.parent)) continue
      const disk = this.onDisk.get(node.uid)
      const text = node.text?.toJSON() ?? null
      if (disk && (disk.frozen || (node.kind === 'note' ? disk.text === text : disk.hash === node.hash))) continue
      const path = paths.get(node.uid)!
      if (!this.host.nameWorks(node.name)) {
        this.failed.push({ path, reason: 'this name does not work on this device' })
        continue
      }
      try {
        if (!disk && this.host.item(path)) {
          this.failed.push({ path, reason: NAME_TAKEN })
          ahead.skip(node.hash)
          continue
        }
        const data = text !== null ? new TextEncoder().encode(text) : await ahead.take(node.hash)
        if (!data) this.failed.push({ path, reason: NOT_THERE_YET })
        if (!data || !this.folderIsInPlace(node.parent)) {
          this.waiting = true
          continue
        }
        const before = disk ? this.host.item(path) : null
        if (disk && (!before || before.modified !== disk.item.modified || before.size !== disk.item.size)) {
          this.waiting = true
          continue
        }
        const replacesFile = disk !== undefined && node.kind === 'file'
        if (replacesFile) await this.host.trash(path)
        const item = this.host.write(path, data, replacesFile ? null : before)
        if (!item) {
          this.waiting = true
          continue
        }
        this.changed = true
        this.onDisk.set(node.uid, { item, text, hash: node.kind === 'file' ? node.hash : null })
        this.current.set(node.uid, path)
        this.rows.addFiles([this.rowOf(node, this.onDisk.get(node.uid)!, path, index.get(node.uid) ?? null)])
      } catch (e) {
        this.failed.push({ path, reason: message(e) })
        this.waiting = true
      }
    }
  }

  private remember(tree: Tree, index: Map<string, FileRow>): void {
    const rows: FileRow[] = []
    for (const [uid, path] of this.current) {
      const node = tree.nodes.get(uid)
      const disk = this.onDisk.get(uid)
      if (node && disk) rows.push(this.rowOf(node, disk, path, index.get(uid) ?? null))
      else if (!node && index.has(uid)) rows.push({ ...index.get(uid)!, path, kept: this.kept.has(uid) })
    }
    for (const row of index.values()) if (this.isHeld(row, index)) rows.push(row)
    this.rows.setFiles(rows)
    this.rows.setFilesRoot(this.host.rootId())
  }

  private rowOf(node: Node, disk: OnDisk, path: string, before: FileRow | null): FileRow {
    const { uid } = node
    const { kind, fileId } = disk.item
    const { modified, size } = disk.frozen ? { modified: 0, size: 0 } : disk.item
    const version = this.holds(node, disk) ? this.versionHere(node, before) : { ...before?.version, ...this.ownEdits(node) }
    return { uid, path, kind, fileId, modified, size, text: disk.text, hash: disk.hash, kept: false, sentTo: this.sentTo.get(uid) ?? null, version, base: this.baseOf(uid, before) }
  }

  private versionHere(node: Node, before: FileRow | null): Version {
    const seen = this.seenVersions.get(node.uid)
    return seen ? { ...seen, ...this.ownEdits(node) } : this.takenIn(node, before)
  }

  private ownEdits(node: Node): Version {
    return Object.fromEntries(Object.entries(versionOf(node)).filter(([key]) => key.endsWith(`/${this.deps.device}`)))
  }

  private baseOf(uid: string, before: FileRow | null): string | null {
    if (!before) return null
    return this.rewritten.has(uid) && before.sentTo === null ? before.text : before.base
  }

  places(): FilePlaces {
    const tree = this.tree()
    const paths = tree.paths()
    const byPath = new Map([...paths].map(([uid, path]) => [path, uid]))
    const known = (path: string): string | null => {
      for (const map of [this.scanned, this.oldPaths, byPath]) {
        const uid = map.get(path)
        if (uid !== undefined && !this.lostHere.has(uid)) return tree.alias(uid)
      }
      return null
    }
    const [ref, settledRef] = [refBy(known), refBy((path) => byPath.get(path) ?? null)]
    return { ref: (path, settled) => (settled ? settledRef : ref)(path), path: (value) => pathBy(value, (uid) => paths.get(tree.alias(uid))) }
  }
}
