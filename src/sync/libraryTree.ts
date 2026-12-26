import * as Y from 'yjs'
import { fittingName, isTooLong, diffLines, splitLines } from '../shared/mergeText'

export type ItemKind = 'folder' | 'note' | 'file'

export const FILES = 'files'
export const VALUES = 'values'
export const ALIASES = 'aliases'
export const DELETED = 'deleted'

export interface Node {
  uid: string
  kind: ItemKind
  name: string
  parent: string
  hash: string
  size: number | null
  text: Y.Text | null
  edits: Map<string, Edit>
}

interface Content {
  text?: string | null
  hash?: string | null
  size?: number | null
  item?: { size: number }
}

interface Edit {
  n: number
  seen: Version
}

export type Version = Record<string, number>

type Entry = Y.Map<unknown>

const EDIT = 'v/'
const TEXT = 'text/'
export type Change = 'place' | 'text'
const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0
const objectOf = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? { ...value } : {})
export const readVersion = (value: unknown): Version => Object.fromEntries(Object.entries(objectOf(value)).filter((entry): entry is [string, number] => isCount(entry[1])))
export const versionOf = (node: Node): Version => Object.fromEntries([...node.edits].map(([device, { n }]) => [device, n]))
export const isNewer = (version: Version, than: Version): boolean => Object.entries(version).some(([device, n]) => n > (than[device] ?? 0))

export function unseenTexts(node: Node, known: Version, device: string): string[] {
  const own = TEXT + device
  const mine = node.edits.get(own)?.n
  if (mine === undefined) return []
  return [...node.edits].flatMap(([key, { n, seen }]) => (key.startsWith(TEXT) && key !== own && n > (known[key] ?? 0) && (seen[own] ?? 0) < mine ? [key] : []))
}

function editsOf(entry: Entry): Map<string, Edit> {
  const edits = new Map<string, Edit>()
  entry.forEach((value, key) => {
    const { n, seen } = key.startsWith(EDIT) ? objectOf(value) : {}
    if (isCount(n)) edits.set(key.slice(EDIT.length), { n, seen: readVersion(seen) })
  })
  return edits
}

export const readSize = (size: unknown): number | null => (typeof size === 'number' && Number.isSafeInteger(size) && size >= 0 ? size : null)
const isHash = (hash: unknown): hash is string => typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash)
export const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
export const joined = (folder: string, name: string): string => (folder ? `${folder}/${name}` : name)
export const same = (path: string): string => path.normalize('NFC').toLowerCase()
export const childKey = (parent: string, name: string): string => `${parent}/${same(name)}`
const MAX_DEPTH = 64
const MAX_PATH = 2000
const isPlainName = (name: unknown): name is string => typeof name === 'string' && name !== '' && !name.startsWith('.') && !/[/\\\0]/.test(name)
export const isName = (name: unknown): name is string => isPlainName(name) && !isTooLong(name)
export const isPath = (path: string): boolean => path.length <= MAX_PATH && path.split('/').length <= MAX_DEPTH && path.split('/').every(isName)
export const isUid = (uid: string): boolean => /^[A-Za-z0-9_-]{1,128}$/.test(uid)
const isKind = (kind: unknown): kind is ItemKind => kind === 'folder' || kind === 'note' || kind === 'file'
export const numbered = (name: string, taken: (name: string) => boolean): string => numberedFrom(name, 2, taken).name

function numberedFrom(name: string, from: number, taken: (name: string) => boolean): { name: string; n: number } {
  const dot = name.lastIndexOf('.')
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
  for (let n = from; ; n++) {
    const next = fittingName(stem, ` ${n}${ext}`)
    if (!taken(next)) return { name: next, n }
  }
}

export function setText(text: Y.Text, next: string): void {
  const lines = splitLines(text.toJSON())
  const starts = [0]
  for (const line of lines) starts.push(starts.at(-1)! + line.length)
  for (const { from, to, lines: added } of diffLines(lines, splitLines(next)).reverse()) {
    const [before, after] = [lines.slice(from, to).join(''), added.join('')]
    if (before !== '' && after.endsWith(`\n${before}`)) text.insert(starts[from], after.slice(0, -before.length))
    else if (after !== '' && before.endsWith(`\n${after}`)) text.delete(starts[from], before.length - after.length)
    else {
      if (to > from) text.delete(starts[from], starts[to] - starts[from])
      if (after !== '') text.insert(starts[from], after)
    }
  }
}

export interface TreeRules {
  pinned: ReadonlySet<string>
  reserved: string | null
}

const NO_RULES: TreeRules = { pinned: new Set(), reserved: null }

class FolderNames {
  private readonly names: Set<string>
  private readonly next = new Map<string, number>()

  constructor(
    private readonly isReserved: (name: string) => boolean,
    names: readonly string[]
  ) {
    this.names = new Set(names.map(same))
  }

  add(name: string): void {
    this.names.add(same(name))
  }

