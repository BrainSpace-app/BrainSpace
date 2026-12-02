import { createHash } from 'node:crypto'
import { extname } from 'node:path'
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate'
import type { DeckFileChoices, DeckFileInfo, DeckFileOptions, DeckFilePlan, DeckFilePreview, DeckFileResult, ImportProgress } from '../shared/api'
import { isDeckUid } from '../shared/syncId'
import { imageRefs } from '../shared/cardHtml'
import { MAX_VARIANTS, parseVariants, splitVariants, type Variant } from '../shared/cardTypes'
import type { CardState, Rating } from '../shared/scheduler'
import type { CardSnapshot, CardsSnapshot, DeckSnapshot, Store, StoredProgress } from './db'
import { IMAGE_EXTENSIONS, renameMediaRefs, type MediaFiles } from './media'
import { DEFAULT_CONFIG } from './study'

// Deck files (.bsdeck): one deck with its subdecks, its cards and their images, to share or move to another device.
// A zip with manifest.json, deck.json, optionally progress.json, and the images in media/, named by their content.
// The format is described in docs/deck-format.md; every later version of BrainSpace must read every earlier file.
//
// Decks and cards carry a stable id (uid), so a newer version of a shared deck updates the one imported before
// instead of adding it again. Each imported deck and card also keeps the hash of the content it was given
// (origin): when its content no longer matches it, the receiver has edited it, and an update does not overwrite
// that without asking. The receiver's learning progress is never changed by an update.

export const FORMAT = 'brainspace-deck'
/** The version this BrainSpace writes. Raise it when the format gains something; old files must still import. */
export const FORMAT_VERSION = 1
export const EXTENSION = 'bsdeck'

/** Larger files are refused, so a broken or hostile file cannot fill the memory. */
const MAX_FILE_BYTES = 1024 * 1024 * 1024
const MAX_JSON_BYTES = 200 * 1024 * 1024

export interface Manifest {
  format: typeof FORMAT
  /** The format version the file was written in. */
  version: number
  /** The oldest format version that can read the file's essentials; a reader older than that refuses it. */
  compatible: number
  /** The BrainSpace version that wrote it. */
  app: string
  /** Epoch ms. */
  exportedAt: number
  author: string | null
  /** The top deck's name, icon and description, and the number of decks and cards, for the preview. */
  name: string
  icon: string | null
  description: string
  decks: number
  cards: number
  /** Whether progress.json is there. */
  progress: boolean
  /** Only some of the deck's cards (shared single cards): the ones it leaves out were not removed from the deck. */
  partial: boolean
}

export interface FileDeck {
  uid: string
  /** The uid of the deck above it; null for the top deck of the file. */
  parent: string | null
  name: string
  description: string
  icon: string | null
  /** The background image, a file in media/. */
  cover: string | null
  /** The deck's own dashboard layout, or null for the default one. Image names in it refer to media/. */
  dashboard: unknown
  /** The study options set for the deck; the defaults apply to the others. */
  options: Record<string, unknown>
}

export interface FileCard {
  uid: string
  deck: string
  front: string
  back: string
  tags: string
  /** The card's other types (shared/cardTypes.ts); left out when it has none. */
  variants?: Variant[]
}

export interface FileReview {
  rating: Rating
  reviewedAt: number
  stateBefore: unknown
  stateAfter: unknown
  due: number
  prevDue: number | null
  prevLastReview: number | null
  takenMs: number
}

export interface FileProgress {
  state: CardState
  due: number
  reps: number
  lastReview: number | null
  suspended: boolean
  reviews: FileReview[]
}

export interface DeckFile {
  manifest: Manifest
  decks: FileDeck[]
  cards: FileCard[]
  /** By card uid; only when the progress was included. */
  progress: Record<string, FileProgress> | null
  /** By file name in media/. */
  images: Map<string, Uint8Array>
}

// --- hashes ---

const sha = (data: Uint8Array | string, length: number): string => createHash('sha256').update(data).digest('hex').slice(0, length)

