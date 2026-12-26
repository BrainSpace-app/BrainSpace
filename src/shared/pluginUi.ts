import type { ReactNode } from 'react'
import type { BrainSpaceApi } from './api'
import type { AnswerResult, CardGraphEdge, CardGraphGroup, CardGraphNode, CardGraphTopic, CardRecord, DeckInfo, DeckLook, Heatmap, StudySession, Stats } from './api'
import type { CalendarChange, CalendarEvent } from './calendar'
import type { NoteEntry } from './notes'
import type { Rating } from './scheduler'

// What a plug-in's window module (manifest `ui`) gets and can register. The module is built as one script (an IIFE that sets
// the global `BrainSpacePlugin`, with React taken from the app: `react`, `react/jsx-runtime` and `react-dom` are globals
// of `window.__brainspaceHost`). The app loads the scripts one after the other, reads `BrainSpacePlugin.activate`,
// and calls it with a `PluginUiApi`. Everything it registers must be declared in the manifest's `extends`; the app
// shows each registered part inside an error boundary, so a part that throws is left out and reported, and the window
// carries on. Types only: no code of the app is imported by a plug-in through this file.

export type Notify = (message: string, kind?: 'ok' | 'error', undo?: () => Promise<void>) => void

export interface PluginStudiedCard {
  id: number
  answerShown: boolean
  reversed: boolean
}

export interface PluginHostView {
  kind: 'deck' | 'folder' | 'note' | 'pdf' | 'other'
  deckId: number | null
  path: string | null
  space: string | null
  card: PluginStudiedCard | null
}

/** The app, as the plug-in's parts see it. */
export interface PluginHost {
  decks: DeckInfo[]
  /** The deck that is open, or null (all decks, a note, settings). */
  deck: DeckInfo | null
  view: PluginHostView
  notify: Notify
  /** Reloads the decks and what shows them. */
  reload(): Promise<void>
  openDeck(id: number | null): void
  /** Opens the app's own study page for a deck. */
  study(id: number): void
  /** Opens one of the plug-in's pages (registered with `register.page`). */
  openPage(pageId: string, params?: Record<string, unknown>): void
  /** Leaves a plug-in's page: back to the deck. */
  closePage(): void
  /** Opens one of the plug-in's panels, giving it a request (e.g. "ask about this deck"). */
  openPanel(panelId: string, request?: unknown): void
  closePanel(): void
  openSettings(): void
  /** The window buttons (Linux, where the app draws its own title bar) for a panel that covers the top bar; else undefined. */
  windowControls: ReactNode | undefined
}

export interface PageProps {
  host: PluginHost
  params: Record<string, unknown>
}

export interface PanelProps {
  host: PluginHost
  /** The latest request from `openPanel`, null when opened without one; `requestId` changes with each. */
  request: unknown
  requestId: number
  close(): void
}

export interface PluginPage {
  id: string
  title: string
  icon?: ReactNode
  hidesPanel?: string
  render(props: PageProps): ReactNode
}

/** An entry in the sidebar that opens one of the plug-in's pages. */
export interface PluginNav {
  id: string
  label: string
  icon?: ReactNode
  pageId: string
  params?: Record<string, unknown>
  placement?: 'main'
}

export interface PluginPanel {
  id: string
  title: string
  /** The icon of the button in the top bar that opens it. */
  icon: ReactNode
  render(props: PanelProps): ReactNode
}

/**
 * A free block on the deck dashboard, and a module a user can add to a group of a space. In a space, `deckIds` are all
 * decks of the space and `groupDeckIds` those of the group the block is in (its deck modules and the decks in its
 * folder modules); both are null elsewhere, and `deck` is null in a space. `version` goes up each time the app reloads its
 * data, for example after studying, so a block can load its numbers again.
 */
export interface PluginDashboardBlock {
  id: string
  title: string
  render(props: { host: PluginHost; deck: DeckInfo | null; deckIds: readonly number[] | null; groupDeckIds: readonly number[] | null; version: number }): ReactNode
}

/** A button among the deck dashboard's actions (like Study). */
export interface PluginDeckAction {
  id: string
  label: string
  icon?: ReactNode
  title?: string
  /** Shown for this deck (null: all decks); default: always. */
  visible?(deck: DeckInfo | null): boolean
  disabled?(deck: DeckInfo | null): boolean
  onClick(deck: DeckInfo | null, host: PluginHost): void
}

