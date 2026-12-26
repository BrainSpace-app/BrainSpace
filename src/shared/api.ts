import type { AppleRequest, AppleResult } from './appleCalendar'
import type { Heatmap, Stats } from '../main/stats'
import type { DataChange } from './dataChange'
import type { McpConfig, McpStatus } from './mcpTools'
import type { NoteBacklink, NoteDates, NoteEntry, NoteMatch } from './notes'
import type { PdfAnnotation, PdfAnnotationInput, PdfAnnotationPatch, PdfFile, PdfMatch } from './pdfs'
import type { SharedSpacesApi } from './sharedSpaces'
import type { LiveNotesApi } from './liveNotes'
import type { SpaceActivityApi } from './spaceActivity'
import type { SyncCardVersion, SyncConnect, SyncConnected, SyncIdentities, SyncInspect, SyncInvitation, SyncPerson, SyncPlace, SyncPresence, SyncRole, SyncServerInfo, SyncSession, SyncShare, SyncStatus, SyncStorage, SyncTarget } from './sync'
import type { PluginBackgroundGroup } from './pluginBackgrounds'
import type { PluginThemeGroup } from './pluginThemes'
import type { InstallPreview, InstallResult, PluginInfo, PluginNotice, PluginUiSource } from './plugins'
import { youTubePlayerPath, type YouTubeVideo } from './links'
import type { Rating } from './scheduler'
import type { Presentation, TypedJudgement, Variant, VariantType } from './cardTypes'
import type { WindowAction } from './shortcuts'

import type { ImportedIntoFolder } from './spaceFile'
export type { Heatmap, Stats }

let mediaBase = ''
export const setMediaBase = (base: string): void => {
  mediaBase = base
}
export const mediaUrl = (name: string): string => `${mediaBase}/${encodeURIComponent(name)}`
/** An image in the notes folder, by its path there. */
export const noteFileUrl = (path: string): string => `${mediaBase}/notes/${path.split('/').map(encodeURIComponent).join('/')}`
/** A PDF in the notes / spaces folder, by its path there. */
export const pdfFileUrl = (path: string): string => `${mediaBase}/pdfs/${path.split('/').map(encodeURIComponent).join('/')}`

/**
 * The player page is loaded from the host name `localhost`, not from 127.0.0.1: YouTube sends the page's origin on as the
 * embedder, and for some videos it refuses an IP address ("This video is unavailable") while it accepts `localhost`.
 * It is the same server (bound to 127.0.0.1), the same port and the same token path.
 */
export const youTubePlayerUrl = (video: YouTubeVideo): string => `${mediaBase.replace('//127.0.0.1:', '//localhost:')}/${youTubePlayerPath(video)}`

export type CardKind = 'new' | 'learning' | 'review' | 'relearning'

export interface Counts {
  new: number
  learning: number
  review: number
}

/** A deck. Decks nest: studying, browsing or exporting a deck includes its subdecks. */
export interface DeckInfo {
  id: number
  /** The deck's own name, e.g. "Analysis". */
  name: string
  parentId: number | null
  /** Organizational folder in the notes tree; independent of the study deck hierarchy. */
  folderPath?: string | null
  /** Anki-style full name, e.g. "Semester 1::Math::Analysis". */
  path: string
  /** 0 for top-level decks. */
  depth: number
  /** The deck's option: keep the question in view when the answer shows. */
  showQuestionWithAnswer: boolean
  /** An emoji shown next to the name. */
  icon: string | null
  /** Media file name of the dashboard's background image. */
  cover: string | null
  /** What the deck is about, shown on its dashboard; '' for none. */
  description: string
  /** The deck's own dashboard layout (see DashboardSection.tsx), or null for the default one. */
  dashboard: unknown
  /** All cards of the deck and its subdecks, by how well they are known. */
  progress: CardProgress
  /** What is left to study today in the deck and its subdecks, after the deck's daily limits. */
  counts: Counts
  /** Cards in the deck and its subdecks. */
  total: number
}

export interface CardProgress {
  new: number
  learning: number
  /** Review cards with an interval under 21 days. */
  young: number
  mature: number
  suspended: number
}

export interface DeckLook {
  icon: string | null
  cover: string | null
  /** What the deck is about; plain text, line breaks kept. */
  description: string
}

export interface DeckOptions {
  newPerDay: number
  reviewsPerDay: number
  desiredRetention: number
  /** Learning steps in minutes. */
  learnSteps: number[]
  relearnSteps: number[]
  /** FSRS when true, the classic SM-2 ease-factor algorithm when false. */
  fsrs: boolean
  /** Show the question above the answer once it is revealed; otherwise only the answer. */
  showQuestionWithAnswer: boolean
  /** A leech (forgotten 8 times, then every 4 more) is tagged "leech"; "suspend" also takes it out of studying. */
  leechAction: 'tag' | 'suspend'
}

/** The daily limits of a folder or a space: all the decks in it, subfolders too, together. Null: no limit. */
export interface FolderOptions {
  newPerDay: number | null
  reviewsPerDay: number | null
}

export interface CardView {
  id: number
  front: string
  back: string
}