/** The name an image has in a deck file: its content hash and its type. */
export const imageName = (name: string, data: Uint8Array): string => `${sha(data, 32)}${extname(name).toLowerCase()}`

/** What a card's content is, to tell whether it changed. Its types count only when it has some, so the hashes of
 * cards without them are the same as before card types existed. */
export const cardHash = (c: Pick<FileCard, 'front' | 'back' | 'tags' | 'variants'>): string =>
  sha(JSON.stringify(c.variants?.length ? [c.front, c.back, c.tags, c.variants] : [c.front, c.back, c.tags]), 16)

/** A card's types as stored (JSON or null), or as a deck file has them; each entry that cannot be read is left out. */
function readVariants(value: unknown): Variant[] {
  try {
    const list: unknown = typeof value === 'string' ? JSON.parse(value) : value
    return parseVariants(splitVariants(list).known.slice(0, MAX_VARIANTS))
  } catch {
    return []
  }
}

export const deckHash = (d: Omit<FileDeck, 'uid' | 'parent'>): string =>
  sha(JSON.stringify([d.name, d.description, d.icon, d.cover, d.dashboard, sortedKeys(d.options)]), 16)

const sortedKeys = (o: Record<string, unknown>): [string, unknown][] => Object.entries(o).sort(([a], [b]) => a.localeCompare(b))

// --- images in a deck's texts ---

/** The images of a dashboard layout: image blocks' files and the images in text blocks. */
export function layoutImages(layout: unknown): string[] {
  if (!Array.isArray(layout)) return []
  return layout.flatMap((b: { image?: unknown; html?: unknown }) => [
    ...(typeof b?.image === 'string' ? [b.image] : []),
    ...(typeof b?.html === 'string' ? imageRefs(b.html) : [])
  ])
}

export function renameLayoutImages(layout: unknown, renamed: ReadonlyMap<string, string>): unknown {
  if (!Array.isArray(layout)) return layout
  return layout.map((b: Record<string, unknown>) => {
    if (!b || typeof b !== 'object') return b
    const out = { ...b }
    if (typeof out.image === 'string') out.image = renamed.get(out.image) ?? out.image
    if (typeof out.html === 'string') out.html = renameMediaRefs(out.html, renamed)
    return out
  })
}

/**
 * Turns local image names into deck file names (content hashes), reading each image once. Images that are missing
 * keep their name and are not included.
 */
class ImageNames {
  readonly files = new Map<string, Uint8Array>()
  private readonly names = new Map<string, string>()

  constructor(private readonly media: MediaFiles) {}

  of(local: string): string {
    const known = this.names.get(local)
    if (known !== undefined) return known
    let name = local
    // missing: the card keeps showing a broken image, as it does here
    const data = IMAGE_EXTENSIONS.includes(extname(local).slice(1).toLowerCase()) ? this.media.read(local) : null
    if (data) {
      name = imageName(local, data)
      this.files.set(name, data)
    }
    this.names.set(local, name)
    return name
  }

  /** The renaming of every image in these texts and names. */
  renaming(locals: readonly string[]): Map<string, string> {
    return new Map(locals.map((l) => [l, this.of(l)]))
  }
}

/** A deck as a deck file holds it. */
function fileDeck(row: DeckSnapshot, parent: string | null, images: ImageNames): FileDeck {
  const layout = row.dashboard ? (JSON.parse(row.dashboard) as unknown) : null
  return {
    uid: row.uid!,
    parent,
    name: row.name,
    description: row.description,
    icon: row.icon,
    cover: row.cover ? images.of(row.cover) : null,
    dashboard: renameLayoutImages(layout, images.renaming(layoutImages(layout))),
    options: JSON.parse(row.config) as Record<string, unknown>
  }
}