export interface PluginDeckMenuItem {
  id: string
  label: string
  visible?(deck: DeckInfo): boolean
  onClick(deck: DeckInfo, host: PluginHost): void
}

export interface PluginCardMenuItem {
  id: string
  label: string
  onClick(card: CardRecord, host: PluginHost): void
}

/** The card editor's text, as a toolbar tool sees it. */
export interface EditorHandle {
  selectedText(): string
  replaceSelection(text: string): void
  /** Inserts HTML (sanitized by the editor like any card content) at the cursor. */
  insertHtml(html: string): void
}

export interface PluginEditorTool {
  id: string
  label: string
  icon: ReactNode
  run(editor: EditorHandle, host: PluginHost): void | Promise<void>
}

/** The open note's text, as a notes toolbar tool sees it. The text is the note's Markdown source; changes can be undone and are saved like typing. */
export interface NoteEditorHandle {
  /** The note's path in the notes folder, e.g. `Biology/Cells.md`. */
  path: string
  text(): string
  selectedText(): string
  replaceSelection(text: string): void
  /** Inserts at the cursor, leaving the cursor after it. */
  insertText(text: string): void
}

export interface PluginNoteTool {
  id: string
  label: string
  icon: ReactNode
  run(editor: NoteEditorHandle, host: PluginHost): void | Promise<void>
}

/**
 * Changes how a card's side is shown; returns HTML (sanitized afterwards). Must be fast and must not throw.
 * A renderer that has to load something first may return a promise: the card shows at once without its
 * result and is replaced when it arrives (after 3 seconds, or on an error, the renderer is skipped).
 */
export type PluginCardRenderer = (html: string, context: { side: 'front' | 'back'; cardId: number | null }) => string | Promise<string>

/** What a declared menu item (manifest `menuItems`) does when it is chosen in the Plug-ins menu, with its shortcut, or from the plug-in manager. */
export interface PluginMenuItemHandler {
  id: string
  run(host: PluginHost): void | Promise<void>
}

/** How a plug-in's card type went: what `onAnswer` is given. `right` suggests Good, `partly` Hard, `wrong` Again. */
export interface PluginCardTypeAnswer {
  verdict: 'right' | 'partly' | 'wrong'
  /** One line shown beside the verdict, e.g. what was missing. */
  detail?: string
}

/**
 * A card type declared in the manifest's `cardTypes`. `render` shows the question and lets the learner answer, calling
 * `onAnswer` once; the app then shows the card's back and the suggested rating. A `render` that throws, or a type that is
 * not registered, leaves the plain card. `edit` shows the fields of `data` in the card editor; without it the type's data
 * can only come from imports, MCP or plug-ins. `data` is JSON, at most 16 KB, kept on the card.
 */
export interface PluginCardType {
  id: string
  label: string
  render(props: { card: { id: number; front: string; back: string }; data: unknown; host: PluginHost; onAnswer: (answer: PluginCardTypeAnswer) => void }): ReactNode
  edit?(props: { data: unknown; onChange: (data: unknown) => void; host: PluginHost }): ReactNode
}

/**
 * A block among the statistics, declared in the manifest's `statsBlocks`, shown after the built-in statistics under
 * its title: on the start page (all decks) and in a space's Statistics module (the space's decks). `deckIds` are the
 * decks the numbers are of (null: all decks); `deck` is null, as in `dashboardBlock`. `stats` and `heatmap` are
 * read-only plain objects for those decks; `heatmap` is null until it has loaded.
 */
export interface PluginStatsBlock {
  id: string
  title: string
  render(props: { host: PluginHost; deck: DeckInfo | null; deckIds: readonly number[] | null; stats: Readonly<Stats>; heatmap: Readonly<Heatmap> | null }): ReactNode
}

/** What a graph view is given: the page's own graph data as a deep-frozen copy (read-only; a write throws in strict mode). */
export interface PluginGraphData {
  /** Notes have kind 'note', path and name. Treat a missing kind as 'card'. Edges refer to node keys. */
  nodes: readonly Readonly<CardGraphNode>[]
  edges: readonly Readonly<CardGraphEdge>[]
  topics: readonly Readonly<CardGraphTopic>[]
  groups: readonly Readonly<CardGraphGroup>[]
  /** The id of the method that made the graph (`tfidf` or a plug-in's). */
  method: string
}

/**
 * A view of the card graph declared in the manifest's `graphViews`, offered on the graph page beside the built-in one while
 * there is at least one. `render` fills the page's graph area. `onSelectCard` is what clicking a card does on the page
 * (its topic is marked in the side panel and the card is practised); `onEditCard` opens the card in the editor. A `render`
 * that throws shows the standard error box and the page goes back to the built-in view.
 */