export interface CardRecord extends CardView {
  /** Other ways to ask the card while studying (shared/cardTypes.ts). */
  variants: Variant[]
  deckId: number
  deckName: string
  tags: string
  suspended: boolean
  /** Marked by the learner to come back to; does not change the schedule. */
  bookmarked: boolean
  kind: CardKind
  /** Epoch ms. */
  due: number
  reps: number
  lapses: number
}

export type CardGraphNode = {
  key: string
  label: string
  topic: number | null
} & (
  | { kind: 'card'; id: number; deckId: number }
  | { kind: 'note'; path: string; name: string; hash: string }
)

export interface CardGraphEdge {
  source: string
  target: string
  similarity: number
}

/** A group of similar cards and notes, named by the words that set it apart from the other topics. */
export interface CardGraphTopic {
  /** The same as the last time the graph was shown, for a topic of mostly the same cards (main/graphMemory.ts). */
  id: number
  words: string[]
  size: number
  /** The group of topics it belongs to, or null when it is in none with other topics. */
  group: number | null
}

/** Topics linked to each other a lot, the level above them: named like a topic, apart from the other groups. */
export interface CardGraphGroup {
  /** The same as the last time the graph was shown, as far as its topics are (main/graphMemory.ts). */
  id: number
  words: string[]
  /** Total cards and notes. */
  size: number
  /** Its topics, at least two. */
  topics: number
}

/** Which cards are alike, and the topics and groups of topics they form. */
export interface CardGraph {
  nodes: CardGraphNode[]
  edges: CardGraphEdge[]
  topics: CardGraphTopic[]
  groups: CardGraphGroup[]
}

/** The card graph as the window gets it: with the method that made it, and why it is not the one asked for. */
export interface CardGraphResult extends CardGraph {
  noteScope?: string
  method: string
  /** Set when the chosen method failed and the graph fell back to words (TF-IDF). */
  notice: string | null
  /** Where the window last laid out the topics, in each of its views: it starts from there (empty the first time). */
  positions: GraphPlaces
}

/** How large the card graph's topics are: how finely it splits the cards. */
export type TopicSize = 'large' | 'medium' | 'small'

/** What the window asks of the card graph besides the deck and method. */
export interface GraphRequest {
  showNotes?: boolean
  folder?: string
  topicSize?: TopicSize
  /** Words to leave out, e.g. course names (the user's list): not in names, nor in comparing by words. */
  ignoredWords?: string[]
}

/** Topic id → the place of its disc in the card graph's layout. */
export type GraphPositions = Record<string, [number, number]>

/** by view id (renderer/src/graph/registry.ts) */
export type GraphPlaces = Record<string, GraphPositions>

/** A way to compare cards: by words (built in), or a plug-in's, e.g. by meaning with Sentence-BERT. */
/** The card graph's built-in method, comparing cards by their words (src/main/graphMethods.ts). */
export const WORDS_METHOD = 'tfidf'

export interface GraphMethod {
  /** "tfidf", or "<plug-in id>/<method id>". */
  id: string
  label: string
  /** Whether using it downloads nothing first. */
  ready: boolean
  /** What getting it ready downloads, in bytes. */
  download: number
}

/** Sent while the card graph is made with a plug-in: first getting its model, then embedding the cards. */
export interface GraphProgress {
  phase: 'model' | 'cards'
  done: number
  total: number
}

export interface CardInput {
  deckId: number
  front: string
  back: string
  tags: string
  /** Checked when saved. Left out when updating: the card keeps its variants. */
  variants?: Variant[]
}

export interface StudyItem {
  card: CardView
  bookmarked: boolean
  /** Next interval for each button, e.g. "10m", "1d". Order: Again, Hard, Good, Easy. */
  intervals: [string, string, string, string]
  /** Which of the three counts the card is from. */
  queue: keyof Counts
  /** How the card is shown this time: chosen at random among the basic card and its enabled variants. */
  presentation: Presentation
}

/** How FSRS is fitted to the user's answers, for Settings. */
export interface FsrsFitStatus {
  /** Off: the default parameters are used, and no fit runs. */
  enabled: boolean
  /** The last fit, or null before there were enough answers for one. */
  last: {
    /** How many answers it was fitted to. */
    answers: number
    /** Epoch ms. */
    fittedAt: number
    /** False when the default parameters predicted the user's answers as well, so they are still used. */
    used: boolean
  } | null
}

/** What a card graph shows: a deck with its subdecks, several decks (a space), or all decks (null). */
export type GraphScope = number | readonly number[] | null

export interface AnswerResult {
  reviewId: number
  leech: boolean
  suspended: boolean
}

export interface StudySession {
  item: StudyItem | null
  counts: Counts
  /** Epoch ms when the next learning card becomes due, if any. */
  nextLearningAt: number | null
  /** The studied deck's option: keep the question in view when the answer shows. */
  showQuestionWithAnswer: boolean
  /** The folders whose daily limits left out cards that the decks would have offered. */
  limitedBy?: string[]
}

export interface ImportResult {
  added: number
  /** Cards that were there already, never studied, and got their progress from the package. */
  updated: number
  duplicates: number
  skipped: number
  decksCreated: number
  /** Images of a plug-in's import that were not stored (wrong type, too large, too many, not base64). */
  imagesSkipped?: number
}