  free(name: string): string {
    const from = this.next.get(same(name)) ?? 2
    const { name: free, n } = numberedFrom(name, from, (candidate) => this.names.has(same(candidate)) || this.isReserved(candidate))
    this.next.set(same(name), n + 1)
    return free
  }
}

export class Tree {
  readonly nodes = new Map<string, Node>()
  readonly unfit = new Set<string>()
  private readonly entries: Y.Map<Entry>
  private readonly aliases: Y.Map<string>
  private readonly deleted: Y.Map<unknown>

  constructor(
    private readonly doc: Y.Doc,
    private readonly rules: TreeRules = NO_RULES
  ) {
    this.entries = doc.getMap<Entry>(FILES)
    this.aliases = doc.getMap<string>(ALIASES)
    this.deleted = doc.getMap(DELETED)
    this.read()
  }

  private read(): void {
    this.nodes.clear()
    this.entries.forEach((entry, uid) => {
      if (!(entry instanceof Y.Map) || !isUid(uid)) return
      const [kind, name, parent, hash, text] = ['kind', 'name', 'parent', 'hash', 'text'].map((field) => entry.get(field))
      if (!isKind(kind) || !isPlainName(name) || (kind === 'note' && !(text instanceof Y.Text)) || (kind === 'file' && !isHash(hash))) return
      this.nodes.set(uid, { uid, kind, name, parent: typeof parent === 'string' ? parent : '', hash: isHash(hash) ? hash : '', size: readSize(entry.get('size')), text: text instanceof Y.Text ? text : null, edits: editsOf(entry) })
    })
    for (const node of this.nodes.values()) if (!this.fits(node)) this.unfit.add(node.uid)
    for (const uid of this.unfit) this.nodes.delete(uid)
  }

  private fits(node: Node): boolean {
    const seen = new Set<string>()
    let length = 0
    for (let at: Node | undefined = node; at && !seen.has(at.uid); at = this.nodes.get(at.parent)) {
      seen.add(at.uid)
      length += at.name.length + 1
      if (isTooLong(at.name) || seen.size > MAX_DEPTH || length > MAX_PATH) return false
    }
    return true
  }

  alias(uid: string): string {
    const seen = new Set<string>()
    let at = uid
    for (;;) {
      const next: unknown = this.nodes.has(at) || seen.has(at) ? undefined : this.aliases.get(at)
      if (typeof next !== 'string') return at
      seen.add(at)
      at = next
    }
  }

  set(uid: string, fields: Partial<Pick<Node, 'name' | 'parent' | 'hash' | 'size'>>): void {
    const entry = this.entries.get(uid)!
    for (const [key, value] of Object.entries(fields)) if (entry.get(key) !== value) entry.set(key, value)
    Object.assign(this.nodes.get(uid)!, fields)
  }

  add(uid: string, kind: ItemKind, parent: string, name: string, content: Content = {}): void {
    const entry = new Y.Map<unknown>()
    entry.set('kind', kind)
    entry.set('name', name)
    entry.set('parent', parent)
    const text = kind === 'note' ? new Y.Text(content.text ?? '') : null
    if (text) entry.set('text', text)
    const size = kind === 'file' ? readSize(content.size ?? content.item?.size) : null
    if (kind === 'file') entry.set('hash', content.hash)
    if (size !== null) entry.set('size', size)
    this.entries.set(uid, entry)
    this.nodes.set(uid, { uid, kind, name, parent, hash: content.hash ?? '', size, text, edits: new Map() })
  }

  standFor(gone: string, uid: string): void {
    this.aliases.set(gone, uid)
  }

  noteEdit(uid: string, change: Change, device: string, seen: Version = versionOf(this.nodes.get(uid)!)): void {
    const node = this.nodes.get(uid)!
    const key = `${change}/${device}`
    const edit = { n: (node.edits.get(key)?.n ?? 0) + 1, seen }
    node.edits.set(key, edit)
    this.entries.get(uid)!.set(EDIT + key, edit)
  }

  delete(uid: string, seen: Version): void {
    this.deleted.set(uid, seen)
    this.remove(uid)
  }

  wasDeleted(uid: string): boolean {
    return this.deleted.has(uid)
  }

  deletedUnseen(uid: string, version: Version): boolean {
    return this.deleted.has(uid) && isNewer(version, readVersion(this.deleted.get(uid)))
  }

  remove(uid: string): void {
    this.entries.delete(uid)
    this.nodes.delete(uid)
  }

  children(uid: string): Node[] {
    return [...this.nodes.values()].filter((node) => node.parent === uid)
  }

  taken(parent: string): (name: string) => boolean {
    const names = new Set(this.children(parent).map((node) => same(node.name)))
    return (name) => names.has(same(name)) || this.isReserved(parent, name)
  }

  below(uid: string): Node[] {
    return this.children(uid).flatMap((node) => [node, ...this.below(node.uid)])
  }