function fileCard(row: CardSnapshot, deck: string, images: ImageNames): FileCard {
  const renamed = images.renaming([...imageRefs(row.front), ...imageRefs(row.back)])
  const variants = readVariants(row.variants)
  return {
    uid: row.uid!,
    deck,
    front: renameMediaRefs(row.front, renamed),
    back: renameMediaRefs(row.back, renamed),
    tags: row.tags,
    ...(variants.length && { variants })
  }
}

function fileProgress(card: CardSnapshot, reviews: Record<string, unknown>[]): FileProgress {
  return {
    state: JSON.parse(card.state) as CardState,
    due: card.due,
    reps: card.reps,
    lastReview: card.last_review,
    suspended: card.suspended === 1,
    reviews: reviews.map((r) => ({
      rating: r.rating as Rating,
      reviewedAt: r.reviewed_at as number,
      stateBefore: JSON.parse(r.state_before as string) as unknown,
      stateAfter: JSON.parse(r.state_after as string) as unknown,
      due: r.due as number,
      prevDue: (r.prev_due as number | null) ?? null,
      prevLastReview: (r.prev_last_review as number | null) ?? null,
      takenMs: (r.taken_ms as number) ?? 0
    }))
  }
}

// --- export ---

/** The deck with its subdecks (or only `cardIds` of the deck) as a deck file. */
export function packDeck(store: Store, media: MediaFiles, deckId: number, options: DeckFileOptions, app: string, now: number): DeckFile {
  const single = !!options.cardIds?.length
  // single cards go into one deck, wherever they are
  const ids = single ? [deckId] : store.subtree(deckId)
  store.ensureUids(ids)
  if (single) store.ensureCardUids(options.cardIds!)
  const rows = store.deckRows(ids)
  if (!rows.length) throw new Error('That deck does not exist')
  const uidOf = new Map(rows.map((r) => [r.id, r.uid!]))
  const images = new ImageNames(media)
  const decks = rows.map((r, i) => fileDeck(r, i === 0 ? null : uidOf.get(r.parent_id!) ?? null, images))
  const cardRows = single ? store.snapshot(options.cardIds!).cards.sort((a, b) => a.id - b.id) : store.cardRows(ids)
  const cards = cardRows.map((c) => fileCard(c, uidOf.get(c.deck_id) ?? rows[0].uid!, images))
  let progress: Record<string, FileProgress> | null = null
  if (options.progress) {
    const reviews = new Map<number, Record<string, unknown>[]>()
    for (const r of store.reviewRows(cardRows.map((c) => c.id))) {
      const id = r.card_id as number
      reviews.set(id, [...(reviews.get(id) ?? []), r])
    }
    // only cards that were studied (or suspended): a new card has no progress to take over
    const studied = cardRows.filter((c) => c.reps > 0 || c.suspended === 1 || reviews.has(c.id))
    progress = Object.fromEntries(studied.map((c) => [c.uid!, fileProgress(c, reviews.get(c.id) ?? [])]))
  }
  const top = decks[0]
  return {
    manifest: {
      format: FORMAT,
      version: FORMAT_VERSION,
      compatible: 1,
      app,
      exportedAt: now,
      author: options.author?.trim() || null,
      name: top.name,
      icon: top.icon,
      description: top.description,
      decks: decks.length,
      cards: cards.length,
      progress: progress !== null,
      partial: single
    },
    decks,
    cards,
    progress,
    images: images.files
  }
}

/** Images are stored as they are: they are compressed already, and deflating them again only costs time. */
const STORED = /\.(png|jpe?g|gif|webp|avif)$/i

export function writeDeckFile(file: DeckFile): Uint8Array {
  const json = (value: unknown): Uint8Array => strToU8(JSON.stringify(value))
  const entries: Zippable = {
    'manifest.json': json(file.manifest),
    'deck.json': json({ decks: file.decks, cards: file.cards })
  }
  if (file.progress) entries['progress.json'] = json({ cards: file.progress })
  for (const [name, data] of file.images) entries[`media/${name}`] = [data, { level: STORED.test(name) ? 0 : 9 }]
  return zipSync(entries, { level: 9 })
}