/** Sent while an Anki package is imported. `done` stops it; the import has then finished or failed. */
/** How far the move from subdecks to folders is: making the folders, then moving the decks. TODO(remove after v0.4) */
export interface SubdeckMigrationProgress {
  phase: 'folders' | 'decks' | 'done'
  done: number
  total: number
}

export interface ImportProgress {
  phase: 'reading' | 'images' | 'cards' | 'done'
  done: number
  total: number
}

/** Where a study sheet goes: a PDF at this path, or the browser, where it is printed (no PDF maker here). */
export type PrintTarget = { pdf: string } | { browser: true }

/** A printed study sheet: a PDF, or a page opened in the browser to print there. */
export interface PrintResult {
  path: string
  pdf: boolean
}

/** How to write a deck file (.bsdeck). */
export interface DeckFileOptions {
  /** Include the scheduling state, review history and suspension of the cards. */
  progress: boolean
  /** Who made the deck, shown when it is imported; empty for none. */
  author?: string
  /** Only these cards of the deck (no subdecks): sharing single cards. */
  cardIds?: number[]
}

/** The deck file the options would make. */
export interface DeckFileInfo {
  /** Its size. */
  bytes: number
  decks: number
  cards: number
  images: number
}

/** What importing a deck file would do. */
export interface DeckFilePlan {
  /** The deck was imported before: this is an update of it. */
  update: boolean
  /** The top deck here, when this is an update. */
  deckId: number | null
  decks: { add: number; update: number }
  /** `unchanged`: the same content as here, or changed only here (the receiver's edits stay). */
  cards: { add: number; update: number; unchanged: number }
  /** Cards that came with an earlier version of the deck and are not in this one. */
  removed: { id: number; front: string }[]
  /** Cards changed both here and by the sharer: the import keeps the version here unless told otherwise. */
  conflicts: { uid: string; mine: { front: string; back: string }; theirs: { front: string; back: string } }[]
  /** Cards whose progress from the file could be taken over: new ones, and ones never studied here. */
  progress: number
}

/** An opened deck file, before importing it. */
export interface DeckFilePreview {
  /** Identifies the file for `importDeckFile`. */
  token: number
  fileName: string
  name: string
  icon: string | null
  description: string
  author: string | null
  /** Epoch ms. */
  exportedAt: number
  decks: number
  cards: number
  /** The file includes the sharer's learning progress. */
  progress: boolean
  /** The background image of the top deck. */
  cover: { name: string; data: Uint8Array } | null
  /** What the file holds that this version does not know (it is from a newer BrainSpace); it is skipped. */
  skipped: string[]
  plan: DeckFilePlan
}

/** The user's choices for importing a deck file. */
export interface DeckFileChoices {
  /** Take over the progress from the file, where there is none here. */
  progress: boolean
  /** Removed cards (`DeckFilePlan.removed`) to delete. */
  deleteRemoved: number[]
  /** Conflicting cards to take the sharer's version of. */
  takeTheirs: string[]
  /** The deck to put a new deck in; none for the top level. A deck imported before stays where it is. */
  parentId?: number | null
}

export interface DeckFileResult {
  /** The top deck, here. */
  deckId: number
  decksAdded: number
  decksUpdated: number
  added: number
  updated: number
  removed: number
  /** Cards that took over their progress from the file. */
  progress: number
  images: number
  /** For `undoChange`: takes the whole import back. */
  undoToken: number
}

export interface ExportResult {
  count: number
  path: string
}

/** What a click in the application menu asks the UI to do. */
export type MenuCommand =
  | 'addCards'
  | 'newDeck'
  | 'importApkg'
  | 'importCsv'
  | 'exportDeck'
  | 'exportAll'
  | 'importDeckFile'
  | 'exportDeckFile'
  | 'shareDeck'
  | 'print'
  | 'backup'
  | 'settings'
  | 'toggleSidebar'
  | 'allDecks'
  | 'allSpaces'
  | 'back'
  | 'forward'
  | 'search'
  | 'study'
  | 'help'

/** The main process's API, as `window.api` in the window (see bridge.ts and handlers.ts). */
/** An app on this computer: where it is, and its name as shown. */
export interface AppInfo {
  path: string
  name: string
  /** Its icon as a data URL, where the system gives one (macOS). */
  icon?: string
}

export interface BrainSpaceApi extends SharedSpacesApi, SpaceActivityApi, LiveNotesApi {
  /** Where card images are served, see `mediaUrl`. */
  mediaBase(): Promise<string>
  /** Puts text on the clipboard (the window's own clipboard API is not available to it). */
  copyText(text: string): Promise<void>
  /** Opens a web or mail link in the system's browser or mail app. */
  openExternal(url: string): Promise<void>
  /** Compares the app's version with the latest release's; null when up to date, when the update can wait, or when the check could not be made. */
  checkForUpdate(): Promise<UpdateInfo | null>
  /** Shows the study reminder as a system notification now, to see that notifications reach the user. */
  testReminder(): Promise<void>
  /** Says with a system notification that the reminder is on; on macOS the first one asks for permission. */
  confirmReminder(time: string): Promise<void>
  /** Tells the plug-ins something that happened in the window: `deck.opened`, `folder.opened` or `study.ended` (shared/plugins.ts). Throws for any other name or a bad payload. */
  appEvent(name: string, payload: unknown): Promise<void>
  /** The running app's version, and the git commit of the source when started with `pnpm dev` (otherwise null). */
  appInfo(): Promise<VersionInfo>
  decks(): Promise<DeckInfo[]>
  /** The ids of the decks studied last, newest first. */
  recentDecks(): Promise<number[]>
  /** `parentId` null creates a top-level deck. A name like "A::B" creates both levels. */
  createDeck(name: string, parentId: number | null): Promise<DeckInfo>
  renameDeck(id: number, name: string): Promise<void>
  moveDeck(id: number, parentId: number | null): Promise<void>
  moveDeckToFolder(id: number, folder: string | null): Promise<void>
  /** Icon and dashboard background image (a file name from `saveImage`). */
  setDeckLook(id: number, look: DeckLook): Promise<void>
  /** Deletes the deck with its subdecks and cards. Returns a token for `undoChange`. */
  deleteDeck(id: number): Promise<number>
  getDeckOptions(id: number): Promise<DeckOptions>
  setDeckOptions(id: number, options: DeckOptions): Promise<void>