export interface PluginGraphView {
  id: string
  label: string
  /** A small node shown before the label in the view switcher. */
  icon?: ReactNode
  render(props: {
    graph: PluginGraphData
    /** The decks the graph is of (a deck, the decks of a folder or a space), or null for all decks. */
    deckIds: readonly number[] | null
    host: PluginHost
    selectedCardId: number | null
    onSelectCard: (cardId: number) => void
    onEditCard: (cardId: number) => void
  }): ReactNode
}

export interface PluginSettingsSection {
  id: string
  title: string
  render(props: { host: PluginHost }): ReactNode
}

export interface PluginRegistrations {
  page(page: PluginPage): void
  nav(nav: PluginNav): void
  panel(panel: PluginPanel): void
  dashboardBlock(block: PluginDashboardBlock): void
  deckAction(action: PluginDeckAction): void
  deckMenu(item: PluginDeckMenuItem): void
  cardMenu(item: PluginCardMenuItem): void
  editorTool(tool: PluginEditorTool): void
  noteTool(tool: PluginNoteTool): void
  cardRenderer(render: PluginCardRenderer): void
  settings(section: PluginSettingsSection): void
  /** The handler of an item declared in the manifest's `menuItems`; an id that is not declared fails the load. */
  menuItem(item: PluginMenuItemHandler): void
  /** A card type declared in the manifest's `cardTypes`; an id that is not declared fails the load. */
  cardType(type: PluginCardType): void
  /** A graph view declared in the manifest's `graphViews`; an id that is not declared fails the load. */
  graphView(view: PluginGraphView): void
  /** A block declared in the manifest's `statsBlocks`; an id that is not declared fails the load. */
  statsBlock(block: PluginStatsBlock): void
}

export interface PluginSpaceModule {
  kind: string
  pluginId?: string
  blockId?: string
}

export interface PluginSpace {
  groups: { modules: PluginSpaceModule[] }[]
}

export interface PluginCalls {
  mediaBase(): Promise<string>
  study(deckId: number): Promise<StudySession>
  answer(cardId: number, rating: Rating, takenMs: number): Promise<AnswerResult>
  heatmap(deckIds: readonly number[] | null): Promise<Heatmap>
  setDeckLook(deckId: number, look: DeckLook): Promise<void>
  moveDeckToFolder(deckId: number, folder: string | null): Promise<void>
  saveImage(name: string, data: Uint8Array): Promise<string>
  openExternal(url: string): Promise<void>
  noteTree(): Promise<NoteEntry[]>
  saveNoteFile(folder: string, name: string, file: Blob): Promise<string>
  saveNoteImage(path: string, mediaType: string, base64: string): Promise<string>
  openNoteFile(path: string): Promise<void>
  spaces(): Promise<Record<string, PluginSpace>>
  calendarEntries(): Promise<CalendarEvent[]>
  changeCalendarEntries(change: CalendarChange): Promise<void>
}

export interface PluginUiApi {
  id: string
  version: string
  /** Calls a function of the plug-in's script; rejects with its error. */
  call<T = unknown>(name: string, ...args: unknown[]): Promise<T>
  /** What the plug-in's script tells the window (`backend.emit`). */
  on(event: string, handler: (payload: unknown) => void): () => void
  /** The app's own API (`window.api`). */
  app: BrainSpaceApi
  calls: PluginCalls
  /** The plug-in's settings, without those whose name starts with "_" (kept by the script only). */
  settings: {
    all(): Promise<Record<string, unknown>>
    set(key: string, value: unknown): Promise<void>
  }
  /** The base of the addresses of the plug-in's uploaded files and what it serves, see src/main/mediaServer.ts. */
  fileUrl(name: string): Promise<string>
  uploadUrl(): Promise<string>
  register: PluginRegistrations
  /**
   * What `activate` of a plug-in listed in the manifest's `requires` returned, once that has finished. Rejects for a
   * plug-in that is not listed, that has no window module, or that is not ready in 10 seconds.
   */
  require(pluginId: string): Promise<unknown>
}

/** What a plug-in's script exports to the app as `BrainSpacePlugin`. What `activate` returns is given to the plug-ins that require this one (`api.require`). */
export interface PluginModule {
  activate(api: PluginUiApi): unknown
  deactivate?(): unknown
}