export const fileInfo = (file: DeckFile, bytes: number): DeckFileInfo => ({
  bytes,
  decks: file.decks.length,
  cards: file.cards.length,
  images: file.images.size
})

// --- reading ---

/** Fields a reader of this version knows; others come from a newer BrainSpace and are skipped. */
const KNOWN = {
  manifest: ['format', 'version', 'compatible', 'app', 'exportedAt', 'author', 'name', 'icon', 'description', 'decks', 'cards', 'progress', 'partial'],
  deck: ['uid', 'parent', 'name', 'description', 'icon', 'cover', 'dashboard', 'options'],
  card: ['uid', 'deck', 'front', 'back', 'tags', 'variants'],
  progress: ['state', 'due', 'reps', 'lastReview', 'suspended', 'reviews'],
  files: ['manifest.json', 'deck.json', 'progress.json']
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback)
const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)
const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const MEDIA_NAME = /^[0-9a-f]{16,64}\.[a-z0-9]{2,5}$/

class FileError extends Error {}

/** Reads a deck file. `skipped` names what it holds that this version does not know (from a newer BrainSpace). */
export function readDeckFile(bytes: Uint8Array): { file: DeckFile; skipped: string[] } {
  if (bytes.length > MAX_FILE_BYTES) throw new FileError('The file is too large')
  let entries: Record<string, Uint8Array>
  try {
    let total = 0
    entries = unzipSync(bytes, {
      filter: (f) => {
        total += f.originalSize
        if (total > MAX_FILE_BYTES * 2) throw new FileError('The file is too large')
        return KNOWN.files.includes(f.name) || (f.name.startsWith('media/') && MEDIA_NAME.test(f.name.slice(6)))
      }
    })
  } catch (e) {
    if (e instanceof FileError) throw e
    throw new Error('This is not a BrainSpace deck file', { cause: e })
  }
  const json = (name: string): unknown => {
    const data = entries[name]
    if (!data) return undefined
    if (data.length > MAX_JSON_BYTES) throw new Error('The file is too large')
    try {
      return JSON.parse(strFromU8(data)) as unknown
    } catch {
      throw new Error(`The deck file is damaged (${name})`)
    }
  }
  const skipped = new Set<string>()
  const note = (where: string, o: Record<string, unknown>, known: string[]): void => {
    for (const key of Object.keys(o)) if (!known.includes(key)) skipped.add(`${where}.${key}`)
  }

  const m = json('manifest.json')
  if (!isObject(m) || m.format !== FORMAT) throw new Error('This is not a BrainSpace deck file')
  const version = num(m.version, 1)
  if (num(m.compatible, 1) > FORMAT_VERSION)
    throw new Error('This deck file needs a newer version of BrainSpace. Please update the app to import it.')
  note('manifest', m, KNOWN.manifest)

  const content = json('deck.json')
  if (!isObject(content) || !Array.isArray(content.decks) || !Array.isArray(content.cards))
    throw new Error('The deck file is damaged (deck.json)')
  note('deck.json', content, ['decks', 'cards'])

  const decks: FileDeck[] = []
  for (const d of content.decks) {
    if (!isObject(d) || typeof d.uid !== 'string' || !isDeckUid(d.uid) || typeof d.name !== 'string' || !d.name.trim()) continue
    note('deck', d, KNOWN.deck)
    decks.push({
      uid: d.uid,
      parent: strOrNull(d.parent),
      name: d.name.trim(),
      description: str(d.description),
      icon: strOrNull(d.icon),
      cover: strOrNull(d.cover),
      dashboard: d.dashboard ?? null,
      options: isObject(d.options) ? d.options : {}
    })
  }
  // the top deck first; decks whose parent is not in the file go below it
  const top = decks.find((d) => d.parent === null) ?? decks[0]
  if (!top) throw new Error('The deck file has no deck')
  const uids = new Set(decks.map((d) => d.uid))
  for (const d of decks) if (d !== top && (!d.parent || !uids.has(d.parent) || d.parent === d.uid)) d.parent = top.uid
  top.parent = null
  // parents before their subdecks; decks in a loop of parents go below the top deck
  const ordered: FileDeck[] = [top]
  const placed = new Set([top.uid])
  for (let added = true; added; ) {
    added = false
    for (const d of decks) {
      if (placed.has(d.uid) || !placed.has(d.parent!)) continue
      ordered.push(d)
      placed.add(d.uid)
      added = true
    }
  }
  for (const d of decks) {
    if (placed.has(d.uid)) continue
    d.parent = top.uid
    ordered.push(d)
  }

  const cards: FileCard[] = []
  const cardUids = new Set<string>()
  for (const c of content.cards) {
    if (!isObject(c) || typeof c.uid !== 'string' || !c.uid || cardUids.has(c.uid)) continue
    const front = str(c.front).trim()
    const back = str(c.back).trim()
    if (!front || !back) continue
    note('card', c, KNOWN.card)
    cardUids.add(c.uid)
    const variants = readVariants(c.variants)
    cards.push({
      uid: c.uid,
      deck: typeof c.deck === 'string' && uids.has(c.deck) ? c.deck : top.uid,
      front,
      back,
      tags: str(c.tags),
      ...(variants.length && { variants })
    })
  }

  let progress: Record<string, FileProgress> | null = null
  const p = json('progress.json')
  if (isObject(p) && isObject(p.cards)) {
    note('progress.json', p, ['cards'])
    progress = {}
    for (const [uid, value] of Object.entries(p.cards)) {
      if (!isObject(value) || !isObject(value.state) || typeof value.state.kind !== 'string') continue
      note('progress', value, KNOWN.progress)
      progress[uid] = {
        state: value.state as unknown as CardState,
        due: num(value.due, Date.now()),
        reps: num(value.reps, 0),
        lastReview: numOrNull(value.lastReview),
        suspended: value.suspended === true,
        reviews: (Array.isArray(value.reviews) ? value.reviews : []).filter(isObject).flatMap((r) => {
          const rating = num(r.rating, 0)
          if (![1, 2, 3, 4].includes(rating)) return []
          return [{
            rating: rating as Rating,
            reviewedAt: num(r.reviewedAt, 0),
            stateBefore: r.stateBefore ?? { kind: 'new' },
            stateAfter: r.stateAfter ?? { kind: 'review' },
            due: num(r.due, 0),
            prevDue: numOrNull(r.prevDue),
            prevLastReview: numOrNull(r.prevLastReview),
            takenMs: num(r.takenMs, 0)
          }]
        })
      }
    }
  }

  const images = new Map<string, Uint8Array>()
  for (const [name, data] of Object.entries(entries)) if (name.startsWith('media/')) images.set(name.slice(6), data)
  for (const name of Object.keys(entries)) if (!KNOWN.files.includes(name) && !name.startsWith('media/')) skipped.add(name)

  const manifest: Manifest = {
    format: FORMAT,
    version,
    compatible: num(m.compatible, 1),
    app: str(m.app),
    exportedAt: num(m.exportedAt, 0),
    author: strOrNull(m.author),
    name: str(m.name, top.name) || top.name,
    icon: strOrNull(m.icon),
    description: str(m.description),
    decks: decks.length,
    cards: cards.length,
    progress: progress !== null,
    partial: m.partial === true
  }
  return { file: { manifest, decks: ordered, cards, progress, images }, skipped: [...skipped].sort() }
}