  private isReserved(parent: string, name: string): boolean {
    return this.rules.reserved !== null && parent === '' && same(name) === same(this.rules.reserved)
  }

  private isInsidePinned(node: Node): boolean {
    for (let at = this.nodes.get(node.parent); at; at = this.nodes.get(at.parent)) if (this.rules.pinned.has(at.uid)) return true
    return false
  }

  copy(node: Node, parent: string, content: Pick<Content, 'hash'> = {}): void {
    this.add(node.uid, node.kind, parent, node.name, { text: node.text?.toJSON(), hash: node.hash, size: node.size, ...content })
    for (const [key, edit] of node.edits) {
      this.nodes.get(node.uid)!.edits.set(key, edit)
      this.entries.get(node.uid)!.set(EDIT + key, edit)
    }
  }

  adopt(from: Tree, node: Node, parent: string): void {
    this.copy(node, parent)
    from.remove(node.uid)
  }

  repair(): void {
    for (const node of this.sorted()) {
      const parent = this.alias(node.parent)
      const holder = this.nodes.get(parent)
      const next = holder?.kind === 'folder' ? parent : ''
      if (next !== node.parent) this.set(node.uid, { parent: next })
    }
    for (const node of this.sorted()) this.untangle(node)
    for (const node of this.sorted()) if (this.rules.pinned.has(node.uid) && this.isInsidePinned(node)) this.set(node.uid, { parent: '' })
    while (this.settleNames());
  }

  private sorted(): Node[] {
    return [...this.nodes.values()].sort((a, b) => (a.uid < b.uid ? -1 : 1))
  }

  private untangle(node: Node): void {
    const seen = new Set([node.uid])
    for (let at = node.parent; at; at = this.nodes.get(at)!.parent) {
      if (at === node.uid) return this.set(node.uid, { parent: '' })
      if (seen.has(at)) return
      seen.add(at)
    }
  }

  private namesIn(folder: string, names: readonly string[]): FolderNames {
    return new FolderNames((name) => this.isReserved(folder, name), names)
  }

  private namesByFolder(): Map<string, FolderNames> {
    const folders = new Map<string, FolderNames>()
    for (const { parent, name } of this.nodes.values()) {
      const names = folders.get(parent)
      if (names) names.add(name)
      else folders.set(parent, this.namesIn(parent, [name]))
    }
    return folders
  }

  private settleNames(): boolean {
    const first = new Map<string, Node>()
    const names = this.namesByFolder()
    let settled = false
    const renumber = (node: Node): void => {
      const taken = names.get(node.parent)!
      const name = taken.free(node.name)
      taken.add(name)
      this.set(node.uid, { name })
    }
    for (const node of this.sorted()) {
      const key = childKey(node.parent, node.name)
      if (this.isReserved(node.parent, node.name)) {
        renumber(node)
        settled = true
        continue
      }
      const other = first.get(key)
      if (!other) {
        first.set(key, node)
        continue
      }
      if (this.sameContent(other, node)) {
        const inside = node.kind === 'folder' ? this.children(node.uid).map((child) => child.name) : []
        const there = names.get(other.uid) ?? this.namesIn(other.uid, [])
        for (const name of inside) there.add(name)
        names.set(other.uid, there)
        this.join(node, other)
      } else renumber(node)
      settled = true
    }
    return settled
  }

  private sameContent(a: Node, b: Node): boolean {
    if (a.kind !== b.kind || this.rules.pinned.has(a.uid) || this.rules.pinned.has(b.uid)) return false
    if (a.kind === 'folder') return true
    return a.kind === 'note' ? a.text!.toJSON() === b.text!.toJSON() : a.hash === b.hash
  }

  private join(from: Node, into: Node): void {
    for (const child of this.children(from.uid)) this.set(child.uid, { parent: into.uid })
    this.remove(from.uid)
    this.aliases.set(from.uid, into.uid)
    const values = this.doc.getMap<string>(VALUES)
    for (const [key, json] of [...values.entries()]) {
      if (typeof json !== 'string') continue
      const nextKey = key.replaceAll(from.uid, into.uid)
      const next = json.replaceAll(from.uid, into.uid)
      if (nextKey !== key) {
        values.delete(key)
        if (!values.has(nextKey)) values.set(nextKey, next)
      } else if (next !== json) values.set(key, next)
    }
  }

  paths(): Map<string, string> {
    const paths = new Map<string, string>()
    const onTheWay = new Set<string>()
    const of = (node: Node): string => {
      const known = paths.get(node.uid)
      if (known !== undefined) return known
      const parent = this.nodes.get(node.parent)
      onTheWay.add(node.uid)
      const path = joined(parent && !onTheWay.has(parent.uid) ? of(parent) : '', node.name)
      onTheWay.delete(node.uid)
      paths.set(node.uid, path)
      return path
    }
    for (const node of this.nodes.values()) of(node)
    return paths
  }
}
