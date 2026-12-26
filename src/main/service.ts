import type {
  AnswerResult,
  GraphScope,
  SubdeckMigrationProgress,
  CardGraph,
  CardGraphResult,
  CardInput,
  CardRecord,
  CardView,
  DeckFileChoices,
  DeckFileOptions,
  DeckFileResult,
  DeckInfo,
  DeckLook,
  CardProgress,
  Counts,
  DeckOptions,
  FolderOptions,
  ExportResult,
  FsrsFitStatus,
  GraphPositions,
  ImportProgress,
  ImportResult,
  StudySession
} from '../shared/api'
import { CALENDAR_SETTING } from '../shared/calendar'
import { cardsFromRows, normalizeTags, parseCsv, toCsv, variantsCell, type ImportRow } from '../shared/csv'
import { findFolder } from '../shared/folders'
import { frontKey } from '../shared/frontKey'
import { isWithin, movedPath, type NoteEntry } from '../shared/notes'
import { isPrivateFolder, movesIntoShared, readSharedSpaces, relocateSharedSpaces, SHARED_SPACES_SETTING, sharedByMove, sharedWith } from '../shared/sharedSpaces'
import { readSpaces, relocateSpaces } from '../shared/spaces'
import { relinkPdfCardRefs } from '../shared/pdfs'
import { isReservedName } from '../shared/notes'
import { CARD_TYPE_SETTING, joinVariants, parseVariants, presentationFor, readCardTypeSettings, type Variant } from '../shared/cardTypes'
import type { Rating } from '../shared/scheduler'
import { FSRS } from '../shared/scheduler/fsrs'
import { MIN_REVIEWS, fitParameters } from '../shared/scheduler/optimizer'
import { duplicatePairsAsync, similarCards } from './similar'
import { allocateFolderLimits, folderRooms, type FolderAnswers, type FolderRoom } from '../shared/folderLimits'
import { PATH_SEPARATOR, Store, byDeckName, kindOf, limitCounts, lapsesOf, type CardsSnapshot, type DeckRow, type DeckSnapshot, type StoredCard } from './db'
import { buildCardGraph, buildCardGraphAsync, type Embeddings, type GraphCard, type GraphDocument, type GraphOptions } from './cardGraph'
import { isViewId, keepTopicIds, memoryKey } from './graphMemory'
import { cardStrength } from './strength'
import { applyImport, packDeck, type DeckFile, type ImportUndo } from './deckFile'
import type { MediaFiles } from './media'
import { computeHeatmap, computeStats, type Heatmap, type Stats } from './stats'
import {
  DEFAULT_CONFIG,
  storedLayout,
  RATING_KEYS,
  dayStart,
  describeInterval,
  dueAt,
  lacksMemoryState,
  memoryStateFromHistory,
  reviewItems,
  schedulingStates,
  withMemoryState,
  type DeckConfig,
  type PastAnswer
} from './study'