  addCard(input: CardInput): Promise<CardView>
  updateCard(id: number, input: CardInput): Promise<void>
  // These return a token for `undoChange`.
  deleteCards(ids: number[]): Promise<number>
  setSuspended(ids: number[], suspended: boolean): Promise<number>
  setBookmarked(ids: number[], bookmarked: boolean): Promise<number>
  /** Make a card new again; its review history is kept. */
  resetCards(ids: number[]): Promise<number>
  moveCards(ids: number[], deckId: number): Promise<number>
  /** Makes every card of the deck and its subdecks new again; null when it has no cards. */
  forgetDeck(deckId: number): Promise<number | null>
  /** Undoes a change to cards, or deleting a deck: puts everything back as it was. */
  /** `relocated`: cards that could not go back to their deck, because it was deleted meanwhile; they stay or go elsewhere. */
  undoChange(token: number): Promise<{ relocated: number }>
  /** The newest matches first; `limit` defaults to 200. */
  searchCards(query: string, deckId: number | readonly number[] | null, limit?: number): Promise<CardRecord[]>
  sameFront(front: string, deckId: number, exceptId: number | null): Promise<CardRecord | null>
  /** Every card of the deck and its subdecks, oldest first. */
  printCards(deckIds: number | readonly number[]): Promise<CardRecord[]>
  /** Store an image in the media folder. Returns the file name to use in `<img src="...">`. */
  saveImage(name: string, data: Uint8Array): Promise<string>
  /** Convert a HEIC/HEIF photo to JPEG (macOS only). */
  convertHeic(name: string, data: Uint8Array): Promise<{ name: string; data: Uint8Array }>

  /** One deck, or several together (a folder or a space). */
  /** `folder`: the folder or space the decks are studied from; its daily limits (and those around it) apply. */
  study(deckId: number | readonly number[], folder?: string): Promise<StudySession>
  getFolderOptions(path: string): Promise<FolderOptions>
  /** What the daily limits of the folders leave for today, by folder path; folders without limits are left out. */
  getFolderRooms(): Promise<Record<string, { new: number | null; review: number | null }>>
  setFolderOptions(path: string, options: FolderOptions): Promise<void>
  /** `takenMs`: time from showing the card to answering it. */
  /** Tells whether the card just became a leech, and was suspended for it (a deck option). */
  answer(cardId: number, rating: Rating, takenMs: number): Promise<AnswerResult>
  undo(reviewId?: number): Promise<boolean>

  stats(deckId: GraphScope): Promise<Stats>
  /** Every study day, for the dashboard heatmap. */
  heatmap(deckId: GraphScope): Promise<Heatmap>
  /**
   * Which cards of the deck (with subdecks) or of all decks are alike, and the topics they form, compared with a
   * method from `cardGraphMethods` (words by default). A plug-in method may download its model first, which the
   * window asks about before; `onGraphProgress` tells how far it is.
   */
  /** `deckId`: a deck, the decks of a space (a list), or all decks (null). */
  cardGraph(deckId: GraphScope, method?: string, request?: GraphRequest): Promise<CardGraphResult>
  /** Remembers where the topics lie in a view, for the next time this graph (deck and method) is shown in it. */
  saveGraphPositions(deckId: GraphScope, method: string, view: string, positions: GraphPositions, noteScope?: string): Promise<void>
  /** The ways to compare cards: words, and those of installed plug-ins. */
  cardGraphMethods(): Promise<GraphMethod[]>
  /** One card, e.g. to edit it from the card graph. */
  getCard(id: number): Promise<CardRecord>
  /** When the card would be due next for each answer (Again, Hard, Good, Easy), e.g. "10m" or "4d". */
  cardIntervals(id: number): Promise<[string, string, string, string]>
  /** By card id: the probability of recalling it now, null for a card not studied yet. */
  cardStrengths(deckId: GraphScope): Promise<Record<number, number | null>>
  /** By card id: when each card answered in the last three days was last answered. */
  recentAnswers(deckId: GraphScope): Promise<Record<number, number>>

  /** Whether FSRS is fitted to the user's answers, and how the last fit went. */
  fsrsFit(): Promise<FsrsFitStatus>
  /** Off: every deck without its own FSRS parameters uses the default ones. */
  setFsrsFitEnabled(enabled: boolean): Promise<FsrsFitStatus>
  /** Forgets the fit: the default parameters are used until the next fit. */
  resetFsrsFit(): Promise<FsrsFitStatus>