// --- import ---

/** Study options of a deck file that this version knows and that have the right type. */
function knownOptions(options: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(options)) {
    if (!(key in DEFAULT_CONFIG)) continue
    const fallback = DEFAULT_CONFIG[key as keyof typeof DEFAULT_CONFIG]
    if (Array.isArray(fallback) ? Array.isArray(value) && value.every((v) => typeof v === 'number' && Number.isFinite(v)) : typeof value === typeof fallback)
      out[key] = value
  }
  return out
}

/** A single emoji, as the app allows for icons; anything else is dropped. */
const cleanIcon = (icon: string | null): string | null =>
  icon && [...new Intl.Segmenter().segment(icon.trim())].length <= 2 ? icon.trim() : null

const cleanLayout = (layout: unknown): string | null => {
  if (layout === null || layout === undefined) return null
  const json = JSON.stringify(layout)
  return json.length > 1_000_000 ? null : json
}

/** The card's content as it would be in a deck file, and its hash. */
function localCardHash(row: CardSnapshot, images: ImageNames): string {
  return cardHash(fileCard(row, '', images))
}

function localDeckHash(row: DeckSnapshot, images: ImageNames): string {
  const { uid: _uid, parent: _parent, ...content } = fileDeck(row, null, images)
  return deckHash(content)
}