/** Cards per search; the list asks for more as it scrolls. */
/** The decks studying was started in, newest first. */
const RECENT_SETTING = 'recentDecks'
/** The FSRS parameters fitted to the user's answers (see `personalize`). */
const FIT_SETTING = 'fsrsFit'
/** A new fit is due when the answers have grown by this factor since the last one. */
const REFIT_GROWTH = 1.25
/** The newest answers say most about how the user learns now, and bound how long a fit takes. */
const MAX_FIT_ANSWERS = 20_000
/** Whether FSRS is fitted to the user's answers at all: off, the default parameters are used. */
const FIT_ENABLED_SETTING = 'fsrsFitEnabled'
/** How much better (relative log loss) the fit has to predict held-out answers to replace the defaults: less is noise. */
const MIN_GAIN = 0.005
const SEARCH_LIMIT = 200
const SEARCH_MAX = 20_000
const MAX_ANSWER_MS = 60_000
const UNDO_LIMIT = 50
/** A deck's name as a folder name: without the characters a file name cannot have, and not starting with a dot. */
const folderName = (name: string): string => {
  const clean = name.replace(/[/\\:*?"<>|]/g, '-').replace(/^\.+/, '').replace(/[. ]+$/, '').trim() || 'Deck'
  return isReservedName(clean) ? `${clean} deck` : clean
}
const RECENT_DAYS = 3
const DAY = 86_400_000

const cleanName = (name: string): string => {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('Name cannot be empty')
  return trimmed
}

/** A change to one card in `updateCards`; what is left out stays. */
export interface CardChange {
  id: number
  front?: string
  back?: string
  tags?: string
  deckId?: number
  variants?: Variant[]
}

/** A card's tags as a list. */
const tagList = (tags: string): string[] => tags.split(/\s+/).filter(Boolean)

function cleanCard(input: CardInput): CardInput {
  const front = input.front.trim()
  const back = input.back.trim()
  if (!front || !back) throw new Error('Front and back cannot be empty')
  const card: CardInput = { deckId: input.deckId, front, back, tags: normalizeTags(input.tags) }
  if (input.variants !== undefined) card.variants = parseVariants(input.variants)
  return card
}

function cleanSteps(steps: number[]): number[] {
  const clean = steps.filter((s) => Number.isFinite(s) && s > 0)
  if (clean.length !== steps.length) throw new Error('Steps must be positive numbers of minutes')
  return clean
}

const view = ({ id, front, back }: StoredCard): CardView => ({ id, front, back })

const record = (card: StoredCard): CardRecord => ({
  ...view(card),
  variants: card.variants,
  deckId: card.deckId,
  deckName: card.deckName,
  tags: card.tags,
  suspended: card.suspended,
  bookmarked: card.bookmarked,
  kind: kindOf(card),
  due: card.due,
  reps: card.reps,
  lapses: lapsesOf(card)
})

/** What an undo puts back: cards, and for a deleted deck also the deck and its subdecks; or what an import did. */
type Snapshot =
  | { cards: CardsSnapshot; decks?: DeckSnapshot[] }
  | { imported: ImportUndo }
  | { folderImport: FolderImport }
  | { settings: Record<string, unknown> }
  | { bookmarks: { id: number; bookmarked: boolean }[] }

/** What importing a file into a folder changed: the decks it imported, and the folder it made, if it made one. */
export interface FolderImport {
  decks: ImportUndo[]
  folder: string | null
  events?: string[]
}

/** What `personalize` keeps: `parameters` is empty when the default parameters predicted the user better. */
interface StoredFit {
  parameters: number[]
  /** How many answers there were to fit on. */
  answers: number
  fittedAt: number
  defaultLoss: number
  fittedLoss: number
}

/** The app's operations, independent of Electrobun so they can be tested. */
export class Service {
  private readonly undoStack = new Map<number, Snapshot>()
  private lastToken = 0
  private fitting = false
  onCalendarChange?: () => void
  /** The plug-in card types (`pluginTypeKey`) that may be asked now; set by the app from the running plug-ins. */
  offeredCardTypes: () => ReadonlySet<string> = () => new Set()

  constructor(
    private readonly store: Store,
    private readonly clock: () => number = Date.now
  ) {}

  // --- decks ---

  /** Every deck in tree order: each deck is followed by its subdecks, siblings sorted by name. */
  decks(): DeckInfo[] {
    const now = this.clock()
    const folders = this.deckFolders()
    const decks = this.store.configuredDecks()
    const children = new Map<number | null, typeof decks>()
    for (const deck of decks) {
      const siblings = children.get(deck.parentId)
      if (siblings) siblings.push(deck)
      else children.set(deck.parentId, [deck])
    }
    const own = this.store.progressByDeck(now)
    const answered = new Map<number, { new: number; review: number }>()
    for (const { deckId, kind, n } of this.store.answeredToday(null, dayStart(now, DEFAULT_CONFIG.rolloverHour))) {
      if (kind !== 'new' && kind !== 'review') continue
      const done = answered.get(deckId) ?? { new: 0, review: 0 }
      done[kind] += n
      answered.set(deckId, done)
    }
    const out: DeckInfo[] = []
    const emptyProgress = { new: 0, learning: 0, young: 0, mature: 0, suspended: 0 }
    const keys = Object.keys(emptyProgress) as (keyof CardProgress)[]
    const visit = (deck: (typeof decks)[number], parentPath: string, depth: number) => {
      const { id, name, parentId, icon, cover, description, dashboard, config } = deck
      const path = parentPath ? parentPath + PATH_SEPARATOR + name : name
      const mine = own.get(id)
      const done = answered.get(id) ?? { new: 0, review: 0 }
      const info: DeckInfo = {
        id, name, parentId, path, depth, icon, cover, description,
        folderPath: parentId === null ? (folders[id] ?? null) : null,
        showQuestionWithAnswer: config.showQuestionWithAnswer,
        dashboard: storedLayout(dashboard),
        progress: mine?.progress ?? { ...emptyProgress },
        counts: mine?.due ?? { new: 0, review: 0, learning: 0 },
        total: mine?.total ?? 0
      }
      out.push(info)
      for (const child of children.get(id) ?? []) {
        const sub = visit(child, path, depth + 1)
        info.total += sub.info.total
        for (const key of keys) info.progress[key] += sub.info.progress[key]
        info.counts.new += sub.info.counts.new
        info.counts.review += sub.info.counts.review
        info.counts.learning += sub.info.counts.learning
        done.new += sub.done.new
        done.review += sub.done.review
      }
      // A parent that cuts a child's reviews has no review room left for new cards either.
      info.counts = limitCounts(info.counts, config, done.new, done.review)
      return { info, done }
    }
    for (const siblings of children.values()) siblings.sort((a, b) => byDeckName.compare(a.name, b.name))
    for (const root of children.get(null) ?? []) visit(root, '', 0)
    return out
  }

  /** Creates a deck, below `parentId` if given. `Semester 1::Math` creates both levels, like in Anki. */
  createDeck(name: string, parentId: number | null = null): DeckInfo {
    const deck = this.guardDuplicate(() => this.store.createPath(cleanName(name), parentId, this.clock()))
    return this.decks().find((d) => d.id === deck.id)!
  }

  renameDeck(id: number, name: string): void {
    if (name.includes(PATH_SEPARATOR)) throw new Error(`Deck names cannot contain "${PATH_SEPARATOR}"`)
    this.guardDuplicate(() => this.store.renameDeck(id, cleanName(name)))
  }

  setDeckLook(id: number, look: DeckLook): void {
    const icon = look.icon?.trim() || null
    if (icon && [...new Intl.Segmenter().segment(icon)].length > 2) throw new Error('Choose a single emoji as icon')
    const description = (look.description ?? '').trim()
    if (description.length > 5000) throw new Error('The description is too long (5000 characters at most)')
    this.store.setDeckLook(id, icon, look.cover || null, description)
  }

  /** Moves a deck with everything in it below another deck, or to the top level. */
  moveDeck(id: number, parentId: number | null): void {
    this.guardDuplicate(() => this.store.moveDeck(id, parentId))
    this.clearDeckFolder(id)
  }

  private deckFolders(): Record<string, string> {
    const stored = this.settings().deckFolders
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {}
    return Object.fromEntries(Object.entries(stored).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
  }

  private clearDeckFolder(id: number): void {
    const folders = this.deckFolders()
    delete folders[id]
    this.setSetting('deckFolders', folders)
  }

  foldersInUse(): string[] {
    const placed = this.deckFolders()
    const deckFolders = this.store.listDecks().flatMap((deck) => placed[deck.id] ?? [])
    return [...deckFolders, ...Object.keys(readSpaces(this.settings().spaces))]
  }

  /** Put a deck and its subdecks in a shared notes folder, or back at the top level. */
  moveDeckToFolder(id: number, folder: string | null, notes: readonly NoteEntry[]): void {
    const deck = this.decks().find((d) => d.id === id)
    if (!deck) throw new Error('That deck does not exist')
    const target = folder?.trim() ? folder : null
    if (target !== null && !findFolder(notes, target)) throw new Error('Choose a folder')
    this.moveDeck(id, null)
    const folders = this.deckFolders()
    if (target !== null) folders[id] = target
    this.setSetting('deckFolders', folders)
  }

  // TODO(remove after v0.4): the move from subdecks to folders below runs once per install; drop it, with
  // `SubdeckMigrationProgress`, its call in index.ts and the window's overlay, once every install had a release with it.

  /** Whether any deck has subdecks, which `foldersFromSubdecks` turns into folders. */
  hasSubdecks(): boolean {
    return this.store.hasSubdecks()
  }

  /**
   * There are no subdecks any more: each deck with subdecks becomes a folder in the notes folder (inside the folder
   * it was filed in, else at the top), its subdecks become decks in that folder (a subdeck with subdecks a folder
   * inside), and its own cards stay in it as the deck "Default (<name>)" there, with their history and options. A
   * name that is taken gets the old parent's name added, like "Deadlocks (Operating systems)". The folders are made
   * first, then the decks change in one transaction. Returns how many decks became folders.
   */
  async foldersFromSubdecks(
    notes: { tree(): NoteEntry[]; createFolder(parent: string, name: string): string },
    progress: (p: SubdeckMigrationProgress) => void = () => {}
  ): Promise<number> {
    const decks = this.store.listDecks()
    const own = this.store.ownCardCounts()
    const childrenOf = (id: number): DeckRow[] => decks.filter((d) => d.parentId === id)
    const grouping = (deck: DeckRow): boolean => childrenOf(deck.id).length > 0
    const tops = decks.filter((d) => d.parentId === null && grouping(d))
    const total = decks.filter(grouping).length
    const taken = new Set(decks.filter((d) => d.parentId === null && !grouping(d)).map((d) => d.name.toLowerCase()))
    const placed = this.deckFolders()
    const freeName = (name: string, parent: string): string => {
      let candidate = taken.has(name.toLowerCase()) ? `${name} (${parent})` : name
      for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${name} (${parent} ${n})`
      taken.add(candidate.toLowerCase())
      return candidate
    }
    // the folders by their path in lower case, read once: a name that differs only in case is the same folder
    const folders = new Map<string, string>()
    const index = (entries: readonly NoteEntry[]): void => {
      for (const e of entries) {
        if (e.kind !== 'folder') continue
        folders.set(e.path.toLowerCase(), e.path)
        index(e.children)
      }
    }
    index(notes.tree())
    const folderFor = (parent: string, deckName: string): string => {
      const name = folderName(deckName)
      const existing = folders.get((parent ? `${parent}/${name}` : name).toLowerCase())
      if (existing) return existing
      const made = notes.createFolder(parent, name)
      folders.set(made.toLowerCase(), made)
      return made
    }

    // the renames that make room come first: a subdeck moving to the top may take the name of a deck that is converted later
    const renames: (() => void)[] = []
    const changes: (() => void)[] = []
    let converted = 0
    const convert = async (deck: DeckRow, parent: string): Promise<void> => {
      const folder = folderFor(parent, deck.name)
      progress({ phase: 'folders', done: ++converted, total })
      // let the window draw the progress between folders
      await new Promise((resolve) => setTimeout(resolve, 0))
      renames.push(() => this.store.renameDeck(deck.id, `${deck.name} (moving ${deck.id})`))
      if (own.get(deck.id)) {
        const name = freeName(`Default (${deck.name})`, deck.name)
        placed[deck.id] = folder
        changes.push(() => {
          this.store.renameDeck(deck.id, name)
          this.store.moveDeck(deck.id, null)
        })
      }
      for (const child of childrenOf(deck.id)) {
        if (grouping(child)) {
          await convert(child, folder)
          continue
        }
        const name = freeName(child.name, deck.name)
        placed[child.id] = folder
        changes.push(() => {
          if (name !== child.name) this.store.renameDeck(child.id, name)
          this.store.moveDeck(child.id, null)
        })
      }
      if (!own.get(deck.id)) {
        delete placed[deck.id]
        changes.push(() => this.store.deleteDeck(deck.id))
      }
    }
    for (const deck of tops) await convert(deck, placed[deck.id] ?? '')
    progress({ phase: 'decks', done: 0, total: 1 })
    this.store.transaction(() => {
      for (const rename of renames) rename()
      for (const change of changes) change()
      this.setSetting('deckFolders', placed)
    })
    progress({ phase: 'done', done: 1, total: 1 })
    return converted
  }

  /** The daily limits of folders and spaces by folder path; only those that limit something. */
  private folderLimits(): Record<string, FolderOptions> {
    const stored = this.settings().folderLimits
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {}
    const limit = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null)
    const entries = Object.entries(stored).map(([path, o]): [string, FolderOptions] => {
      const options = (o ?? {}) as Partial<Record<keyof FolderOptions, unknown>>
      return [path, { newPerDay: limit(options.newPerDay), reviewsPerDay: limit(options.reviewsPerDay) }]
    })
    return Object.fromEntries(entries.filter(([, o]) => o.newPerDay !== null || o.reviewsPerDay !== null))
  }

  getFolderOptions(path: string): FolderOptions {
    return this.folderLimits()[path] ?? { newPerDay: null, reviewsPerDay: null }
  }

  setFolderOptions(path: string, options: FolderOptions): void {
    if (!path) throw new Error('Choose a folder')
    for (const [label, value] of [['New cards/day', options.newPerDay], ['Reviews/day', options.reviewsPerDay]] as const) {
      if (value !== null && (!Number.isInteger(value) || value < 0)) throw new Error(`${label} must be a whole number, 0 or more, or empty for no limit`)
    }
    const limits = this.folderLimits()
    if (options.newPerDay === null && options.reviewsPerDay === null) delete limits[path]
    else limits[path] = { newPerDay: options.newPerDay, reviewsPerDay: options.reviewsPerDay }
    this.setSetting('folderLimits', limits)
  }

  /** Keep deck placements and folder limits attached when a notes folder is moved, renamed or trashed. */
  relocateDeckFolders(from: string, to: string | null): void {
    const limits = this.folderLimits()
    this.setSetting(
      'folderLimits',
      Object.fromEntries(Object.entries(limits).flatMap(([path, o]) => (!isWithin(path, from) ? [[path, o]] : to === null ? [] : [[movedPath(path, from, to), o]])))
    )
    const folders = this.deckFolders()
    const spaces = readSharedSpaces(this.settings()[SHARED_SPACES_SETTING])
    for (const [id, path] of Object.entries(folders)) {
      if (!isWithin(path, from)) continue
      const space = sharedWith(spaces, path)
      if (to === null && space) folders[id] = isWithin(space.path, from) ? path : space.path
      else if (to === null) delete folders[id]
      else folders[id] = movedPath(path, from, to)
    }
    this.setSetting('deckFolders', folders)
    if (to === null || !spaces.some((mount) => isWithin(mount.path, from))) return
    this.setSetting(SHARED_SPACES_SETTING, Object.fromEntries(relocateSharedSpaces(spaces, from, to).map(({ doc, path }) => [doc, path])))
  }

  checkRename(path: string): void {
    if (isPrivateFolder(readSharedSpaces(this.settings()[SHARED_SPACES_SETTING]), path)) throw new Error('The folder “Only for me” of a shared space keeps its name.')
  }

  checkFolderMove(path: string, folder: string): void {
    if (movesIntoShared(readSharedSpaces(this.settings()[SHARED_SPACES_SETTING]), path, folder)) throw new Error('A shared space cannot be inside another shared space.')
  }

  spaceThatWouldGet(path: string, folder: string): string | null {
    return sharedByMove(readSharedSpaces(this.settings()[SHARED_SPACES_SETTING]), path, folder)?.path ?? null
  }

  folderOfDeck(id: number): string | null {
    const decks = new Map(this.decks().map((deck) => [deck.id, deck]))
    let deck = decks.get(id)
    while (deck?.parentId != null) deck = decks.get(deck.parentId)
    return deck ? (this.deckFolders()[deck.id] ?? null) : null
  }

  /** Keeps the PDF references in cards pointing at a PDF or folder that was moved or renamed. */
  relocatePdfRefs(from: string, to: string): void {
    this.store.rewritePdfRefFields((html) => relinkPdfCardRefs(html, (path) => movedPath(path, from, to)))
  }

  /** Points the PDF references in the cards an import added at where the PDFs are here; cards that were here keep theirs. */
  relocateImportedPdfRefs(done: FolderImport, moved: (path: string) => string): void {
    this.store.rewritePdfRefFields((html) => relinkPdfCardRefs(html, moved), new Set(done.decks.flatMap((undo) => undo.addedCards)))
  }

  /** Deletes the deck with its subdecks and cards; returns a token for `undoChange`. */
  deleteDeck(id: number): number {
    const snapshot = this.store.deckSnapshot(id)
    this.store.deleteDeck(id)
    return this.remember(snapshot)
  }

  getDeckOptions(id: number): DeckOptions {
    const c = this.store.deckConfig(id)
    return {
      newPerDay: c.newPerDay,
      reviewsPerDay: c.reviewsPerDay,
      desiredRetention: c.desiredRetention,
      learnSteps: c.learnSteps,
      relearnSteps: c.relearnSteps,
      fsrs: c.fsrs,
      showQuestionWithAnswer: c.showQuestionWithAnswer,
      leechAction: c.leechAction
    }
  }

  setDeckOptions(id: number, o: DeckOptions): void {
    if (!Number.isInteger(o.newPerDay) || o.newPerDay < 0) throw new Error('New cards/day must be a whole number, 0 or more')
    if (!Number.isInteger(o.reviewsPerDay) || o.reviewsPerDay < 0)
      throw new Error('Reviews/day must be a whole number, 0 or more')
    if (!(o.desiredRetention >= 0.7 && o.desiredRetention <= 0.99))
      throw new Error('Desired retention must be between 70% and 99%')
    this.store.setDeckConfig(id, {
      newPerDay: o.newPerDay,
      reviewsPerDay: o.reviewsPerDay,
      desiredRetention: o.desiredRetention,
      learnSteps: cleanSteps(o.learnSteps),
      relearnSteps: cleanSteps(o.relearnSteps),
      fsrs: o.fsrs,
      showQuestionWithAnswer: o.showQuestionWithAnswer !== false,
      leechAction: o.leechAction === 'suspend' ? 'suspend' : 'tag'
    })
  }

  private guardDuplicate<T>(fn: () => T): T {
    try {
      return fn()
    } catch (e) {
      if (e instanceof Error && 'code' in e && e.code === 'SQLITE_CONSTRAINT_UNIQUE')
        throw new Error('A deck with that name already exists here', { cause: e })
      throw e
    }
  }

  // --- cards ---

  addCard(input: CardInput): CardView {
    return view(this.store.addCard(cleanCard(input), this.clock()))
  }

  updateCard(id: number, input: CardInput): void {
    // a card moved to a deck that does not exist would drop out of every list
    if (!this.store.deckExists(input.deckId)) throw new Error('That deck does not exist')
    this.store.updateCard(id, cleanCard(input))
  }

  /**
   * Changes many cards at once, e.g. an AI assistant adding card types to a deck. Each card is checked on its own:
   * the ones that are fine are saved, together, as one change that `undoChange` takes back with its token (null when
   * none was saved); the others are reported with what is wrong. Left-out fields stay as they are.
   */
  updateCards(changes: CardChange[]): { updated: number[]; failed: { id: number; error: string }[]; token: number | null } {
    const ready: { id: number; input: CardInput }[] = []
    const failed: { id: number; error: string }[] = []
    const seen = new Set<number>()
    for (const change of changes) {
      try {
        if (seen.has(change.id)) throw new Error('This card is changed twice in the list')
        seen.add(change.id)
        const card = this.store.getCard(change.id)
        if (!card) throw new Error(`There is no card ${change.id}`)
        const deckId = change.deckId ?? card.deckId
        if (!this.store.deckExists(deckId)) throw new Error('That deck does not exist')
        const input = cleanCard({
          deckId,
          front: change.front ?? card.front,
          back: change.back ?? card.back,
          tags: change.tags ?? card.tags,
          variants: change.variants
        })
        ready.push({ id: change.id, input })
      } catch (e) {
        failed.push({ id: change.id, error: e instanceof Error ? e.message : String(e) })
      }
    }
    if (!ready.length) return { updated: [], failed, token: null }
    const token = this.undoable(
      ready.map((r) => r.id),
      () => this.store.transaction(() => ready.forEach((r) => this.store.updateCard(r.id, r.input)))
    )
    return { updated: ready.map((r) => r.id), failed, token }
  }

  /**
   * Adds and removes tags on cards, keeping their other tags, as one change `undoChange` takes back. Returns how many
   * cards changed, and the token (null when none did).
   */
  tagCards(ids: number[], add: string[], remove: string[]): { changed: number; token: number | null } {
    const adding = tagList(normalizeTags(add.join(' ')))
    const removing = new Set(tagList(normalizeTags(remove.join(' '))).map((t) => t.toLowerCase()))
    const changes = ids.flatMap((id) => {
      const card = this.store.getCard(id)
      if (!card) throw new Error(`There is no card ${id}`)
      const kept = tagList(card.tags).filter((t) => !removing.has(t.toLowerCase()))
      const tags = normalizeTags([...kept, ...adding.filter((t) => !kept.some((k) => k.toLowerCase() === t.toLowerCase()))].join(' '))
      return tags === card.tags ? [] : [{ card, tags }]
    })
    if (!changes.length) return { changed: 0, token: null }
    const token = this.undoable(
      changes.map((c) => c.card.id),
      () =>
        this.store.transaction(() =>
          changes.forEach(({ card, tags }) => this.store.updateCard(card.id, { deckId: card.deckId, front: card.front, back: card.back, tags }))
        )
    )
    return { changed: changes.length, token }
  }

  /** A card's answers since it was last reset, oldest first. */
  cardHistory(id: number): { rating: Rating; at: number }[] {
    this.getCard(id)
    return (this.store.reviewHistories(id).get(id) ?? []).map(({ rating, at }) => ({ rating, at }))
  }

  /** The cards forgotten most often in a deck (with subdecks) or all decks: most lapses first, leeches included. */
  problemCards(deckId: number | null, limit = 20): CardRecord[] {
    return this.store
      .cardsForExport(deckId)
      .map(record)
      .filter((c) => c.lapses > 0 || /(^|\s)leech(\s|$)/i.test(c.tags))
      .sort((a, b) => b.lapses - a.lapses || a.id - b.id)
      .slice(0, Math.min(Math.max(Math.trunc(limit) || 20, 1), 200))
  }

  /** The cards most like a card or a text, in a deck (with subdecks) or all decks, by their words. */
  similarCards(
    query: { cardId: number } | { text: string },
    deckId: number | null,
    limit = 10
  ): (CardRecord & { similarity: number })[] {
    const cards = this.store.cardsForExport(deckId)
    const own = 'cardId' in query ? this.getCard(query.cardId) : null
    const text = own ? `${own.front} ${own.back}` : (query as { text: string }).text
    if (!text.trim()) throw new Error('Give a card or a text to compare with')
    const found = similarCards(cards, text, { limit: Math.min(Math.max(Math.trunc(limit) || 10, 1), 50), exclude: own?.id })
    const byId = new Map(cards.map((c) => [c.id, c]))
    return found.map(({ id, similarity }) => ({ ...record(byId.get(id)!), similarity }))
  }

  /** Pairs of cards in a deck (with subdecks) or all decks that say almost the same, most alike first. */
  async duplicateCards(deckId: number | null, minSimilarity = 0.8, limit = 50): Promise<{ a: CardRecord; b: CardRecord; similarity: number }[]> {
    const cards = this.store.cardsForExport(deckId)
    const byId = new Map(cards.map((c) => [c.id, c]))
    const pairs = await duplicatePairsAsync(cards, {
      minSimilarity: Math.min(Math.max(minSimilarity, 0.3), 1),
      limit: Math.min(Math.max(Math.trunc(limit) || 50, 1), 200)
    })
    return pairs.map(
      ({ a, b, similarity }) => ({ a: record(byId.get(a)!), b: record(byId.get(b)!), similarity })
    )
  }

  /** Replaces a card's variants, e.g. after Claude made them for a card just added. */
  setCardVariants(id: number, variants: Variant[]): void {
    const card = this.getCard(id)
    this.store.updateCard(id, { deckId: card.deckId, front: card.front, back: card.back, tags: card.tags, variants: parseVariants(variants) })
  }

  /**
   * Adds types to the ones the card has now, e.g. AI's that arrive while the card is edited elsewhere: what was
   * changed or removed meanwhile stays so. Types it has already are not added again. Returns the card's types, or
   * null when the card is gone.
   */
  addCardVariants(id: number, variants: Variant[]): Variant[] | null {
    const card = this.store.getCard(id)
    if (!card) return null
    const all = parseVariants(joinVariants(card.variants, parseVariants(variants)))
    this.store.updateCard(id, { deckId: card.deckId, front: card.front, back: card.back, tags: card.tags, variants: all })
    return all
  }

  // Deleting, suspending, bookmarking and resetting return a token that `undoChange` takes to put the cards back.

  deleteCards(ids: number[]): number {
    return this.undoable(ids, () => this.store.deleteCards(ids))
  }

  setSuspended(ids: number[], suspended: boolean): number {
    return this.undoable(ids, () => this.store.setSuspended(ids, suspended))
  }

  /** False when the card is gone, e.g. deleted while a plug-in decided the outcome of its answer. */
  suspendIfPresent(cardId: number): boolean {
    if (!this.store.getCard(cardId)) return false
    this.setSuspended([cardId], true)
    return true
  }

  /** Its undo puts back only the bookmarks: the cards are answered and edited while bookmarked. */
  setBookmarked(ids: number[], bookmarked: boolean): number {
    const before = ids.flatMap((id) => {
      const card = this.store.getCard(id)
      return card ? [{ id, bookmarked: card.bookmarked }] : []
    })
    const token = this.remember({ bookmarks: before })
    this.store.setBookmarked(ids, bookmarked)
    return token
  }

  resetCards(ids: number[]): number {
    return this.undoable(ids, () => {
      for (const id of ids) this.store.resetCard(id, this.clock())
    })
  }

  /** Undoes a change to cards, or deleting a deck. */
  moveCards(ids: number[], deckId: number): number {
    if (!this.store.listDecks().some((d) => d.id === deckId)) throw new Error('That deck does not exist')
    return this.undoable(ids, () => this.store.moveCards(ids, deckId))
  }

  /**
   * "Forget": every card of the deck and its subdecks starts again as a new card, as in Anki.
   * The review history stays, for the statistics. Returns a token for `undoChange` (null without cards).
   */
  forgetDeck(deckId: number): number | null {
    const ids = this.store.cardIds(deckId)
    return ids.length ? this.resetCards(ids) : null
  }

  /** Keeps what these settings are now, for `undoChange` to put back (a setting that was not there comes back as null). */
  rememberSettings(keys: readonly string[]): number {
    const now = this.settings()
    return this.remember({ settings: Object.fromEntries(keys.map((key) => [key, now[key] ?? null])) })
  }

  canUndo(token: number): boolean {
    return this.undoStack.has(token)
  }

  rememberedSettings(token: number): string[] | null {
    const snapshot = this.undoStack.get(token)
    return snapshot && 'settings' in snapshot ? Object.keys(snapshot.settings) : null
  }

  /** Returns how many cards could not go back to their deck, because it was deleted meanwhile. */
  undoChange(token: number): { relocated: number } {
    const snapshot = this.undoStack.get(token)
    if (!snapshot) throw new Error('This change can no longer be undone')
    let relocated = 0
    if ('settings' in snapshot) for (const [key, value] of Object.entries(snapshot.settings)) this.setSetting(key, value)
    else if ('bookmarks' in snapshot) for (const { id, bookmarked } of snapshot.bookmarks) this.store.setBookmarked([id], bookmarked)
    else if ('imported' in snapshot) this.store.undoImport(snapshot.imported)
    else if ('folderImport' in snapshot) this.undoFolderImport(snapshot.folderImport)
    else if (snapshot.decks) this.guardDuplicate(() => this.store.restoreDecks(snapshot.decks!, snapshot.cards))
    else relocated = this.store.restoreCards(snapshot.cards)
    this.undoStack.delete(token)
    return { relocated }
  }

  private undoable(ids: number[], change: () => void): number {
    const token = this.remember({ cards: this.store.snapshot(ids) })
    change()
    return token
  }

  private remember(snapshot: Snapshot): number {
    const token = ++this.lastToken
    this.undoStack.set(token, snapshot)
    // the last changes are enough to undo from a toast
    if (this.undoStack.size > UNDO_LIMIT) this.undoStack.delete(this.undoStack.keys().next().value!)
    return token
  }

  getCard(id: number): CardRecord {
    const card = this.store.getCard(id)
    if (!card) throw new Error(`There is no card ${id}`)
    return record(card)
  }

  /**
   * Adds cards to the deck at `deckPath` (e.g. "Semester 1::Math"), creating its levels if needed.
   * Cards that are there already (same deck, front and back) are skipped.
   */
  addCards(deckPath: string, cards: { front: string; back: string; tags?: string; variants?: Variant[] }[]): ImportResult {
    if (!deckPath.trim()) throw new Error('Name a deck')
    const rows = cards.map((c) => cleanCard({ deckId: 0, front: c.front, back: c.back, tags: c.tags ?? '', variants: c.variants }))
    return { ...this.store.importCards(rows.map((r) => ({ ...r, deck: deckPath })), 0, this.clock()), skipped: 0 }
  }

  /** A page of the cards of a deck and its subdecks (or of all decks), oldest first, with the total. */
  listCards(deckId: number | null, offset: number, limit: number): { total: number; cards: CardRecord[] } {
    const total = deckId === null ? this.store.cardStatRows(null).length : this.store.cardCount(deckId)
    const n = Math.min(Math.max(Math.trunc(limit) || SEARCH_LIMIT, 1), SEARCH_MAX)
    const start = Math.max(Math.trunc(offset) || 0, 0)
    return { total, cards: this.store.search('', deckId, n, start, true).map(record) }
  }

  /** Every card of the decks and their subdecks, in creation order, for printing. */
  printCards(deckIds: number | readonly number[]): CardRecord[] {
    return this.store.cardsForExport(deckIds).map(record)
  }

  /** The newest cards matching `query`, at most `limit`. */
  searchCards(query: string, deckId: number | readonly number[] | null, limit = SEARCH_LIMIT): CardRecord[] {
    const n = Math.min(Math.max(Math.trunc(limit) || SEARCH_LIMIT, 1), SEARCH_MAX)
    return this.store.search(query, deckId, n).map(record)
  }

  sameFront(front: string, deckId: number, exceptId: number | null): CardRecord | null {
    const key = frontKey(front)
    const same = key && this.store.cardsForExport(deckId).find((card) => card.id !== exceptId && frontKey(card.front) === key)
    return same ? record(same) : null
  }

  // --- studying ---

  /**
   * The decks studied last, newest first: the decks studying was started in (a parent deck stands for its
   * subdecks), then, for answers from before that was recorded, the decks of the cards answered.
   */
  recentDecks(limit = 6): number[] {
    const decks = this.store.listDecks()
    const parentOf = new Map(decks.map((d) => [d.id, d.parentId]))
    const within = (id: number, ancestor: number): boolean => {
      for (let d: number | null | undefined = id; d != null; d = parentOf.get(d)) if (d === ancestor) return true
      return false
    }
    const started = ((this.settings()[RECENT_SETTING] as { id: number; at: number }[] | undefined) ?? []).filter((r) => parentOf.has(r.id))
    const answered = this.store.recentlyReviewedDecks(limit * 3).filter((r) => !started.some((s) => within(r.deckId, s.id)))
    return [...started, ...answered.map((r) => ({ id: r.deckId, at: r.at }))]
      .sort((a, b) => b.at - a.at)
      .map((r) => r.id)
      .filter((id, i, all) => all.indexOf(id) === i)
      .slice(0, limit)
  }

  /** Remembers that studying started in this deck, for `recentDecks`. */
  private noteStudied(deckId: number, now: number): void {
    const list = (this.settings()[RECENT_SETTING] as { id: number; at: number }[] | undefined) ?? []
    // once a minute is enough: study() runs for every card
    if (list[0]?.id === deckId && now - list[0].at < 60_000) return
    this.setSetting(RECENT_SETTING, [{ id: deckId, at: now }, ...list.filter((r) => r.id !== deckId)].slice(0, 20))
  }

  private storedFit(): StoredFit | null {
    const fit = this.settings()[FIT_SETTING] as Partial<StoredFit> | null | undefined
    const parameters = fit?.parameters
    if (!Array.isArray(parameters) || !parameters.every((value) => Number.isFinite(value))) return null
    if (parameters.length !== 0 && parameters.length !== 21) return null
    return { parameters, answers: Number(fit?.answers) || 0, fittedAt: 0, defaultLoss: 0, fittedLoss: 0, ...fit }
  }

  private fitEnabled(): boolean {
    return this.settings()[FIT_ENABLED_SETTING] !== false
  }

  /** The deck's options as scheduling uses them: FSRS runs on the parameters fitted to the user, unless the deck has its own. */
  private schedulingConfig(deckId: number): DeckConfig {
    const config = this.store.deckConfig(deckId)
    if (!config.fsrs || config.fsrsParams.length > 0 || !this.fitEnabled()) return config
    return { ...config, fsrsParams: this.storedFit()?.parameters ?? [] }
  }

  /**
   * The card as FSRS should see it. A card studied without FSRS, here or in another app, has no memory state,
   * and FSRS would schedule it like a new card: a card known for months would come back in two days.
   */
  private remembered(card: StoredCard, config: DeckConfig): StoredCard {
    if (!lacksMemoryState(card.state, config)) return card
    const history = this.store.reviewHistories(card.id).get(card.id) ?? []
    return { ...card, state: withMemoryState(card.state, memoryStateFromHistory(card.state, history, config)) }
  }

  /** Whether FSRS is fitted to the user's answers, and how the last fit went (Settings). */
  fsrsFit(): FsrsFitStatus {
    const last = this.storedFit()
    return {
      enabled: this.fitEnabled(),
      last: last && { answers: last.answers, fittedAt: last.fittedAt, used: last.parameters.length > 0 }
    }
  }

  /** Turns fitting on or off; off, every deck without its own parameters uses the default ones. */
  setFsrsFitEnabled(enabled: boolean): FsrsFitStatus {
    if (enabled !== this.fitEnabled()) {
      this.store.setSetting(FIT_ENABLED_SETTING, enabled)
      this.refreshMemoryStates()
    }
    return this.fsrsFit()
  }

  /** Forgets the fit: the default parameters are used until the next fit, which starts over from all answers. */
  resetFsrsFit(): FsrsFitStatus {
    if (this.storedFit()) {
      this.store.setSetting(FIT_SETTING, null)
      this.refreshMemoryStates()
    }
    return this.fsrsFit()
  }

  /**
   * Fits FSRS to how the user remembers, from all their answers, when enough answers came in since the last
   * fit. The fitted parameters are used only when they predict cards kept out of the fit clearly better than the
   * default parameters do; then every card's memory state is worked out again with them (due dates stay). Runs
   * in small steps with `pause` between them. Returns whether the parameters changed.
   */
  async personalize(pause: () => Promise<void> = () => new Promise((resolve) => setImmediate(resolve))): Promise<boolean> {
    if (this.fitting || !this.fitEnabled()) return false
    const last = this.storedFit()
    // a count first: on most checks there are too few new answers, and the whole review log need not be read
    const enough = last ? last.answers * REFIT_GROWTH : MIN_REVIEWS
    if (this.store.answerCount() < enough) return false
    const complete = [...this.store.reviewHistories().entries()].filter(([, history]) => history[0].kindBefore === 'new')
    const answers = complete.reduce((n, [, history]) => n + history.length, 0)
    if (answers < enough) return false

    const newestFirst = complete.sort(([, a], [, b]) => b.at(-1)!.at - a.at(-1)!.at)
    const chosen: [number, PastAnswer[]][] = []
    for (let n = 0, i = 0; i < newestFirst.length && n < MAX_FIT_ANSWERS; n += newestFirst[i++][1].length) chosen.push(newestFirst[i])
    // days are counted as scheduling counts them: from each deck's own rollover hour
    const deckOf = this.store.studiedCardDecks()
    const rollover = new Map<number, number>()
    const rolloverHour = (cardId: number): number => {
      const deckId = deckOf.get(cardId)
      // a card without a deck here cannot be (its answers come from the cards' table), but it must not stop the fit
      if (deckId === undefined) return DEFAULT_CONFIG.rolloverHour
      if (!rollover.has(deckId)) rollover.set(deckId, this.store.deckConfig(deckId).rolloverHour)
      return rollover.get(deckId)!
    }

    this.fitting = true
    try {
      const fit = await fitParameters(
        chosen.map(([id, history]) => reviewItems(history, rolloverHour(id))!),
        pause
      )
      if (!fit) return false
      const parameters = fit.fittedLoss < fit.defaultLoss * (1 - MIN_GAIN) ? fit.parameters : []
      const stored: StoredFit = { parameters, answers, fittedAt: this.clock(), defaultLoss: fit.defaultLoss, fittedLoss: fit.fittedLoss }
      this.store.setSetting(FIT_SETTING, stored)
      if (parameters.length === 0 && (last?.parameters.length ?? 0) === 0) return false
      this.refreshMemoryStates()
      return true
    } finally {
      this.fitting = false
    }
  }

  /** Works out the memory state of every FSRS card again from its answers; a card without its full history keeps its own. */
  private refreshMemoryStates(): void {
    const histories = this.store.reviewHistories()
    const configs = new Map<number, DeckConfig>()
    const changed: { id: number; state: StoredCard['state'] }[] = []
    for (const { id, deckId, state } of this.store.studiedCardStates()) {
      if (!configs.has(deckId)) configs.set(deckId, this.schedulingConfig(deckId))
      const config = configs.get(deckId)!
      const history = histories.get(id)
      if (!config.fsrs || history?.[0].kindBefore !== 'new') continue
      changed.push({ id, state: withMemoryState(state, memoryStateFromHistory(state, history, config)) })
    }
    this.store.setCardStates(changed)
  }

  /**
   * The next card and what is left, of one deck or of several (a folder or a space). With several, their counts
   * add up, and the next card is the first learning card that is due, else the first review, else the first new
   * card, deck by deck in the order given; each deck keeps its own daily limits.
   */
  study(deckId: number | readonly number[], folder?: string): StudySession {
    if (typeof deckId === 'number') return this.studyDeck(deckId, true)
    if (deckId.length === 0) return { item: null, counts: { new: 0, learning: 0, review: 0 }, nextLearningAt: null, showQuestionWithAnswer: true }
    return this.studyDecks(deckId, folder === undefined ? null : this.limitsOver(deckId)) ?? this.studyEach(deckId)
  }

  /** The limits of the folders that hold one of the decks; null when none does. */
  private limitsOver(ids: readonly number[]): Record<string, FolderOptions> | null {
    const placed = this.deckFolders()
    const folders = ids.flatMap((id) => placed[id] ?? [])
    const over = Object.entries(this.folderLimits()).filter(([limited]) => folders.some((folder) => isWithin(folder, limited)))
    return over.length ? Object.fromEntries(over) : null
  }

  /** When a folder's day starts: one hour for every folder, so the window and studying count the same answers. */
  private folderDayStart(): number {
    return dayStart(this.clock(), DEFAULT_CONFIG.rolloverHour)
  }

  /** What the daily limits of the folders leave for today, from what was answered in them since `todayStart`. */
  private folderRoom(limits: Record<string, FolderOptions>, tree: ReturnType<Store['deckTree']>, todayStart: number): Record<string, FolderRoom> {
    const placed = this.deckFolders()
    const topOf = (id: number): number => {
      let top = id
      for (let up = tree.parentOf.get(top); up != null; up = tree.parentOf.get(top)) top = up
      return top
    }
    const answered = this.store.answeredToday(null, todayStart).flatMap(({ deckId, kind, n }): FolderAnswers[] => {
      const folder = placed[topOf(deckId)]
      return folder === undefined || (kind !== 'new' && kind !== 'review') ? [] : [{ folder, new: kind === 'new' ? n : 0, review: kind === 'review' ? n : 0 }]
    })
    return folderRooms(limits, answered)
  }

  /** What the daily limits of the folders leave for today, for the window to show the counts of a folder as studying has them. */
  folderRooms(): Record<string, FolderRoom> {
    const limits = this.folderLimits()
    if (Object.keys(limits).length === 0) return {}
    return this.folderRoom(limits, this.store.deckTree(), this.folderDayStart())
  }

  /** What the decks may offer today within the daily limits of the folders they are filed in. */
  private withinFolderLimits(ids: readonly number[], counts: readonly Counts[], rooms: Record<string, FolderRoom>): ReturnType<typeof allocateFolderLimits> {
    const placed = this.deckFolders()
    const demands = ids.map((id, i) => ({ id, folder: placed[id] ?? null, review: counts[i].review, new: counts[i].new }))
    return allocateFolderLimits(demands, rooms)
  }

  /**
   * Many decks with one read of the decks and of their cards, and the card to show worked out once: the same as
   * `studyEach`, which asks for every deck on its own and takes a quarter of a second for eighteen decks, on every
   * answer. Null when the decks do not share the hour the day starts at, which only `studyEach` handles.
   */
  private studyDecks(ids: readonly number[], limits: Record<string, FolderOptions> | null): StudySession | null {
    const now = this.clock()
    const configs = ids.map((id) => this.schedulingConfig(id))
    // with folder limits, the decks are counted on one day: the first deck's
    if (!limits && new Set(configs.map((c) => c.rolloverHour)).size > 1) return null
    const todayStart = dayStart(now, configs[0].rolloverHour)
    const tree = this.store.deckTree()
    const scope = [...new Set(ids.flatMap((id) => tree.subtree(id)))]
    const data = this.store.queueData(JSON.stringify(scope), now, todayStart)
    // the counts of all decks come from the one read; a card is only looked for in the decks that can have one
    const queues = ids.map((id, i) => ({ id, config: configs[i], counts: this.store.studyQueue(id, now, todayStart, tree, data).counts }))
    const folderCut = limits ? this.withinFolderLimits(ids, queues.map((q) => q.counts), this.folderRoom(limits, tree, this.folderDayStart())) : null
    if (folderCut) for (const q of queues) q.counts = { ...q.counts, ...folderCut.allowed.get(q.id) }
    const kindOf = (card: StoredCard): 'new' | 'review' | 'learning' => (card.state.kind === 'new' ? 'new' : card.state.kind === 'review' ? 'review' : 'learning')
    let pick: { id: number; config: DeckConfig; card: StoredCard | null } = { id: ids[0], config: configs[0], card: null }
    search: for (const queue of ['learning', 'review', 'new'] as const) {
      for (const q of queues) {
        if (q.counts[queue] === 0) continue
        const card = this.store.studyQueue(q.id, now, todayStart, tree, undefined, folderCut ? { review: q.counts.review > 0, new: q.counts.new > 0 } : undefined).card
        if (card && kindOf(card) === queue) {
          pick = { id: q.id, config: q.config, card }
          break search
        }
      }
    }
    if (pick.card) this.noteStudied(pick.card.deckId, now)
    return {
      item: pick.card ? this.studyItem(pick.card, pick.id, pick.config, now) : null,
      counts: queues.reduce((sum, q) => ({ new: sum.new + q.counts.new, learning: sum.learning + q.counts.learning, review: sum.review + q.counts.review }), {
        new: 0,
        learning: 0,
        review: 0
      }),
      nextLearningAt: this.store.nextLearningAtIn(scope, now),
      showQuestionWithAnswer: pick.config.showQuestionWithAnswer,
      ...(folderCut?.limitedBy.length && { limitedBy: folderCut.limitedBy })
    }
  }

  private studyEach(deckId: readonly number[]): StudySession {
    const sessions = deckId.map((id) => this.studyDeck(id, false))
    const pick = (['learning', 'review', 'new'] as const).map((queue) => sessions.find((s) => s.item?.queue === queue)).find(Boolean) ?? sessions[0]
    const next = sessions.map((s) => s.nextLearningAt).filter((t): t is number => t !== null)
    const chosen = pick.item ? this.store.getCard(pick.item.card.id)?.deckId : undefined
    if (chosen !== undefined) this.noteStudied(chosen, this.clock())
    return {
      item: pick.item,
      counts: sessions.reduce((sum, s) => ({ new: sum.new + s.counts.new, learning: sum.learning + s.counts.learning, review: sum.review + s.counts.review }), {
        new: 0,
        learning: 0,
        review: 0
      }),
      nextLearningAt: next.length ? Math.min(...next) : null,
      showQuestionWithAnswer: pick.showQuestionWithAnswer
    }
  }

  /** The card to study as the window shows it, with the intervals of the four answers. */
  private studyItem(card: StoredCard, studied: number, config: DeckConfig, now: number): NonNullable<StudySession['item']> {
    // answer() schedules with the options of the card's own deck, which may be a subdeck of the one studied:
    // the intervals shown must come from the same options
    const own = card.deckId === studied ? config : this.schedulingConfig(card.deckId)
    const states = schedulingStates(this.remembered(card, own), now, own)
    const label = (key: keyof typeof states): string => describeInterval(states[key], now, own)
    return {
      card: view(card),
      intervals: [label('again'), label('hard'), label('good'), label('easy')],
      bookmarked: card.bookmarked,
      queue: card.state.kind === 'new' ? 'new' : card.state.kind === 'review' ? 'review' : 'learning',
      presentation: presentationFor(card, readCardTypeSettings(this.settings()[CARD_TYPE_SETTING]), this.offeredCardTypes())
    }
  }

  private studyDeck(deckId: number, remember: boolean): StudySession {
    const now = this.clock()
    if (remember) this.noteStudied(deckId, now)
    const config = this.schedulingConfig(deckId)
    const todayStart = dayStart(now, config.rolloverHour)
    const { counts, card } = this.store.studyQueue(deckId, now, todayStart)
    return {
      item: card ? this.studyItem(card, deckId, config, now) : null,
      counts,
      nextLearningAt: this.store.nextLearningAt(deckId, now),
      showQuestionWithAnswer: config.showQuestionWithAnswer
    }
  }

  /**
   * `takenMs` is how long the answer took; like Anki, at most a minute counts. Returns whether the card just
   * became a leech: forgotten as often as the leech threshold (8, then every 4 more lapses), as in Anki.
   */
  answer(cardId: number, rating: Rating, takenMs = 0): AnswerResult {
    const now = this.clock()
    const card = this.store.getCard(cardId)
    if (!card) throw new Error(`card ${cardId} not found`)
    const config = this.schedulingConfig(card.deckId)
    const next = schedulingStates(this.remembered(card, config), now, config)[RATING_KEYS[rating]]
    const taken = Math.min(Math.max(Math.round(takenMs) || 0, 0), MAX_ANSWER_MS)
    const review = next.kind === 'relearning' ? next.review : next.kind === 'review' ? next : null
    const leech = rating === 1 && review !== null && review.leeched
    const reviewId = this.store.saveAnswer(card, rating, next, dueAt(next, now, config), now, taken, leech ? config.leechAction : null)
    return { reviewId, leech, suspended: leech && config.leechAction === 'suspend' }
  }

  /** Moves the due date of an answered card, for what a plug-in decided about the outcome. */
  adjustDue(cardId: number, due: number): void {
    this.getCard(cardId)
    this.store.adjustDue(cardId, due)
  }

  /** The cards of a deck (with subdecks) or all decks, for export. */
  cardsForExport(deckId: number | null): CardRecord[] {
    return this.store.cardsForExport(deckId).map(record)
  }

  /** Adds cards read from a file of another format, e.g. by a plug-in. */
  importRows(rows: readonly ImportRow[], deckId: number): ImportResult {
    this.knownDeck(deckId)
    return { ...this.store.importCards(rows, deckId, this.clock()), skipped: 0 }
  }

  /** When the card would be due next for each answer (Again, Hard, Good, Easy), with its own deck's options. */
  cardIntervals(cardId: number): [string, string, string, string] {
    const now = this.clock()
    const card = this.store.getCard(cardId)
    if (!card) throw new Error(`card ${cardId} not found`)
    const config = this.store.deckConfig(card.deckId)
    const states = schedulingStates(card, now, config)
    const label = (key: keyof typeof states): string => describeInterval(states[key], now, config)
    return [label('again'), label('hard'), label('good'), label('easy')]
  }

  undo(reviewId?: number): boolean {
    return reviewId === undefined ? this.store.undoLast() : this.store.undoAnswer(reviewId)
  }

  stats(deckId: GraphScope): Stats {
    const now = this.clock()
    const { rolloverHour } = DEFAULT_CONFIG
    const since = dayStart(now, rolloverHour) - 30 * 86_400_000
    return computeStats(
      this.store.cardStatRows(deckId),
      this.store.reviewStatRows(deckId, since),
      now,
      rolloverHour
    )
  }

  heatmap(deckId: GraphScope): Heatmap {
    return computeHeatmap(this.store.heatmapRows(deckId), this.clock(), DEFAULT_CONFIG.rolloverHour)
  }

  /** Which cards of the deck (with its subdecks), or of all decks, are alike, and the topics they form. */
  cardGraph(deckId: GraphScope, options: Partial<GraphOptions> = {}): CardGraph {
    return buildCardGraph(this.store.cardsForExport(deckId), options)
  }

  /**
   * The graph of these cards, by their words or by embeddings from a plug-in. It pauses now and then, so the main
   * process keeps answering the window while thousands of cards are compared.
   */
  buildGraph(cards: readonly GraphDocument[], options: Partial<GraphOptions> = {}, embeddings?: Embeddings, signal?: AbortSignal): Promise<CardGraph> {
    return buildCardGraphAsync(cards, options, embeddings, undefined, true, signal)
  }

  /**
   * The graph as the window shows it: its topics keep the ids (and so the colors) they had the last time this graph
   * (deck and method) was shown, with where they lay then in each view.
   */
  rememberGraph(deckId: GraphScope, graph: CardGraph & { method: string; notice: string | null }, folder?: string): CardGraphResult {
    const noteScope = graph.nodes.some((node) => node.kind === 'note') ? folder : undefined
    const key = memoryKey(deckId, graph.method, noteScope)
    // decks deleted since are forgotten here (not when deleting: that can be undone)
    this.store.pruneGraphMemory()
    const previous = this.store.graphMemory(key) ?? (noteScope === undefined ? null : this.store.graphMemory(memoryKey(deckId, graph.method)))
    const kept = keepTopicIds(graph, previous)
    this.store.setGraphMemory(key, kept.memory)
    return { ...kept.graph, noteScope, positions: kept.memory.positions }
  }

  /** Remembers where the window laid out the topics in one of its views, for the next time this graph is shown in it. */
  saveGraphPositions(deckId: GraphScope, method: string, view: string, positions: GraphPositions, noteScope?: string): void {
    if (!isViewId(view)) return
    const key = memoryKey(deckId, method, noteScope)
    const memory = this.store.graphMemory(key)
    if (memory) this.store.setGraphMemory(key, { ...memory, positions: { ...memory.positions, [view]: positions } })
  }

  cardStrengths(deckId: GraphScope): Record<number, number | null> {
    const now = this.clock()
    // each deck's own FSRS parameters
    const models = new Map<number, FSRS>()
    const modelOf = (deck: number): FSRS => {
      let model = models.get(deck)
      if (!model) {
        model = new FSRS(this.store.deckConfig(deck).fsrsParams)
        models.set(deck, model)
      }
      return model
    }
    return Object.fromEntries(
      this.store.cardsForExport(deckId).map((card) => [card.id, cardStrength(card.state, card.lastReview, now, modelOf(card.deckId))])
    )
  }

  recentAnswers(deckId: GraphScope): Record<number, number> {
    const since = this.clock() - RECENT_DAYS * DAY
    return Object.fromEntries(
      this.store
        .cardsForExport(deckId)
        .filter((card) => card.lastReview !== null && card.lastReview >= since)
        .map((card) => [card.id, card.lastReview!])
    )
  }

  /** The ids of all cards, e.g. to forget the embeddings of cards that are gone. */
  allCardIds(): number[] {
    return this.store.allCardIds()
  }

  /** The cards of the graph, e.g. to embed them with a plug-in. */
  graphCards(deckId: GraphScope): GraphCard[] {
    return this.store.cardsForExport(deckId).map(({ id, deckId, front, back, tags }) => ({ id, deckId, front, back, tags }))
  }

  // --- settings ---

  knownDeck(deckId: number | null | undefined): number | null {
    if (deckId === null || deckId === undefined) return null
    if (!this.store.deckExists(deckId)) throw new Error(`There is no deck ${deckId}`)
    return deckId
  }

  knownCards(ids: readonly number[]): number[] {
    const wanted = [...new Set(ids)]
    const missing = wanted.filter((id) => !this.store.getCard(id))
    if (missing.length) throw new Error(`There ${missing.length === 1 ? 'is no card' : 'are no cards'} ${missing.join(', ')}; nothing was changed`)
    return wanted
  }

  settings(): Record<string, unknown> {
    return this.store.settings()
  }

  setting(key: string): unknown {
    return this.store.setting(key)
  }

  setSetting(key: string, value: unknown): void {
    if (!/^[a-z][a-zA-Z]*$/.test(key)) throw new Error(`invalid setting ${key}`)
    this.store.setSetting(key, value)
    if (key === CALENDAR_SETTING) this.onCalendarChange?.()
  }

  // --- import / export ---

  importText(text: string, deckId: number): ImportResult {
    this.knownDeck(deckId)
    const { cards, skipped } = cardsFromRows(parseCsv(text))
    return { ...this.store.importCards(cards, deckId, this.clock()), skipped }
  }

  /** The deck with its subdecks, or the chosen cards of it, as a deck file (see deckFile.ts). */
  packDeck(media: MediaFiles, deckId: number, options: DeckFileOptions, app: string): DeckFile {
    return packDeck(this.store, media, deckId, options, app, this.clock())
  }

  /** Imports a deck file; the result's token takes the whole import back with `undoChange`. */
  async importDeckFile(
    media: MediaFiles,
    file: DeckFile,
    choices: DeckFileChoices,
    onProgress?: (progress: ImportProgress) => void
  ): Promise<DeckFileResult> {
    if (choices.parentId != null && !this.decks().some((d) => d.id === choices.parentId)) throw new Error('That deck does not exist')
    const { result, undo } = await applyImport(this.store, media, file, choices, this.clock(), onProgress)
    return { ...result, undoToken: this.remember({ imported: undo }) }
  }

  /**
   * Imports a deck file into a folder (null for the top level), as a part of `done`. A deck that was here before stays in
   * the folder it is in (`stayed`).
   */
  async importDeckInto(
    media: MediaFiles,
    file: DeckFile,
    folder: string | null,
    notes: () => readonly NoteEntry[],
    done: FolderImport
  ): Promise<{ deckId: number; added: number; stayed: boolean }> {
    const { result, undo } = await applyImport(this.store, media, file, { progress: true, deleteRemoved: [], takeTheirs: [] }, this.clock())
    done.decks.push(undo)
    const stayed = !undo.addedDecks.includes(result.deckId)
    if (!stayed) this.moveDeckToFolder(result.deckId, folder, notes())
    return { deckId: result.deckId, added: result.added, stayed }
  }

  /** Keeps what an import into a folder changed; the token takes all of it back with `undoChange`. */
  rememberFolderImport(done: FolderImport): number {
    return this.remember({ folderImport: done })
  }

  /** Takes back the decks of an import into a folder, where they were filed, and the spaces of the folder it made. */
  undoFolderImport(done: FolderImport): void {
    this.store.transaction(() => {
      for (const undo of [...done.decks].reverse()) this.store.undoImport(undo)
      const left = new Set(this.store.listDecks().map((d) => d.id))
      const folders = this.deckFolders()
      for (const id of done.decks.flatMap((undo) => undo.addedDecks)) if (!left.has(id)) delete folders[id]
      this.setSetting('deckFolders', folders)
      if (done.folder !== null) this.setSetting('spaces', relocateSpaces(readSpaces(this.settings().spaces), done.folder, null))
      if (done.events?.length) {
        const stored = this.settings()[CALENDAR_SETTING]
        if (Array.isArray(stored)) this.setSetting(CALENDAR_SETTING, stored.filter((e: { id?: unknown }) => !done.events!.includes(e?.id as string)))
      }
    })
  }

  /** All tags of the cards of a deck (with subdecks) or of all decks with how many cards have each, the most used first. */
  tagCounts(deckId: number | null): [string, number][] {
    const counts = new Map<string, number>()
    for (const card of this.store.cardsForExport(deckId)) for (const tag of card.tags.split(/[\s,;]+/).filter(Boolean)) counts.set(tag, (counts.get(tag) ?? 0) + 1)
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  }

  exportText(deckId: number | null): { text: string; count: number } {
    const cards = this.store.cardsForExport(deckId)
    // the card types (shared/cardTypes.ts) only when there are some, so other apps get the plain four columns
    const types = cards.some((c) => c.variants.length > 0)
    const rows = [
      ['front', 'back', 'tags', 'deck', ...(types ? ['types'] : [])],
      ...cards.map((c) => [c.front, c.back, c.tags, c.deckName, ...(types ? [variantsCell(c.variants)] : [])])
    ]
    return { text: toCsv(rows), count: cards.length }
  }
}

export type { ExportResult }
