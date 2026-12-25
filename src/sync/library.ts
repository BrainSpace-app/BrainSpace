import type * as Y from 'yjs'
import { conflictName, mergeText } from '../shared/mergeText'
import { separate } from '../shared/separateText'
import { isWithin, movedPath, parentPath } from '../shared/notes'
import { CALENDAR_SETTING, readCalendarEvents } from '../shared/calendar'
import type { PdfAnnotation } from '../shared/pdfs'
import { readSpaces } from '../shared/spaces'
import { decodeValues, encodeValues, imagesIn, isRepeatedBlock, MARK, renameSpaceImages, type LocalValues, type Places, type Values } from './libraryValues'
import { ALIASES, childKey, FILES, isName, joined, nameOf, numbered, same, setText, Tree, VALUES, unseenTexts, versionOf, type ItemKind, type Node, type Version } from './libraryTree'
import type { FileRow, SyncRows } from './rows'
import { Ahead, eachOf } from './parallel'
import { sha256 } from './transport'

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

export const NOTE_LIMIT = 2 * 1024 * 1024
export const FILE_LIMIT = 50 * 1024 * 1024
const EMPTIED_FROM = 5
const MAX_FAILURES = 3

interface OnDisk {
  item: LibraryItem
  text: string | null
  hash: string | null
  frozen?: boolean
}

type Transact = (fn: () => void) => void
type Fetch = (hash: string) => Promise<Uint8Array | null>

class TooManyFailures extends Error {}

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

export interface LibraryDeps {
  rows: SyncRows
  host: LibraryHost
  doc: () => Y.Doc
  transact: Transact
  clock: () => number
  device: string
}

export class Library {
  private stale = true
  private unfinished = false
  private seen = ''
  private missing = false
  private left: LibraryProblem[] = []
  private failed: LibraryProblem[] = []
  private unsent: LibraryProblem[] = []

  constructor(private readonly deps: LibraryDeps) {}

  watch(doc: Y.Doc, remote: string): void {
    for (const name of [FILES, VALUES, ALIASES]) {
      doc.getMap(name).observeDeep((_events, tx) => {
        if (tx.origin === remote) this.stale = true
      })
    }
  }

  changedHere(): boolean {
    return this.deps.host.signature() !== this.seen
  }

  needsExchange(): boolean {
    return this.stale || this.unfinished || this.changedHere()
  }

  status(): { missing: boolean; left: LibraryProblem[] } {
    return { missing: this.missing, left: [...this.left, ...this.failed, ...this.unsent] }
  }

  images(doc: Y.Doc): Set<string> {
    return imagesIn(new Map(doc.getMap<string>(VALUES).entries()))
  }

  renameImages(renamed: ReadonlyMap<string, string>): void {
    const { host } = this.deps
    host.setSetting('spaces', renameSpaceImages(host.settings().spaces, renamed))
  }

  async send(target: { has(hashes: string[]): Promise<boolean[]>; put(hash: string, data: Uint8Array): Promise<void> }, known: (hash: string) => boolean, note: (hash: string) => void, atOnce = 1): Promise<void> {
    this.unsent = []
    const waiting = this.deps.rows.files().filter((row) => row.kind === 'file' && row.hash && !known(row.hash))
    if (!waiting.length) return
    const there = await target.has(waiting.map((row) => row.hash!))
    const sendFile = async (row: FileRow, i: number): Promise<void> => {
      if (!there[i]) {
        try {
          const data = this.deps.host.read(row.path)
          if ((await sha256(data)) !== row.hash) return
          await target.put(row.hash, data)
        } catch (e) {
          this.unsent.push({ path: row.path, reason: message(e) })
          this.unfinished = true
          if (this.unsent.length >= MAX_FAILURES) throw new TooManyFailures()
          return
        }
      }
      note(row.hash!)
    }
    try {
      await eachOf(waiting, atOnce, sendFile, ({ size }) => size)
    } catch (e) {
      if (!(e instanceof TooManyFailures)) throw e
    }
  }

  async exchange(fetch: Fetch, target: string, atOnce = 1): Promise<boolean> {
    const signature = this.deps.host.signature()
    this.stale = false
    this.unfinished = false
    this.failed = []
    try {
      const run = new Exchange(this.deps, fetch, target, atOnce)
      const changed = await run.run()
      this.missing = run.missing
      this.left = run.left
      this.failed = run.failed
      this.unfinished = run.waiting
      this.seen = changed ? '' : signature
      return changed
    } catch (e) {
      this.stale = true
      throw e
    }
  }
}

class Exchange {
  missing = false
  waiting = false
  readonly left: LibraryProblem[] = []
  readonly failed: LibraryProblem[] = []
  private changed = false
  private readonly rows: SyncRows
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
  private readonly withFiles: boolean