/** What the import does with each card that is here already. */
type CardMatch = 'update' | 'unchanged' | 'mine' | 'conflict'

interface Analysis {
  plan: DeckFilePlan
  cards: Map<string, { row: CardSnapshot & { answers: number }; match: CardMatch; hash: string }>
  decks: Map<string, { row: DeckSnapshot; changedHere: boolean; hash: string }>
  removed: CardSnapshot[]
}

function analyse(store: Store, media: MediaFiles, file: DeckFile): Analysis {
  const images = new ImageNames(media)
  const localDecks = store.decksByUid(file.decks.map((d) => d.uid))
  const localCards = store.cardsByUid(file.cards.map((c) => c.uid))
  const decks: Analysis['decks'] = new Map()
  for (const d of file.decks) {
    const row = localDecks.get(d.uid)
    if (!row) continue
    const { uid: _uid, parent: _parent, ...content } = d
    const hash = deckHash(content)
    decks.set(d.uid, { row, changedHere: row.origin !== null && localDeckHash(row, images) !== (row.base ?? row.origin), hash })
  }
  const cards: Analysis['cards'] = new Map()
  let update = 0
  let unchanged = 0
  let progress = 0
  const conflicts: DeckFilePlan['conflicts'] = []
  for (const c of file.cards) {
    const row = localCards.get(c.uid)
    const fromFile = file.progress?.[c.uid]
    if (!row) {
      if (fromFile) progress++
      continue
    }
    if (fromFile && row.reps === 0 && row.answers === 0) progress++
    const hash = cardHash(c)
    const mine = localCardHash(row, images)
    // the same content; edited here only (the sharer's is what was received); not edited here; edited on both sides
    const match: CardMatch = mine === hash ? 'unchanged' : row.origin === hash ? 'mine' : row.origin === mine ? 'update' : 'conflict'
    cards.set(c.uid, { row, match, hash })
    if (match === 'update') update++
    else if (match === 'conflict') conflicts.push({ uid: c.uid, mine: { front: row.front, back: row.back }, theirs: { front: c.front, back: c.back } })
    else unchanged++
  }
  // cards that came with an earlier version of this deck and are no longer in it; cards made here are not listed,
  // and a file with only some of the cards removes none
  const inFile = new Set(file.cards.map((c) => c.uid))
  const localDeckIds = [...decks.values()].map((d) => d.row.id)
  const removed = file.manifest.partial ? [] : store.cardRows(localDeckIds).filter((c) => c.uid && c.origin && !inFile.has(c.uid))
  return {
    decks,
    cards,
    removed,
    plan: {
      update: decks.size > 0,
      deckId: decks.get(file.decks[0].uid)?.row.id ?? null,
      decks: { add: file.decks.length - decks.size, update: [...decks.values()].filter((d) => !d.changedHere && d.row.origin !== d.hash).length },
      cards: { add: file.cards.length - cards.size, update, unchanged },
      removed: removed.map((c) => ({ id: c.id, front: c.front })),
      conflicts,
      progress
    }
  }
}