  appleCalendar(request: AppleRequest): Promise<AppleResult>

  /** App-wide settings stored in the database, e.g. `appearance` and `dashboard`. */
  settings(): Promise<Record<string, unknown>>
  setSetting(key: string, value: unknown): Promise<void>

  /**
   * Each of these opens a native file dialog and resolves to null when cancelled. Exports ask for the folder
   * to save in (there is no native save dialog), save there under a new name, and show the file.
   */
  importApkg(): Promise<ImportResult | null>
  importCsv(deckId: number): Promise<ImportResult | null>
  exportCsv(deckId: number | null): Promise<ExportResult | null>
  backup(): Promise<string | null>
  /** The deck file the options would make, for its size, before saving it. */
  deckFileInfo(deckId: number, options: DeckFileOptions): Promise<DeckFileInfo>
  /** Saves the deck with its subdecks (or the chosen cards) as a deck file (.bsdeck). */
  exportDeckFile(deckId: number, options: DeckFileOptions): Promise<ExportResult | null>
  /**
   * Asks for a file, or with `fromFinder` takes the one opened in Finder (null when there is none). A deck file
   * comes back as what importing it would do, and nothing changes yet; an Anki package (.apkg, .colpkg) is imported
   * at once, as with `importApkg`, and its result comes back instead.
   */
  openDeckFile(fromFinder?: boolean): Promise<DeckFilePreview | { anki: ImportResult } | { space: ImportedIntoFolder } | null>
  /** Imports the deck file opened with `openDeckFile`; `onDeckFileProgress` tells how far it is. */
  importDeckFile(token: number, choices: DeckFileChoices): Promise<DeckFileResult>
  /**
   * Asks where to save a study sheet's PDF (null when cancelled). Without a way to make PDFs (no Chromium browser
   * on Linux), the sheet will open in the browser instead.
   */
  printTarget(name: string): Promise<PrintTarget | null>
  /**
   * Prints a study sheet (a whole HTML page) with `footer` and the page numbers at the bottom of each page into
   * the PDF and opens it: with WebKit on macOS (native/pdf), with Edge or Chrome on Windows and Linux.
   */
  printSheet(name: string, html: string, footer: string, target: PrintTarget): Promise<PrintResult>
  mcpStatus(): Promise<McpStatus>
  /** Switches the MCP server on or off, or changes its port; it restarts as needed. */
  mcpConfigure(change: Partial<McpConfig>): Promise<McpStatus>
  /** Replaces the token; clients need the new one. */
  mcpNewToken(): Promise<McpStatus>
  syncStatus(): Promise<SyncStatus>
  /** Asks for the folder to sync through and tells what is in it; null when cancelled. */
  syncChooseFolder(): Promise<SyncInspect | null>
  /** Tells what is at a WebDAV address (or in a folder) before connecting. */
  syncInspect(target: SyncTarget): Promise<SyncInspect>
  /** Sets sync up and syncs for the first time. */
  syncConnect(input: SyncConnect): Promise<SyncConnected>
  syncNow(): Promise<SyncStatus>
  syncSetFiles(on: boolean): Promise<SyncStatus>
  syncSendHeldBack(): Promise<SyncStatus>
  /** Sets another sync password on an encrypted target; the recovery key and the other devices keep working. */
  syncChangePassword(place: SyncPlace, password: string): Promise<SyncStatus>
  /** After a start on a device without a keychain: the sync password (or recovery key), and the WebDAV password where it is asked for. */
  syncUnlock(place: SyncPlace, input: { password: string | null; webdavPassword: string | null }): Promise<SyncStatus>
  /** Ends sync on this device; the data here and on the target stays. */
  syncDisconnect(place: SyncPlace): Promise<SyncStatus>
  /** Asks a BrainSpace sync server what it is and how one signs in. */
  syncServerInfo(address: string): Promise<SyncServerInfo>
  /**
   * Shows the server's sign-in page, in a window of the app or in the browser, and waits until the user has signed
   * in. Tells whether the account has synced data already; `syncConnect` then takes the sync password.
   */
  syncSignIn(address: string, how: 'window' | 'browser'): Promise<SyncInspect>
  syncSignInAgain(how: 'window' | 'browser'): Promise<SyncStatus>
  /** Gives up a sign-in that is waiting for the user. */
  syncStopSignIn(): Promise<void>
  /** Who a deck is shared with, and whether it can be shared (top-level decks, with a sync server). */
  syncShareInfo(deckId: number): Promise<SyncShare>
  syncDeckSharedAlone(deckId: number): Promise<boolean>
  /** Finds another user of the server and the short code of their key. */
  syncSharePerson(name: string): Promise<SyncPerson>
  /** `confirmed` is the code of the key the user was shown (SyncPerson.fingerprint). With `invite`, the user is invited first and gets nothing until they accept. */
  syncShare(deckId: number, name: string, role: Exclude<SyncRole, 'owner'>, confirmed: string, invite?: boolean): Promise<SyncShare>
  /** Marks a member of the deck as verified (owner only); `shown` is the code of the key the dialog showed (the member's `fingerprint`). Returns the refreshed share info. */
  syncVerifyMember(deckId: number, name: string, verified: boolean, shown: string | null): Promise<SyncShare>
  /** The versions of a card in a shared deck that the sync recorded, oldest first. */
  syncCardVersions(cardId: number): Promise<SyncCardVersion[]>
  /** When offline changes of two authors to the card were merged, who they were; null otherwise. */
  syncCardConflict(cardId: number): Promise<string | null>
  /** Restores an old version of a card (one of `syncCardVersions`); the restored content is a new change by this device. */
  syncRestoreCardVersion(cardId: number, version: SyncCardVersion): Promise<void>
  /** Tells the deck's other members that this user is editing the card now; never called while studying. */
  syncPresence(cardId: number): Promise<void>
  /** Another member's presence in a shared deck, as it arrives. */
  onSyncPresence(handler: (presence: SyncPresence) => void): () => void
  /** Deletes one update of the deck on the server (the owner only), e.g. one that does not apply for a member. */
  syncDeleteUpdate(deckId: number, seq: number): Promise<void>
  /** Offers the deck to a member with write (owner only); they become its owner when they accept the invitation. */
  syncOfferOwnership(deckId: number, name: string): Promise<SyncShare>
  /** Ends sharing with a user; with the own name, leaves a deck someone else shared. */
  syncUnshare(deckId: number, name: string): Promise<SyncShare>
  /** Finishes a removal whose rekey did not complete (e.g. after a crash); returns the refreshed share info. */
  syncRetryRekey(deckId: number): Promise<SyncShare>
  /** The decks offered to this account on the server, not answered yet. */
  syncInvitations(): Promise<SyncInvitation[]>
  /** Accepts an invitation; the deck comes with the next sync. Returns the rest. */
  syncAcceptInvitation(owner: string, doc: string): Promise<SyncInvitation[]>
  /** Declines an invitation; returns the rest. */
  syncDeclineInvitation(owner: string, doc: string): Promise<SyncInvitation[]>
  /** Blocks a user on the server; returns the blocked names. */
  syncBlockUser(name: string): Promise<string[]>
  /** Lifts a block; returns the blocked names. */
  syncUnblockUser(name: string): Promise<string[]>
  /** The names this account blocked on the server. */
  syncBlocked(): Promise<string[]>
  /** The account's sign-ins on the sync server, the most recently used first. */
  syncSessions(): Promise<SyncSession[]>
  /** Ends one sign-in of the account, e.g. of a lost device; returns the rest. */
  syncEndSession(id: string): Promise<SyncSession[]>
  /** Signs the account out on the server on every device, this one too, and ends the sync with it here. */
  syncSignOutEverywhere(): Promise<SyncStatus>
  /** How the account signs in on the sync server: whether it has a password, and the linked provider identities. */
  syncIdentities(): Promise<SyncIdentities>
  /** Opens the server's link that ties an identity at `provider` to the account; returns the link. */
  syncLinkIdentity(provider: string): Promise<string>
  /** Opens the server's link that unlinks the identity; returns the link. */
  syncUnlinkIdentity(id: string): Promise<string>
  /** Changes the account's password on the server; the other sign-ins end. */
  syncChangeAccountPassword(current: string, password: string): Promise<void>
  /** Opens the server's link that sets a first password for the account; returns the link. */
  syncPasswordLink(): Promise<string>
  /** What the account's own decks hold on the sync server, the total and the quota. */
  syncStorage(): Promise<SyncStorage>
  /** Called when the sync's status changes. Returns the unsubscribe function. */
  onSyncStatus(handler: (status: SyncStatus) => void): () => void
  /** Zoom, reload or developer tools (the last two while developing), for the window's own shortcuts on Linux. */
  windowAction(action: WindowAction): Promise<void>
  /** The folder on disk that holds the Markdown notes. */
  notesFolder(): Promise<string>
  /** Asks for another notes folder and uses it from now on; null when cancelled. */
  chooseNotesFolder(): Promise<string | null>
  /** The files in a notes folder that are not notes, like slides or PDFs. */
  noteFiles(folder: string): Promise<{ path: string; name: string; bytes: number }[]>
  /** Asks for files and copies them into a notes folder; returns their paths. */
  addNoteFiles(folder: string): Promise<string[]>
  /** Writes a file dropped into the window into a notes folder, streamed over the local server; returns its path. */
  saveNoteFile(folder: string, name: string, file: Blob): Promise<string>
  /** Opens a file of the notes folder in the system's app for it. */
  openNoteFile(path: string): Promise<void>
  /** The apps that can open a file or folder of the notes folder, the system's default first; only macOS lists them. */
  noteApps(path: string): Promise<AppInfo[]>
  /** Copies a file or folder of the notes folder to a folder the user chooses and shows it there; null when cancelled. */
  saveNoteCopy(path: string): Promise<string | null>
  /** Opens a file or folder of the notes folder with an app from `noteApps` or `chooseApp`. */
  openNoteWith(path: string, app: string): Promise<void>
  /** Asks for an app to open files with; null when cancelled. */
  chooseApp(): Promise<AppInfo | null>
  /** The system's icons of files of the notes folder as data URLs, by path; only macOS gives them. */
  noteFileIcons(paths: string[]): Promise<Record<string, string>>
  /** The notes folder's folders and `.md` files. */
  noteTree(): Promise<NoteEntry[]>
  notesVersion(): Promise<number | null>
  readNote(path: string): Promise<string>
  /** When the note was made and last changed. */
  noteDates(path: string): Promise<NoteDates>
  /** Saves an existing note; fails when it was moved or deleted meanwhile. */
  writeNote(path: string, text: string, base?: string): Promise<string>
  /** Creates an empty note named `name`.md in `folder` ('' for the top level). Returns its path. */
  createNote(folder: string, name: string): Promise<string>
  /** Creates a folder in `parent`. Returns its path. */
  createNoteFolder(parent: string, name: string): Promise<string>
  /** Renames a note or folder in place; links to it in other notes follow. Returns its new path. */
  renameNote(path: string, name: string): Promise<string>
  /** Moves a note or folder into `folder` ('' for the top level); links follow. Returns its new path. */
  moveNote(path: string, folder: string): Promise<string>
  /** The notes that link to this one. */
  noteBacklinks(path: string): Promise<NoteBacklink[]>
  /** Notes by name and by their text. */
  searchNotes(query: string, folder?: string): Promise<NoteMatch[]>
  /** Keeps an image (base64) beside the note. Returns its address for the note's Markdown. */
  saveNoteImage(path: string, mediaType: string, base64: string): Promise<string>
  /**
   * Moves a note, file or folder to the system's Trash. Returns a token for `restoreNote` where the system says where
   * it went (macOS), else null.
   */
  deleteNote(path: string): Promise<number | null>
  /** Puts what `deleteNote` moved to the Trash back where it was; returns its path. */
  restoreNote(token: number): Promise<string>
  /** Shows a note or folder in Finder (Explorer, the file manager). */
  revealNote(path: string): Promise<void>
  /** All `.pdf` files in the notes / spaces folder (or a subfolder of it). */
  pdfList(folder?: string): Promise<PdfFile[]>
  /** Asks for one or more PDF files and copies them into `folder` ('' for top level). Returns their paths. */
  importPdfs(folder: string): Promise<string[]>
  pdfAnnotations(path: string): Promise<PdfAnnotation[]>
  addPdfAnnotation(path: string, input: PdfAnnotationInput): Promise<PdfAnnotation>
  updatePdfAnnotation(path: string, id: string, patch: PdfAnnotationPatch): Promise<PdfAnnotation>
  deletePdfAnnotation(path: string, id: string): Promise<void>
  restorePdfAnnotation(path: string, annotation: PdfAnnotation): Promise<void>
  searchPdfs(query: string, folder?: string): Promise<PdfMatch[]>
  /** Subscribe to application menu clicks. Returns the unsubscribe function. */
  /** The favorite spaces, for the Spaces menu of the menu bar. */
  /** Saves a folder or a space with its decks, notes, files and page as a .bsspace file the user names; null when cancelled. */
  exportFolder(path: string): Promise<{ path: string; decks: number; notes: number; files: number } | null>
  /** Asks for a deck file, a space file or an Anki package and imports it into a folder ('' for the top level); null when cancelled. */
  importIntoFolder(into: string): Promise<ImportedIntoFolder | null>
  /** Imports a file that was dropped into the window into a folder, sent over the local server. */
  importFileInto(file: Blob, name: string, into: string): Promise<ImportedIntoFolder>
  /** Tells the main process what the window shows, for the MCP tool that tells an assistant where the user is. */
  setCurrentView(view: { kind: string; deckId?: number | null; path?: string }): Promise<void>
  /** Tells the main process which plug-in blocks a space can show, for the MCP tool that lists them. */
  setPluginBlocks(blocks: { pluginId: string; id: string; title: string }[]): Promise<void>
  setMenuSpaces(spaces: { path: string; name: string; favorite?: boolean }[]): Promise<void>
  onMenu(handler: (command: MenuCommand) => void): () => void
  /** Called when data changed outside the window (through MCP). Returns the unsubscribe function. */
  onDataChanged(handler: (change?: DataChange) => void): () => void
  /** An AI assistant changed something through the MCP server (not the study assistant, which shows its own steps). */
  onExternalChange(handler: (change: ExternalChange) => void): () => void
  /** The progress of `importDeckFile`. Returns the unsubscribe function. */
  onDeckFileProgress(handler: (progress: ImportProgress) => void): () => void
  /** Called when a deck file was opened in Finder; `openDeckFile(true)` takes it. Returns the unsubscribe function. */
  onDeckFileOpened(handler: () => void): () => void