  constructor(
    private readonly deps: LibraryDeps,
    private readonly fetch: Fetch,
    private readonly target: string,
    private readonly atOnce: number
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
    const items = (listed ?? []).filter((item) => (this.withFiles || item.kind === 'folder') && this.nameFits(item))
    const matches = await this.match(items, index)
    this.rows.transaction(() => {
      this.deps.transact(() => this.takeIn(matches, index))
      this.remember(this.tree(), index)
      this.rows.addFiles(this.spares)
    })
    const tree = this.tree()
    const gone = [...index.values(), ...this.spares].filter((row) => !tree.nodes.has(row.uid) && this.current.has(row.uid))
    await this.trashGone(gone)
    const paths = tree.paths()
    const blocked = this.arrange(tree, paths)
    await this.trashEmptied(gone)
    await this.fill(tree, paths, blocked, index)
    this.remember(tree, index)
    if (listed && this.changedMeanwhile(listed)) this.waiting = true
    else this.exchangeValues()
    return this.changed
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
    return new Tree(this.deps.doc())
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
    const emptied = rows.length >= EMPTIED_FROM && !listed?.length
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
    if (item.path.split('/').every(isName)) return true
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

  private takeIn(matches: { row: FileRow | null; disk: OnDisk }[], index: Map<string, FileRow>): void {
    const tree = this.tree()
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
        const moved = nameOf(row.path) !== name || (parentPath(path) !== parentPath(row.path) && folders.get(parentPath(path)) !== wasIn)
        const edited = kind === 'note' ? disk.text !== row.text : disk.hash !== row.hash
        if (!node) {
          this.current.set(uid, path)
          if (row.kept) this.kept.add(uid)
          if (row.kept || (!moved && !edited && !this.isUnsent(row) && !tree.deletedUnseen(row.uid, row.version))) continue
          if (kind !== 'folder') {
            this.bringBack(tree, row, disk, holder(parentPath(path)))
            continue
          }
          tree.add(uid, kind, holder(parentPath(path)), name, disk)
        } else if (moved) {
          tree.set(uid, { parent: holder(parentPath(path)), name })
          tree.noteEdit(uid, 'place', this.deps.device)
        }
        this.place(tree, uid, disk, uid === row.uid || (!edited && this.isOutdated(tree, row)) ? row : null, !node || moved || edited ? [] : row.sentTo)
        continue
      }
      const parent = folders.get(parentPath(path))!
      const there = byPlace.get(childKey(parent, name))
      const adopted = there !== undefined && !claimed.has(there) && !this.onDisk.has(there) && tree.nodes.get(there)?.kind === kind ? there : null
      const uid = adopted ?? crypto.randomUUID()
      const known = adopted ? (index.get(adopted) ?? null) : null
      if (adopted) claimed.add(adopted)
      this.scanned.set(path, uid)
      if (kind === 'folder') folders.set(path, uid)
      if (!adopted) tree.add(uid, kind, holder(parentPath(path)), name, disk)
      this.place(tree, uid, disk, known, adopted && this.holds(tree.nodes.get(uid)!, disk) ? null : [])
    }
    this.takeOut(tree, claimed, index)
    tree.repair()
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