/** What the import dialog shows of an opened file; `token` names it for the import. */
export function deckFilePreview(token: number, fileName: string, file: DeckFile, skipped: string[], plan: DeckFilePlan): DeckFilePreview {
  const top = file.decks[0]
  const cover = top.cover ? file.images.get(top.cover) : undefined
  const m = file.manifest
  return {
    token,
    fileName,
    name: m.name,
    icon: m.icon,
    description: m.description,
    author: m.author,
    exportedAt: m.exportedAt,
    decks: file.decks.length,
    cards: file.cards.length,
    progress: m.progress,
    cover: cover && top.cover ? { name: top.cover, data: cover } : null,
    skipped,
    plan
  }
}

/** What importing the file would do, for the user to confirm and choose. */
export function planImport(store: Store, media: MediaFiles, file: DeckFile): DeckFilePlan {
  return analyse(store, media, file).plan
}

/** What an import changed, to take it back (see `Store.undoImport`). */
export interface ImportUndo {
  cards: CardsSnapshot
  decks: DeckSnapshot[]
  addedCards: number[]
  addedDecks: number[]
}

/** A name for a new deck that is free below `parentId`: the name, or `name (2)`, `name (3)`, … */
function freeName(store: Store, parentId: number | null, name: string): string {
  let candidate = name
  for (let n = 2; store.hasDeckNamed(parentId, candidate); n++) candidate = `${name} (${n})`
  return candidate
}

/**
 * Imports a deck file: new decks and cards are added, decks and cards from an earlier version are updated unless
 * they were edited here (conflicts only with `choices.takeTheirs`), and the learning progress here is never changed.
 */
const IMAGE_BATCH = 50
const CARD_BATCH = 300
/** Lets the main process send the progress and answer other requests between batches. */
const pause = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

/**
 * Imports a deck file in batches, telling `onProgress` how far it is. Should a batch fail, it takes back what the
 * batches before did, so an import happens as a whole or not at all.
 */
