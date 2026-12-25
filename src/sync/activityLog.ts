import * as Y from 'yjs'
import type { ActivityAction, ActivityKind } from '../shared/spaceActivity'
import { isPdfPath, relinkPdfCardRefs } from '../shared/pdfs'
import { automaticId } from '../shared/spaceSeen'
import { nameOf, type Node, type Tree } from './libraryTree'
import { BLOCK, MARK, parse, PLACE, SPACE, type Values } from './libraryValues'

export type ItemAction = Exclude<ActivityAction, 'joined' | 'left'>
export type ItemKind = Exclude<ActivityKind, 'member'>

export interface Change {
  action: ItemAction
  kind: ItemKind
  uid: string
  name: string
  from?: string
  cards?: number[]
}

export interface SentValue {
  key: string
  before: string | undefined
  after: string | undefined
}

type Fields = Record<string, unknown>

interface Added {
  uid: string
  parent: string | null
}

const MANY = 5
const AUTOMATIC = automaticId('')
const DECK_LOOK = ['description', 'icon', 'cover', 'dashboard'] as const
const CARD_TEXTS = ['front', 'back', 'tags', 'variants'] as const

const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')
const withoutPdfPlaces = (value: unknown): string => (typeof value === 'string' && value.includes('data-pdf-ref') ? relinkPdfCardRefs(value, () => 'x') : textOf(value))

function topOf(added: ReadonlyMap<string, Added>, uid: string): string {
  const seen = new Set([uid])
  let at = uid
  for (let up = added.get(at)?.parent; up && added.has(up) && !seen.has(up); up = added.get(up)?.parent) {
    seen.add(up)
    at = up
  }
  return at
}

function coveredBy(added: ReadonlyMap<string, Added>): Map<string, string> {
  const inside = new Map<string, string[]>()
  for (const uid of added.keys()) {
    const top = topOf(added, uid)
    if (top !== uid) inside.set(top, [...(inside.get(top) ?? []), uid])
  }
  return new Map([...inside].flatMap(([top, uids]) => (uids.length < MANY ? [] : uids.map((uid): [string, string] => [uid, top]))))
}

interface DeckLogDeps {
  mayWrite(doc: string): boolean
  doc(id: string): Y.Doc | undefined
  user: string | null
  record(doc: string, changes: Change[]): void
}

interface DeckChanges {
  added: Map<string, Added>
  removed: Map<string, { parent: string | null; name: string }>
  changed: Change[]
  cards: Map<string, { action: ItemAction; deck: string; from?: string; last: number[] }>
}

export class DeckLog {
  private readonly docs = new Map<string, DeckChanges | null>()

  constructor(private readonly deps: DeckLogDeps) {}

  private of(doc: string): DeckChanges | null {
    let changes = this.docs.get(doc)
    if (changes === undefined) this.docs.set(doc, (changes = this.deps.mayWrite(doc) ? { added: new Map(), removed: new Map(), changed: [], cards: new Map() } : null))
    return changes
  }

  private entry(doc: string, kind: 'decks' | 'cards', uid: string): Fields | null {
    const entry = this.deps.doc(doc)?.getMap(kind).get(uid)
    return entry instanceof Y.Map ? (entry.toJSON() as Fields) : null
  }

  private deckName(doc: string, uid: string): string {
    return textOf(this.entry(doc, 'decks', uid)?.name) || (this.docs.get(doc)?.removed.get(uid)?.name ?? '')
  }

  removed(doc: string, kind: 'decks' | 'cards', uid: string): void {
    const changes = this.of(doc)
    const before = changes && this.entry(doc, kind, uid)
    if (!before) return
    if (kind === 'decks') changes.removed.set(uid, { parent: textOf(before.parent) || null, name: textOf(before.name) })
    else this.card(changes, 'deleted', textOf(before.deck))
  }

  private card(changes: DeckChanges, action: ItemAction, deck: string, last = 0, from?: string): void {
    const key = `${action}/${deck}`
    const cards = changes.cards.get(key) ?? { action, deck, from, last: [] }
    cards.last.push(last)
    changes.cards.set(key, cards)
  }