  /** Replaces a card's variants (shared/cardTypes.ts), leaving the rest of the card as it is. */
  setCardVariants(id: number, variants: Variant[]): Promise<void>
  /** Adds types to the ones the card has now; its types afterwards, or null when the card is gone. */
  addCardVariants(id: number, variants: Variant[]): Promise<Variant[] | null>
  /** The suggested variants for a card's front and back, of these types (shared/cardTypes.ts), made by a plug-in. */
  suggestVariants(front: string, back: string, types: VariantType[]): Promise<Variant[]>
  /** A plug-in's judgement of a typed answer that is not an exact match. */
  judgeTypedAnswer(question: string, expected: string, given: string): Promise<TypedJudgement>

  /** The installed plug-ins, with where they are in their checks (shared/plugins.ts). */
  plugins(): Promise<PluginInfo[]>
  /** What the window loads for each enabled plug-in that passed the script checks. */
  /** The color themes of the plug-ins that are on (shared/pluginThemes.ts). */
  pluginThemes(): Promise<PluginThemeGroup[]>
  pluginBackgrounds(): Promise<PluginBackgroundGroup[]>
  pluginUiSources(): Promise<PluginUiSource[]>
  /** The text of a file of a plug-in's window module (`PluginUiSource.module` or `styles`). */
  pluginUiFile(id: string, file: string): Promise<string>
  /** The window module of a plug-in loaded and registered (`ok`), or why not; a plug-in that failed is turned off. */
  pluginUiReport(id: string, ok: boolean, error: string | null): Promise<void>
  /** Calls a function of the plug-in's script; throws its error. */
  pluginCall(id: string, name: string, args: unknown[]): Promise<unknown>
  /** The plug-in's settings, without those whose name starts with "_". */
  pluginSettings(id: string): Promise<Record<string, unknown>>
  pluginSetSetting(id: string, key: string, value: unknown): Promise<void>
  /** The user's switch; turning a plug-in on checks it first. */
  pluginSetEnabled(id: string, on: boolean): Promise<void>
  /** Runs the checks again, also for a plug-in that was turned off by them. */
  /** Reads the plug-in's files again and starts it anew (also done by the app when they change). */
  pluginReload(id: string): Promise<void>
  pluginUninstall(id: string, removeData: boolean): Promise<void>
  /** Unpacks a .bsplugin file, chosen in a native dialog, for the user to look at; nothing of it runs. Null when cancelled. */
  pluginStage(): Promise<InstallPreview | null>
  /** The same for a folder. */
  pluginStageFolder(): Promise<InstallPreview | null>
  /** Installs or updates with a staged plug-in; it is checked and turned on, or rolled back. */
  pluginInstall(token: string): Promise<InstallResult>
  /** Removes a staged plug-in the user did not want. */
  pluginDiscardStaged(token: string): Promise<void>
  /** The plug-ins turned off that the user has not been told about yet. */
  pluginNotices(): Promise<PluginNotice[]>
  pluginDismissNotice(id: string): Promise<void>
  /** Imports a file in a plug-in's format into the deck; asks for the file, null when cancelled. */
  importPlugin(pluginId: string, formatId: string, deckId: number): Promise<ImportResult | null>
  /** Exports a deck (null: all cards) in a plug-in's format; null when cancelled. */
  exportPlugin(pluginId: string, formatId: string, deckId: number | null): Promise<ExportResult | null>
  /** The plug-in list or a plug-in's state changed. Returns the unsubscribe function. */
  onPluginsChanged(handler: () => void): () => void
  /** A menu item of a plug-in was chosen in the application menu. Returns the unsubscribe function. */
  onPluginMenuItem(handler: (item: { pluginId: string; itemId: string }) => void): () => void
  /** A plug-in was turned off, with why. Returns the unsubscribe function. */
  onPluginNotice(handler: (notice: PluginNotice) => void): () => void
  /** What a plug-in's script told the window (`backend.emit`). Returns the unsubscribe function. */
  onPluginMessage(handler: (message: { id: string; name: string; payload: unknown }) => void): () => void