export async function applyImport(
  store: Store,
  media: MediaFiles,
  file: DeckFile,
  choices: DeckFileChoices,
  now: number,
  onProgress: (progress: ImportProgress) => void = () => {}
): Promise<{ result: DeckFileResult; undo: ImportUndo }> {
  const { decks: matchedDecks, cards: matchedCards, removed } = analyse(store, media, file)
  const takeTheirs = new Set(choices.takeTheirs)
  const removeIds = new Set(choices.deleteRemoved)
  const result: DeckFileResult = {
    deckId: 0,
    decksAdded: 0,
    decksUpdated: 0,
    added: 0,
    updated: 0,
    removed: 0,
    progress: 0,
    images: 0,
    undoToken: 0
  }

  // images first, so texts can refer to the names they are stored under
  const renamed = new Map<string, string>()
  const used = new Set<string>([
    ...file.cards.flatMap((c) => [...imageRefs(c.front), ...imageRefs(c.back)]),
    ...file.decks.flatMap((d) => [...(d.cover ? [d.cover] : []), ...layoutImages(d.dashboard)])
  ])
  const images = [...file.images].filter(([name]) => used.has(name))
  onProgress({ phase: 'images', done: 0, total: images.length })
  for (let i = 0; i < images.length; i += IMAGE_BATCH) {
    for (const [name, data] of images.slice(i, i + IMAGE_BATCH)) {
      try {
        const stored = media.saveImage(name, data)
        if (stored !== name) renamed.set(name, stored)
        result.images++
      } catch {
        // an image type or size this version does not take: the card shows it as missing
      }
    }
    onProgress({ phase: 'images', done: Math.min(i + IMAGE_BATCH, images.length), total: images.length })
    await pause()
  }
  const html = (s: string): string => (renamed.size ? renameMediaRefs(s, renamed) : s)
  const local = new ImageNames(media)
  const progressOf = (uid: string): StoredProgress | null => (choices.progress ? file.progress?.[uid] ?? null : null)

  const undo: ImportUndo = {
    cards: store.snapshot([...[...matchedCards.values()].map((m) => m.row.id), ...removed.filter((c) => removeIds.has(c.id)).map((c) => c.id)]),
    decks: [...matchedDecks.values()].map((d) => d.row),
    addedCards: [],
    addedDecks: []
  }

  const deckIds = new Map<string, number>()
  const addDecks = (): void => {
    for (const d of file.decks) {
      const { uid: _uid, parent: _parent, ...content } = d
      const hash = deckHash(content)
      const fields = {
        name: d.name.replace(/::/g, ':'),
        config: JSON.stringify(knownOptions(d.options)),
        icon: cleanIcon(d.icon),
        cover: d.cover ? renamed.get(d.cover) ?? d.cover : null,
        description: d.description.slice(0, 5000),
        dashboard: cleanLayout(renameLayoutImages(d.dashboard, renamed)),
        origin: hash
      }
      // the hash of the deck as stored here, which tells later imports whether the receiver has edited it
      const baseOf = (name: string): string => localDeckHash({ ...fields, name, id: 0, parent_id: null, created_at: now, uid: d.uid, base: null }, local)
      const matched = matchedDecks.get(d.uid)
      if (matched) {
        deckIds.set(d.uid, matched.row.id)
        if (matched.changedHere || matched.row.origin === hash) continue
        const name = fields.name === matched.row.name || !store.hasDeckNamed(matched.row.parent_id, fields.name) ? fields.name : matched.row.name
        store.updateDeckContent(matched.row.id, { ...fields, name, base: baseOf(name) })
        result.decksUpdated++
        continue
      }
      // a new top deck goes where the user chose; a deck imported before stays where it is
      const parentId = d.parent ? deckIds.get(d.parent) ?? null : choices.parentId ?? null
      const name = freeName(store, parentId, fields.name)
      const id = store.insertDeck({ ...fields, name, base: baseOf(name), parent_id: parentId, created_at: now, uid: d.uid })
      deckIds.set(d.uid, id)
      undo.addedDecks.push(id)
      result.decksAdded++
    }
    result.deckId = deckIds.get(file.decks[0].uid)!
  }

  const addCard = (c: FileCard): void => {
    const hash = cardHash(c)
    const matched = matchedCards.get(c.uid)
    // a file with only some cards puts them all in one deck: a card that is here already stays in its deck
    const deckId = file.manifest.partial && matched ? matched.row.deck_id : deckIds.get(c.deck)!
    const fields = { deckId, front: html(c.front), back: html(c.back), tags: c.tags, variants: c.variants ?? [] }
    const progress = progressOf(c.uid)
    if (!matched) {
      const id = store.insertCard(fields, c.uid, hash, now)
      undo.addedCards.push(id)
      result.added++
      if (progress) {
        store.setProgress(id, progress)
        result.progress++
      }
      return
    }
    const { row, match } = matched
    if (match === 'update' || (match === 'conflict' && takeTheirs.has(c.uid))) {
      store.updateCardContent(row.id, fields, hash)
      result.updated++
    } else if (match === 'unchanged') store.setCardOrigin(row.id, hash)
    // progress only for cards never studied here: what the receiver has learned is never replaced
    if (progress && row.reps === 0 && row.answers === 0) {
      store.setProgress(row.id, progress)
      result.progress++
    }
  }

  try {
    store.transaction(addDecks)
    onProgress({ phase: 'cards', done: 0, total: file.cards.length })
    for (let i = 0; i < file.cards.length; i += CARD_BATCH) {
      store.transaction(() => file.cards.slice(i, i + CARD_BATCH).forEach(addCard))
      onProgress({ phase: 'cards', done: Math.min(i + CARD_BATCH, file.cards.length), total: file.cards.length })
      await pause()
    }
    const doomed = removed.filter((c) => removeIds.has(c.id)).map((c) => c.id)
    store.deleteCards(doomed)
    result.removed = doomed.length
  } catch (e) {
    store.undoImport(undo)
    throw e
  }
  return { result, undo }
}