  deck(doc: string, uid: string, fields: Fields): void {
    const changes = this.of(doc)
    if (!changes) return
    const before = this.entry(doc, 'decks', uid)
    const name = textOf(fields.name)
    const parent = textOf(fields.parent)
    if (!before) changes.added.set(uid, { uid, parent: parent || null })
    else if (textOf(before.parent) !== parent) changes.changed.push({ action: 'moved', kind: 'deck', uid, name, from: this.deckName(doc, textOf(before.parent)) })
    else if (before.name !== name) changes.changed.push({ action: 'renamed', kind: 'deck', uid, name, from: textOf(before.name) })
    else if (DECK_LOOK.some((field) => textOf(before[field]) !== textOf(fields[field]))) changes.changed.push({ action: 'edited', kind: 'deck', uid, name })
  }

  cardSet(doc: string, uid: string, fields: Fields): void {
    const changes = this.of(doc)
    if (!changes) return
    const before = this.entry(doc, 'cards', uid)
    const deck = textOf(fields.deck)
    if (!before) this.card(changes, 'added', deck)
    else if (before.deck !== deck) this.card(changes, 'moved', deck, 0, this.deckName(doc, textOf(before.deck)))
    else if (CARD_TEXTS.some((field) => withoutPdfPlaces(before[field]) !== withoutPdfPlaces(fields[field]))) this.card(changes, 'edited', deck, this.lastEdit(doc, uid))
  }

  private lastEdit(doc: string, card: string): number {
    const versions = this.deps.doc(doc)?.getArray<unknown>(`history/${card}`).toArray() ?? []
    const own = versions.flatMap((version) => {
      const { by, at } = typeof version === 'string' ? ((parse(version) ?? {}) as Fields) : {}
      return typeof by === 'string' && typeof at === 'number' && by.startsWith(`${this.deps.user}@`) ? [at] : []
    })
    return own.reduce((last, at) => Math.max(last, at), 0)
  }

  finish(): void {
    for (const [doc, changes] of this.docs) if (changes) this.deps.record(doc, this.changesOf(doc, changes))
  }

  private changesOf(doc: string, { added, removed, changed, cards }: DeckChanges): Change[] {
    const out: Change[] = [...changed]
    const covered = coveredBy(added)
    for (const uid of added.keys()) if (!covered.has(uid)) out.push({ action: 'added', kind: 'deck', uid, name: this.deckName(doc, uid) })
    for (const [uid, { parent, name }] of removed) if (parent === null || !removed.has(parent)) out.push({ action: 'deleted', kind: 'deck', uid, name })
    const together = new Map<string, Change>()
    for (const { action, deck, from, last } of cards.values()) {
      const uid = covered.get(deck) ?? deck
      const name = this.deckName(doc, uid)
      if (!name || (action === 'deleted' && removed.has(deck))) continue
      const known = together.get(`${action}/${uid}`)
      if (known) known.cards!.push(...last)
      else together.set(`${action}/${uid}`, { action, kind: 'card', uid, name, ...(from ? { from } : {}), cards: [...last] })
    }
    return [...out, ...together.values()].filter((change) => change.name !== '')
  }
}

export interface Before {
  name: string
  parent: string
  from: string
  content: string | null
}

const kindOf = (node: Pick<Node, 'kind' | 'name'>): ItemKind => (node.kind === 'file' && isPdfPath(node.name) ? 'pdf' : node.kind)
const contentOf = (node: Node): string => node.text?.toJSON() ?? node.hash

export class ItemLog {
  private readonly added = new Set<string>()
  private readonly edited = new Set<string>()
  private readonly touched = new Map<string, Before>()
  private readonly gone = new Map<string, Pick<Node, 'kind' | 'name' | 'parent'>>()

  constructor(private readonly record: (changes: Change[]) => void) {}

  before(tree: Tree, node: Node, isEdited: boolean): Before {
    return { name: node.name, parent: node.parent, from: tree.nodes.get(node.parent)?.name ?? '', content: isEdited ? contentOf(node) : null }
  }

  changedFrom(uid: string, before: Before): void {
    this.touched.set(uid, before)
  }

  add(uid: string): void {
    this.added.add(uid)
  }

  edit(uid: string): void {
    this.edited.add(uid)
  }

  remove({ uid, kind, name, parent }: Node): void {
    this.gone.set(uid, { kind, name, parent })
  }