  /** Subscribe to progress of `importApkg`. Returns the unsubscribe function. */
  onImportProgress(handler: (progress: ImportProgress) => void): () => void
  /** TODO(remove after v0.4): the move from subdecks to folders, while it runs; null when there is none. */
  subdeckMigration(): Promise<SubdeckMigrationProgress | null>
  onSubdeckMigration(handler: (progress: SubdeckMigrationProgress) => void): () => void
  /** Subscribe to progress of `cardGraph` with a plug-in method. Returns the unsubscribe function. */
  onGraphProgress(handler: (progress: GraphProgress) => void): () => void

  // the buttons of the app's own title bar (Linux, see shared/windowChrome.ts)
  /** Whether the top bar is the window's title bar, with buttons to minimize, maximize and close. */
  ownTitleBar(): Promise<boolean>
  minimizeWindow(): Promise<void>
  /** Maximizes the window, or restores it if it is maximized; resolves to whether it is maximized now. */
  toggleMaximizeWindow(): Promise<boolean>
  isWindowMaximized(): Promise<boolean>
  /** Closes the window, which quits the app. */
  closeWindow(): Promise<void>
  /** Called when the window was maximized (true) or restored. Returns the unsubscribe function. */
  onWindowMaximized(handler: (maximized: boolean) => void): () => void
  /** The mobile app: called on Android's back button or gesture. Returns the unsubscribe function. */
  onBack(handler: () => void): () => void
}

/** The running app's version, and the git commit of its source when started with `pnpm dev`. */
export interface VersionInfo {
  version: string
  commit: string | null
}

/** A newer release the user should not skip: one with breaking changes or a security fix. */
export interface UpdateInfo {
  version: string
  /** The release's page, where the packages are. */
  url: string
  security: boolean
}

/** A change an AI assistant made through BrainSpace's MCP server, for a note in the window. */
export interface ExternalChange {
  /** What changed, e.g. "Changed 12 cards". */
  summary: string
  /** Takes it back (`undoChange`), when it can be. */
  undoToken?: number
}