  private bringBack(tree: Tree, row: FileRow, disk: OnDisk, parent: string): void {
    const uid = crypto.randomUUID()
    const { path, kind } = disk.item
    this.current.delete(row.uid)
    this.matched.delete(row.uid)
    this.scanned.set(path, uid)
    this.matched.set(uid, disk)
    tree.add(uid, kind, parent, nameOf(path), disk)
    tree.standFor(row.uid, uid)
    this.place(tree, uid, disk, null, [])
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
    const conflict = node.kind === 'note' ? !this.mergeNote(tree, node, disk.text!, row) : node.kind === 'file' && !this.mergeFile(tree, node, disk.hash!, row)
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
    if (mine === row?.text) return row.base === null || !unseenTexts(node, row.version, this.deps.device).length || this.separateNote(tree, node, row.base, mine)
    const base = row?.text ?? null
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

  private mergeFile(tree: Tree, node: Node, mine: string, row: FileRow | null): boolean {
    if (mine === node.hash) return true
    if (mine === row?.hash && !unseenTexts(node, row.version, this.deps.device).length) return true
    if (node.hash !== row?.hash) {
      this.noteText(tree, node)
      return false
    }
    const seen = this.takenIn(node, row)
    this.seenVersions.set(node.uid, seen)
    tree.set(node.uid, { hash: mine })
    this.noteText(tree, node, seen)
    return true
  }

  private takenIn(node: Node, row: FileRow | null): Version {
    const version = versionOf(node)
    if (node.kind !== 'file' || !row || node.hash !== row.hash) return version
    for (const key of unseenTexts(node, row.version, this.deps.device)) version[key] = row.version[key] ?? 0
    return version
  }

  private takeOut(tree: Tree, claimed: Set<string>, index: Map<string, FileRow>): void {
    const lost = [...index.values()].filter((row) => !claimed.has(row.uid) && !row.kept).sort((a, b) => depthOf(b.path) - depthOf(a.path))
    for (const row of lost) {
      const node = tree.nodes.get(row.uid)
      if (!node || this.hasUnlistedItem(row.path)) continue
      const unchanged = node.kind === 'folder' ? !tree.children(node.uid).length : node.kind === 'note' ? node.text!.toJSON() === row.text : node.hash === row.hash
      if (!unchanged || this.movedElsewhere(tree, node, row)) continue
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
    for (const [uid, at] of [...this.current]) if (isWithin(at, path)) this.current.delete(uid)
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
    const blocked = new Set<string>()
    const target = (uid: string): string => paths.get(uid)!
    const block = (uid: string, reason: string | null): void => {
      blocked.add(uid)
      if (reason) this.failed.push({ path: target(uid), reason })
    }
    const wanted = [...tree.nodes.values()].filter((node) => node.kind === 'folder' || this.onDisk.has(node.uid)).sort((a, b) => depthOf(target(a.uid)) - depthOf(target(b.uid)))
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
      const there = this.host.item(to)
      try {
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
        this.moveTo(stuck.uid, `moving-${stuck.uid}-${stuck.name}`)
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
      if (!disk && this.host.item(path)) {
        this.failed.push({ path, reason: NAME_TAKEN })
        ahead.skip(node.hash)
        continue
      }
      try {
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

  private places(tree: Tree, paths: Map<string, string>): Places {
    const byPath = new Map([...paths].map(([uid, path]) => [path, uid]))
    const known = (path: string): string | null => {
      for (const map of [this.scanned, this.oldPaths, byPath]) {
        const uid = map.get(path)
        if (uid !== undefined && !this.lostHere.has(uid)) return tree.alias(uid)
      }
      return null
    }
    const ref = (path: string): string => (path === '' ? '' : (known(path) ?? `${ref(parentPath(path))}/${nameOf(path)}`))
    return {
      deckUid: (id) => this.rows.deckById(id)?.uid ?? null,
      deckId: (uid) => this.rows.deck(uid)?.id ?? null,
      ref,
      path: (value) => {
        const cut = value.indexOf('/')
        const head = cut < 0 ? value : value.slice(0, cut)
        const rest = cut < 0 ? '' : value.slice(cut + 1)
        const folder = head === '' ? '' : paths.get(tree.alias(head))
        return folder === undefined ? null : rest ? joined(folder, rest) : folder
      }
    }
  }

  private local(): LocalValues {
    const settings = this.host.settings()
    const spaces = settings.spaces === undefined ? undefined : readSpaces(settings.spaces)
    const calendar = settings[CALENDAR_SETTING] === undefined ? undefined : readCalendarEvents(settings[CALENDAR_SETTING])
    return { settings: { ...settings, spaces, [CALENDAR_SETTING]: calendar }, annotations: this.withFiles ? this.host.annotations() : new Map<string, PdfAnnotation[]>() }
  }

  private exchangeValues(): void {
    this.rows.transaction(() => {
      const tree = this.tree()
      const paths = tree.paths()
      const places = this.places(tree, paths)
      const before = this.local()
      const here = encodeValues(before, places)
      this.deps.transact(() => this.sendValues(here))
      const shared = this.deps.doc().getMap<string>(VALUES)
      const values: Values = new Map([...shared.entries()].filter(([key]) => this.withFiles || !key.startsWith(MARK)))
      const after = decodeValues(values, places, before)
      this.applySettings(before, after)
      if (this.withFiles) this.applyAnnotations(before, after, places)
      const settled: Places = { ...places, ref: this.settledRef(tree, paths) }
      this.rows.setValues(encodeValues(this.local(), settled), values)
    })
  }

  private settledRef(tree: Tree, paths: Map<string, string>): (path: string) => string {
    const byPath = new Map([...paths].map(([uid, path]) => [path, uid]))
    const ref = (path: string): string => (path === '' ? '' : (byPath.get(path) ?? `${ref(parentPath(path))}/${nameOf(path)}`))
    return ref
  }

  private sendValues(here: Values): void {
    const shared = this.deps.doc().getMap<string>(VALUES)
    const there = new Map(shared.entries())
    const base = this.rows.values()
    for (const key of new Set([...here.keys(), ...base.keys()])) {
      if (!this.withFiles && key.startsWith(MARK)) continue
      const mine = here.get(key)
      const known = base.get(key)
      const theirs = there.get(key)
      if (mine === (known?.local ?? undefined)) continue
      if (mine === undefined) {
        if (theirs === known?.remote) shared.delete(key)
      } else if (known ? theirs !== mine : theirs === undefined && !isRepeatedBlock(key, mine, there)) shared.set(key, mine)
    }
  }

  private applySettings(before: LocalValues, after: LocalValues): void {
    for (const [key, value] of Object.entries(after.settings)) {
      const now = before.settings[key]
      const empty = Array.isArray(value) ? !value.length : !Object.keys(value as object).length
      if ((now === undefined && empty) || JSON.stringify(now) === JSON.stringify(value)) continue
      this.host.setSetting(key, value)
      this.changed = true
    }
  }

  private applyAnnotations(before: LocalValues, after: LocalValues, places: Places): void {
    for (const path of new Set([...before.annotations.keys(), ...after.annotations.keys()])) {
      const next = after.annotations.get(path) ?? []
      if (JSON.stringify(before.annotations.get(path) ?? []) === JSON.stringify(next)) continue
      if (!after.annotations.has(path) && places.ref(path).includes('/')) continue
      this.host.setAnnotations(path, next)
      this.changed = true
    }
  }
}