  finish(tree: Tree): void {
    const changes: Change[] = []
    const here = (uid: string): Node[] => [tree.nodes.get(uid) ?? []].flat()
    for (const [uid, before] of this.touched) {
      for (const node of here(uid)) {
        const item = { kind: kindOf(node), uid, name: node.name }
        if (node.parent !== before.parent) changes.push({ ...item, action: 'moved', from: before.from })
        else if (node.name !== before.name) changes.push({ ...item, action: 'renamed', from: before.name })
        else if (before.content !== null && contentOf(node) !== before.content) changes.push({ ...item, action: 'edited' })
      }
    }
    for (const uid of this.edited) for (const node of here(uid)) changes.push({ action: 'edited', kind: kindOf(node), uid, name: node.name })
    const added = new Map([...this.added].flatMap(here).map((node): [string, Added] => [node.uid, { uid: node.uid, parent: node.parent }]))
    const covered = coveredBy(added)
    for (const uid of added.keys()) for (const node of covered.has(uid) ? [] : here(uid)) changes.push({ action: 'added', kind: kindOf(node), uid, name: node.name })
    for (const [uid, node] of this.gone) if (!this.gone.has(node.parent)) changes.push({ action: 'deleted', kind: kindOf(node), uid, name: node.name })
    this.record(changes)
  }

  values(doc: Y.Doc, tree: Tree, sent: readonly SentValue[], before: Values, after: Values): void {
    if (!sent.length) return
    const changes: Change[] = []
    const deckName = (uid: string): string => {
      const deck = doc.getMap('decks').get(uid)
      return deck instanceof Y.Map ? textOf(deck.get('name')) : ''
    }
    const pages = new Set<string>()
    const marked = new Set<string>()
    for (const { key, before: was, after: now } of sent) {
      const [, uid] = key.split('/')
      if (key.startsWith(MARK)) marked.add(uid)
      if (key.startsWith(SPACE) || key.startsWith(BLOCK)) pages.add(uid)
      const name = key.startsWith(PLACE) && was !== undefined && now !== undefined ? deckName(uid) : ''
      if (name) changes.push({ action: 'moved', kind: 'deck', uid, name, from: folderName(tree, was!) })
    }
    for (const uid of marked) {
      const node = tree.nodes.get(uid)
      if (node?.kind === 'file') changes.push({ action: 'edited', kind: kindOf(node), uid, name: node.name })
    }
    const isGone = (json: string | undefined): boolean => {
      const block = parse(json)
      if (!isObject(block)) return false
      if (block.kind === 'deck') return deckName(textOf(block.deck)) === ''
      return typeof block.ref === 'string' && block.ref !== '' && !tree.nodes.has(block.ref)
    }
    for (const uid of pages) {
      const folder = tree.nodes.get(uid)
      if (uid !== '' && folder?.kind !== 'folder') continue
      const [was, now] = [before.has(SPACE + uid), after.has(SPACE + uid)]
      const action = !was ? 'added' : !now ? 'deleted' : isPageEdited(uid, before, after, isGone) ? 'edited' : null
      if (action) changes.push({ action, kind: 'page', uid, name: folder?.name ?? '' })
    }
    this.record(changes)
  }
}

function folderName(tree: Tree, json: string): string {
  const ref = textOf(parse(json))
  return ref.includes('/') ? nameOf(ref) : (tree.nodes.get(ref)?.name ?? '')
}

function isPageEdited(folder: string, before: Values, after: Values, isGone: (json: string | undefined) => boolean): boolean {
  const isIgnored = (id: string): boolean => {
    const key = `${BLOCK}${folder}/${id}`
    const [was, now] = [before.get(key), after.get(key)]
    return isGone(was) || isGone(now) || (id.startsWith(AUTOMATIC) && (was === undefined || now === undefined))
  }
  const groupIds = (values: Values): Set<string> => new Set(groupsOf(values, folder).map(({ id }) => textOf(id)))
  const [groupsBefore, groupsAfter] = [groupIds(before), groupIds(after)]
  const shown = (values: Values): string => {
    const page = parse(values.get(SPACE + folder))
    const groups = groupsOf(values, folder)
      .filter(({ id }) => !textOf(id).startsWith(AUTOMATIC) || (groupsBefore.has(textOf(id)) && groupsAfter.has(textOf(id))))
      .map(({ id, title, modules }) => {
        const ids = (Array.isArray(modules) ? modules : []).map(textOf).filter((module) => !isIgnored(module))
        return [id, title, ids.map((module) => [module, values.get(`${BLOCK}${folder}/${module}`)])]
      })
    return JSON.stringify([isObject(page) ? [page.color, page.pattern, page.icon] : null, groups])
  }
  return shown(before) !== shown(after)
}

function groupsOf(values: Values, folder: string): Fields[] {
  const page = parse(values.get(SPACE + folder))
  return isObject(page) && Array.isArray(page.groups) ? page.groups.filter(isObject) : []
}
