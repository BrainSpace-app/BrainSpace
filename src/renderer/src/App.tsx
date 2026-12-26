import { createPortal } from 'react-dom'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { CardRecord, DeckFilePreview, DeckInfo, ExternalChange, FolderOptions, ImportResult, MenuCommand } from '../../shared/api'
import { useAppearance } from './appearance'
import { reloadSettings, useSetting } from './settings'
import { ONBOARDING_SETTING, readOnboardingSeen, showsOnboarding } from './onboarding'
import { CalendarDays, GraduationCapIcon, HouseIcon, NetworkIcon, LayoutGrid, XIcon } from 'lucide-react'
import { notesChanged, notesMoved, unlessSame } from './noteSession'
import { Button } from './components/shadcn/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './components/shadcn/dialog'
import { EVERYTHING } from '../../shared/dataChange'
import { readSpaceDefaults, readSpaces, relocateSpaces, type Space } from '../../shared/spaces'
import { reviseSpace } from '../../shared/spaceAutoSort'
import { hasSeenWithin } from '../../shared/spaceSeen'
import { leaveSpace, relocateCalendar } from '../../shared/calendar'
import { updateCalendar } from './calendarStore'
import { DEFAULT_UNDO_SHORTCUT } from '../../shared/shortcuts'
import type { PluginStudiedCard } from '../../shared/pluginUi'
import type { ImportedIntoFolder } from '../../shared/spaceFile'
import { importedMessage } from './importFiles'
import { SpaceIcon } from './components/SpaceIcon'
import { SpaceIconsContext } from './spaceIcons'
import { backup, exportCsv, importApkg, importCsv, importSummary } from './data'
import { hasChildren, subtreeIds } from './decks'
import { dialogOpen } from './dialogLayers'
import { FolderRoomsContext, useLoadedFolderRooms } from './folderRooms'
import { useRun } from './hooks'
import { listenForShortcuts, listenForUndo } from './windowShortcuts'
import { dropUndo, latestUndo, pushUndo, runUndo, undoLatest, type Undoable } from './undo'
import { hasOwnTitleBar, isMac, platform } from './platform'
import { listenForScrolling } from './wheelScroll'
import { CardEditor } from './components/Cards'
import { DeleteDeckDialog, ForgetDeckDialog } from './components/DeckDialogs'
import { ExportDeckFileDialog, ImportDeckFileDialog, openDeckFile } from './components/DeckFileDialogs'
import { ShareDialog } from './components/ShareDialog'
import { SharedPlace } from './components/SharedSpaceEntry'
import { SpaceActivity } from './components/SpaceActivityEntry'
import { placeName, placeTitle, SharedSpacesContext, spaceToShare, useSharedSpacesState } from './sharedSpaces'
import { ImportProgressOverlay } from './components/ImportProgress'
import { SubdeckMigrationOverlay } from './components/SubdeckMigration'
import { SpaceOnboarding } from './components/SpaceOnboarding'
import type { SpacePlace, SpaceTarget } from './spaceOnboarding'
import { SpacesPage } from './views/SpacesPage'
import { CalendarPage } from './views/CalendarPage'
import { spaceSurface } from './spaceLook'
import { SpaceBackgroundsContext, useLoadedBackgrounds } from './plugins/backgrounds'
import { DeckPage } from './views/DeckPage'
import { HelpContext } from './components/HelpLink'
import { SearchDialog } from './components/SearchDialog'
import { Sidebar } from './components/Sidebar'
import { SidebarResizer } from './components/SidebarResizer'
import { TopBar, WindowControls, type Crumb } from './components/TopBar'
import { UpdateNotice } from './components/UpdateNotice'
import styles from './css/App.module.css'
import { Dashboard } from './views/Dashboard'
import type { SettingsSectionId } from './views/Settings'
import { FolderPage } from './views/FolderPage'
import { isWithin, movedPath, NOTE_EXTENSION, noteName } from '../../shared/notes'
import { notesChangedElsewhere } from './noteSession'
import { runMenuItem, shortcutsOf } from './plugins/menuItems'
import { usePlugins } from './plugins/info'
import { isPdfPath, pdfName } from '../../shared/pdfs'
import { onOpenPdfReference } from './pdfSession'
import { movePdfStudyPrefs } from './pdfStudyPrefs'
import { moveRememberedPlaces, useRememberedPlace } from './spaceResume'
import { splitAfterMove, type OpenPane } from './splitView'
import { SplitView } from './components/SplitView'
import { Spinner } from './components/shadcn/spinner'
import { errorMessage, tellPlugins, type Notify } from './util'
import { useContributions } from './plugins/registry'
import { PluginHostProvider, toPluginHost, type HostBase } from './plugins/host'
import { finishSpaceSetups, type SpaceSetupValues } from './plugins/spaceSetup'
import { hostView } from './plugins/view'
import { startPluginLoader } from './plugins/loader'
import { PluginNotices } from './plugins/PluginNotices'
import { PluginPageView, PluginPanelHost, PluginPanelToggles, usePluginBlocks, usePluginPageInfo, type OpenPanel } from './plugins/slots'
import type { Printed } from './components/PrintDialog'

const PdfViewer = lazy(() => import('./views/PdfViewer').then((m) => ({ default: m.PdfViewer })))

// What is not needed to show the first screen loads when it is first used: the editors (Lexical, CodeMirror) and the
// card graph are a large part of the window's script
const AddCardsDialog = lazy(() => import('./components/AddCardsDialog').then((m) => ({ default: m.AddCardsDialog })))
const PrintDialog = lazy(() => import('./components/PrintDialog').then((m) => ({ default: m.PrintDialog })))
const CardGraph = lazy(() => import('./views/CardGraph').then((m) => ({ default: m.CardGraph })))
const Settings = lazy(() => import('./views/Settings').then((m) => ({ default: m.Settings })))
const SharedSpaceDialogs = lazy(() => import('./components/SharedSpaceDialogs').then((m) => ({ default: m.SharedSpaceDialogs })))
const Study = lazy(() => import('./views/Study').then((m) => ({ default: m.Study })))
const Help = lazy(() => import('./views/Help').then((m) => ({ default: m.Help })))
const Onboarding = lazy(() => import('./components/Onboarding').then((m) => ({ default: m.Onboarding })))
const Tour = lazy(() => import('./components/Tour').then((m) => ({ default: m.Tour })))
const Note = lazy(() => import('./views/Note').then((m) => ({ default: m.Note })))

/** What the main area shows. A null deck id stands for "All decks". */
export type Route =
  | { page: 'deck'; id: number | null }
  | { page: 'study'; id: number | null }
  /** The decks of a folder or a space, studied together. */
  | { page: 'studyFolder'; path: string; ids: number[] }
  /** The card graph of a space's decks. */
  | { page: 'graphFolder'; path: string; ids: number[] }
  /** A page of a plug-in (`register.page`). */
  | { page: 'plugin'; pluginId: string; pageId: string; params: Record<string, unknown> }
  /** `line`: where to start in the note (from 1), e.g. a search result's. */
  | { page: 'note'; path: string; line?: number }
  /** A PDF inside the notes / spaces folder, optionally opened to a specific slide and annotation. */
  | { page: 'pdf'; path: string; pageNumber?: number; annotationId?: string | null }
  /** A folder of notes and decks, with everything in it. */
  | { page: 'folder'; path: string }
  /** All spaces. */
  | { page: 'spaces' }
  /** The calendar of every subject. */
  | { page: 'calendar' }
  /** The card graph of a deck, or of all decks. */
  | { page: 'graph'; id: number | null }

interface Toast {
  id: number
  message: string
  kind: 'ok' | 'error'
  undo?: Undoable
}

function ToastMessage({ toast, onUndo, onDismiss }: { toast: Toast; onUndo: (undo: Undoable) => void; onDismiss?: () => void }) {
  return (
    <div className={`toast ${toast.kind} ${styles.toast}`}>
      {toast.message}
      {toast.undo && (
        <button className="toast-undo" onClick={() => onUndo(toast.undo!)}>
          Undo
        </button>
      )}
      {onDismiss && (
        <button className="toast-undo" aria-label="Dismiss" onClick={onDismiss}>
          <XIcon size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  )
}

const readShortcut = (stored: unknown): string => (typeof stored === 'string' && stored ? stored : DEFAULT_UNDO_SHORTCUT)

const mainKey = (route: Route): string =>
  route.page === 'plugin'
    ? `plugin:${route.pluginId}/${route.pageId}`
    : route.page + ('id' in route ? route.id : 'path' in route ? route.path : '')

export function App() {
  const [appearance, setAppearance] = useAppearance()
  // the folders' spaces by folder path, and what a new space starts with
  const [spaces, setSpaces] = useSetting('spaces', readSpaces)
  const [spaceDefaults, setSpaceDefaults] = useSetting('spaceDefaults', readSpaceDefaults)
  const spaceFolders = useMemo(() => new Set(Object.keys(spaces)), [spaces])
  const spaceIcons = useMemo(() => Object.fromEntries(Object.entries(spaces).flatMap(([path, space]) => (space.icon ? [[path, space.icon]] : []))), [spaces])
  const spaceBackgrounds = useLoadedBackgrounds()
  // the spaces kept at the top of the sidebar and the start page
  const [favorites, setFavorites] = useSetting('favoriteSpaces', (stored: unknown): string[] =>
    Array.isArray(stored) ? stored.filter((p): p is string => typeof p === 'string') : []
  )
  const favorite = (path: string, on: boolean): void =>
    setFavorites((now) => (on ? [...now.filter((p) => p !== path), path] : now.filter((p) => p !== path)))
  const shownFavorites = favorites.filter((path) => spaceFolders.has(path))
  // all spaces in the menu bar's Spaces menu, the favorites marked
  // the plug-in blocks a space can show, for an assistant that asks through MCP
  const blocksKey = JSON.stringify(usePluginBlocks())
  useEffect(() => {
    void window.api.setPluginBlocks(JSON.parse(blocksKey) as { pluginId: string; id: string; title: string }[]).catch(() => {})
  }, [blocksKey])
  const menuSpaces = JSON.stringify([...spaceFolders].sort().map((path) => [path, shownFavorites.includes(path)]))
  useEffect(() => {
    const list = JSON.parse(menuSpaces) as [string, boolean][]
    void window.api.setMenuSpaces(list.map(([path, favorite]) => ({ path, name: noteName(path.split('/').at(-1)!), favorite }))).catch(() => {})
  }, [menuSpaces])
  /** Makes a space a plain folder again; what is in it stays. */
  const unspace = (path: string): void => {
    if (shared.spaces.some((space) => space.path === path) && !shared.mayRemove(path)) return
    setSpaces((now) => {
      const next = { ...now }
      delete next[path]
      return next
    })
    setFavorites((now) => now.filter((p) => p !== path))
    updateCalendar((now) => leaveSpace(now, path))
    notify(`“${noteName(path.split('/').at(-1)!)}” is a folder again`)
  }
  const [deletingSpace, setDeletingSpace] = useState<string | null>(null)
  /** Makes all cards of the decks of a space new again; one undo brings them all back. */
  const forgetMany = (path: string, list: DeckInfo[]): void =>
    void run(async () => {
      const tokens: number[] = []
      for (const deck of list) {
        const token = await window.api.forgetDeck(deck.id)
        if (token !== null) tokens.push(token)
      }
      await reload()
      notify(`All cards of “${noteName(path.split('/').at(-1)!)}” start over as new`, 'ok', async () => {
        for (const token of tokens.reverse()) await window.api.undoChange(token)
        await reload()
      })
    })
  const deleteSpace = (path: string): void =>
    void run(async () => {
      await window.api.deleteNote(path)
      noteMoved(path, null)
      setSpaces((now) => relocateSpaces(now, path, null))
      await reload()
      notesChanged()
      notify(`Deleted the space “${noteName(path.split('/').at(-1)!)}”; its notes are in the Trash`)
    })
  // pages visited, for back and forward
  const [history, setHistory] = useState<{ stack: Route[]; at: number }>({ stack: [{ page: 'deck', id: null }], at: 0 })
  const route = history.stack[history.at]
  // what the window shows, for an assistant that asks through MCP where the user is
  const viewKey = JSON.stringify(
    route.page === 'deck' || route.page === 'study' || route.page === 'graph'
      ? { kind: route.page, deckId: route.id }
      : route.page === 'folder' || route.page === 'studyFolder' || route.page === 'graphFolder'
        ? { kind: spaceFolders.has(route.path) ? 'space' : 'folder', path: route.path, ...(route.page === 'folder' ? {} : { doing: route.page === 'studyFolder' ? 'studying' : 'card graph' }) }
        : route.page === 'note'
          ? { kind: 'note', path: route.path }
          : { kind: route.page }
  )
  useEffect(() => {
    void window.api.setCurrentView(JSON.parse(viewKey) as { kind: string }).catch(() => {})
  }, [viewKey])
  const [decks, setDecks] = useState<DeckInfo[]>([])
  const [decksLoaded, setDecksLoaded] = useState(false)
  /** Bumped on every reload, so pages refetch their cards and statistics. */
  const [version, setVersion] = useState(0)
  const folderRooms = useLoadedFolderRooms(version)
  useRememberedPlace(route, decks, spaceFolders)
  const [editingCard, setEditingCard] = useState<CardRecord | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId>('appearance')
  const openSettings = (section: SettingsSectionId = 'appearance'): void => {
    setSettingsSection(section)
    setSettingsOpen(true)
  }
  /** The plug-in panel beside the page, one at a time. */
  const [panel, setPanel] = useState<OpenPanel | null>(null)
  const [split, setSplit] = useState<OpenPane | null>(null)
  useRememberedPlace(split, decks, spaceFolders)
  const panelRequests = useRef(0)
  const panels = useContributions('panel')
  const [studiedCard, setStudiedCard] = useState<PluginStudiedCard | null>(null)
  /** Where the help is open over the app, e.g. "studying" or a section of it, "studying#deck-options". */
  const [helpAt, setHelpAt] = useState<string | null>(null)
  const [onboardingSeen, setOnboardingSeen] = useSetting(ONBOARDING_SETTING, readOnboardingSeen)
  const [replayingIntroduction, setReplayingIntroduction] = useState(false)
  const [touring, setTouring] = useState(false)
  const introductionOpen = replayingIntroduction || showsOnboarding(onboardingSeen, decks)
  /** The deck the "Add cards" dialog opens with, while it is open. */
  const [addingTo, setAddingTo] = useState<number | null>(null)
  /** The deck waiting for the user to confirm deleting it. */
  const [deleting, setDeleting] = useState<DeckInfo | null>(null)
  /** The deck waiting for the user to confirm forgetting its progress. */
  const [forgetting, setForgetting] = useState<DeckInfo | null>(null)
  /** The deck whose print dialog is open. */
  const [printing, setPrinting] = useState<Printed | null>(null)
  const printDeck = (deck: DeckInfo): void => setPrinting({ deck })
  /** The deck whose share dialog (saving it as a deck file) is open. */
  const [sharing, setSharing] = useState<DeckInfo | null>(null)
  const [exporting, setExporting] = useState<DeckInfo | null>(null)
  /** The deck file opened to import, while its dialog is open. */
  const [deckFile, setDeckFile] = useState<DeckFilePreview | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  const toastId = useRef(0)

  const notify = useCallback<Notify>((message, kind = 'ok', undo) => {
    // also where the start check (smoke.ts) sees errors that are handled by showing them
    if (kind === 'error') console.error(message)
    const id = ++toastId.current
    const entry = undo && pushUndo({ label: message, undo })
    setToast({ id, message, kind, undo: entry })
    // an error stays until it is dismissed or another message replaces it
    if (kind === 'error' && !undo) return
    // leave time to reach the Undo button; the shortcut can undo it as long
    setTimeout(() => {
      setToast((t) => (t?.id === id ? null : t))
      if (entry) dropUndo(entry)
    }, undo ? 7000 : 3500)
  }, [])

  const shared = useSharedSpacesState(notify)
  const rootOf = (deck: DeckInfo | undefined): DeckInfo | undefined => {
    let root = deck
    while (root && root.parentId !== null) root = deckOf(root.parentId)
    return root
  }
  const folderOf = (deck: DeckInfo | undefined): string | null => rootOf(deck)?.folderPath ?? null
  const shareDeck = async (deck: DeckInfo): Promise<void> => {
    const space = await spaceToShare(shared.spaces, rootOf(deck) ?? deck)
    if (space === null) setSharing(deck)
    else shared.share(space)
  }
  const showSharedDeck = (space: string, name: string): void => {
    const deck = decks.find((one) => one.name === name && isWithin(folderOf(one) ?? '', space))
    if (!deck) return
    shared.close()
    setSharing(deck)
  }
  const askDeleteSpace = (path: string): void => {
    if (shared.mayRemove(path)) setDeletingSpace(path)
  }

  const undoToast = (undo: Undoable): void => {
    setToast(null)
    runUndo(undo).catch((e) => notify(errorMessage(e), 'error'))
  }

  const loadDecks = useCallback(async () => {
    setDecks(unlessSame(await window.api.decks()))
    setDecksLoaded(true)
  }, [])
  const reload = useCallback(async () => {
    await loadDecks()
    setVersion((v) => v + 1)
  }, [loadDecks])

  // without a new version: the pages load their own data when they mount, and would load it all again
  useEffect(() => {
    loadDecks().catch((e) => notify(errorMessage(e), 'error'))
  }, [loadDecks, notify])

  useEffect(() => startPluginLoader(), [])

  // an AI assistant changed cards through MCP, or a plug-in changed notes: show it (a burst of changes reloads once)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let waiting = { cards: false, tree: false, written: false }
    const off = window.api.onDataChanged((change = EVERYTHING) => {
      clearTimeout(timer)
      if (change.settings) void reloadSettings()
      waiting = { cards: waiting.cards || change.cards || change.settings, tree: waiting.tree || change.tree, written: waiting.written || change.written.length > 0 }
      timer = setTimeout(() => {
        const { cards, tree, written } = waiting
        waiting = { cards: false, tree: false, written: false }
        if (cards) reload().catch(() => {})
        if (tree || written) notesChangedElsewhere(!tree)
      }, 300)
    })
    return () => {
      clearTimeout(timer)
      off()
    }
  }, [reload])

  // and say what changed, with Undo where it can be undone; a burst of changes makes one note
  useEffect(() => {
    let batch: ExternalChange[] = []
    let timer: ReturnType<typeof setTimeout> | undefined
    const show = (): void => {
      const changes = batch
      batch = []
      const tokens = changes.flatMap((c) => (c.undoToken === undefined ? [] : [c.undoToken]))
      const text =
        changes.length === 1 ? changes[0].summary : `${changes.length} changes, the last: ${changes[changes.length - 1].summary}`
      // all of them undone, the latest first, when each could be
      const undo =
        tokens.length && tokens.length === changes.length
          ? async () => {
              for (const token of [...tokens].reverse()) await window.api.undoChange(token)
              await reloadSettings()
              await reload()
            }
          : undefined
      notify(`Through MCP: ${text}`, 'ok', undo)
    }
    const off = window.api.onExternalChange((change) => {
      batch.push(change)
      clearTimeout(timer)
      timer = setTimeout(show, 700)
    })
    return () => {
      clearTimeout(timer)
      off()
    }
  }, [notify, reload])

  // the open deck was deleted: go back to the overview
  const routeId = 'id' in route ? route.id : null
  useEffect(() => {
    if (routeId !== null && decks.length > 0 && !decks.some((d) => d.id === routeId)) go({ page: 'deck', id: null })
  }, [decks, routeId])

  const openedDeck = route.page === 'deck' ? route.id : undefined
  useEffect(() => {
    if (openedDeck !== undefined) tellPlugins('deck.opened', { deckId: openedDeck })
  }, [openedDeck])

  const openedFolder = route.page === 'folder' ? route.path : undefined
  useEffect(() => {
    if (openedFolder !== undefined) tellPlugins('folder.opened', { path: openedFolder, space: spaceFolders.has(openedFolder) })
    // the answer is the one when it opened; spaces changing later is not another opening
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openedFolder])

  const go = (next: Route): void =>
    setHistory(({ stack, at }) => {
      if (JSON.stringify(stack[at]) === JSON.stringify(next)) return { stack, at }
      const kept = [...stack.slice(0, at + 1), next].slice(-100)
      return { stack: kept, at: kept.length - 1 }
    })
  const step = (by: -1 | 1): void =>
    setHistory(({ stack, at }) => ({ stack, at: Math.min(Math.max(at + by, 0), stack.length - 1) }))
  const open = (id: number | null): void => go({ page: 'deck', id })
  const openHelp = (to: string): void => setHelpAt(to)
  const toggleSidebar = (): void => setAppearance({ sidebarHidden: !appearance.sidebarHidden })

  const studying = route.page === 'study' || route.page === 'studyFolder'
  useLayoutEffect(() => {
    document.documentElement.toggleAttribute('data-studying', studying)
    return () => document.documentElement.removeAttribute('data-studying')
  }, [studying])

  // the mouse's back and forward buttons move through the history (⌘[ and ⌘] are in the Go menu)
  useEffect(() => {
    const onMouse = (e: MouseEvent): void => {
      // not under the help, which leaves the page as it is
      if (helpAt !== null) return
      if (e.button === 3) step(-1)
      if (e.button === 4) step(1)
    }
    window.addEventListener('mouseup', onMouse)
    return () => window.removeEventListener('mouseup', onMouse)
  })

  // the menu bar; its shortcuts (⌘N, ⌘K, ⌘[, …) arrive here too
  const [newDeckRequest, setNewDeckRequest] = useState(0)
  const [searchOpen, setSearchOpen] = useState<'everything' | 'space' | null>(null)
  const run = useRun(notify)
  const ankiImported = useCallback(
    async (result: ImportResult): Promise<void> => {
      notify(importSummary(result))
      await reload()
    },
    [notify, reload]
  )
  // a space file opened with Import deck file, or in Finder, is imported at once; the handler is the one below, as it is now
  const importedRef = useRef<(result: ImportedIntoFolder) => void>(() => {})
  const spaceImported = useCallback((result: ImportedIntoFolder): void => importedRef.current(result), [])
  const onMenu = useRef<(command: MenuCommand) => void>(() => {})
  onMenu.current = (command) => {
    // the deck that is open, if any, for the commands about "the current deck"
    const current = 'id' in route ? route.id : null
    const leaveStudy = (): void => {
      if (route.page === 'study') open(route.id)
      if (route.page === 'studyFolder') openFolder(route.path)
    }
    const showSidebar = (): void => {
      leaveStudy()
      if (appearance.sidebarHidden) setAppearance({ sidebarHidden: false })
    }
    const actions: Record<MenuCommand, () => void> = {
      addCards: () => setAddingTo(current ?? decks[0]?.id ?? null),
      newDeck: () => {
        showSidebar()
        setNewDeckRequest((n) => n + 1)
      },
      importApkg: () => void run(() => importApkg(notify, reload)),
      importCsv: () =>
        current === null ? notify('Open the deck to import into first') : void run(() => importCsv(current, notify, reload)),
      exportDeck: () => void run(() => exportCsv(current, notify)),
      exportAll: () => void run(() => exportCsv(null, notify)),
      importDeckFile: () => void run(() => openDeckFile(setDeckFile, ankiImported, false, spaceImported)),
      exportDeckFile: () => {
        const deck = current === null ? undefined : deckOf(current)
        if (deck) setExporting(deck)
        else notify('Open the deck to export first')
      },
      shareDeck: () => {
        const deck = current === null ? undefined : deckOf(current)
        if (deck) void shareDeck(deck)
        else notify('Open the deck to share first')
      },
      print: () => {
        const deck = current === null ? undefined : deckOf(current)
        if (deck) printDeck(deck)
        else notify('Open the deck to print first')
      },
      backup: () => void run(() => backup(notify)),
      settings: () => openSettings(),
      toggleSidebar: studying ? showSidebar : toggleSidebar,
      allDecks: () => open(null),
      allSpaces: () => go({ page: 'spaces' }),
      back: () => step(-1),
      forward: () => step(1),
      search: () => {
        if (searchOpen || !dialogOpen()) setSearchOpen(searchOpen ? null : 'everything')
      },
      study: () => (current === null && route.page !== 'deck' ? notify('Open a deck to study first') : go({ page: 'study', id: current })),
      help: () => openHelp('getting-started')
    }
    // a favorite space, from the Spaces menu
    if (command.startsWith('space:')) return openFolder(command.slice('space:'.length))
    actions[command]()
  }
  useEffect(() => window.api.onMenu((command) => onMenu.current(command)), [])

  // a deck file opened in Finder, now or before the window loaded
  useEffect(() => {
    const open = (): void => void run(() => openDeckFile(setDeckFile, ankiImported, true, spaceImported))
    open()
    return window.api.onDeckFileOpened(open)
  }, [run, ankiImported, spaceImported])

  // the menu items of plug-ins: chosen in the application menu (macOS, Windows), by their shortcut (Linux), or in the plug-in manager
  const pluginShortcuts = useRef<ReturnType<typeof shortcutsOf>>([])
  pluginShortcuts.current = shortcutsOf(usePlugins())
  const runPluginItem = useRef<(pluginId: string, itemId: string) => void>(() => {})
  useEffect(() => window.api.onPluginMenuItem(({ pluginId, itemId }) => runPluginItem.current(pluginId, itemId)), [])

  // off the Mac the window catches some shortcuts itself: on Linux, which has no application menu, the menu's, and
  // on both Linux and Windows the system's own (full screen, quit and close on Linux); see shared/shortcuts.ts
  useEffect(() => {
    if (platform === 'darwin') return
    return listenForShortcuts(window, platform, (action) => void window.api.windowAction(action), (command) => onMenu.current(command), {
      shortcuts: () => pluginShortcuts.current,
      run: (pluginId, itemId) => runPluginItem.current(pluginId, itemId)
    })
  }, [])

  // the undo shortcut, set in the settings, takes back the newest change outside text fields (see undo.ts)
  const [undoShortcut, setUndoShortcut] = useSetting('undoShortcut', readShortcut)
  const undoKeys = useRef(undoShortcut)
  undoKeys.current = undoShortcut
  const shownPage = useRef(route)
  shownPage.current = route
  useEffect(
    () =>
      listenForUndo(window, () => undoKeys.current, isMac, () => {
        const latest = latestUndo()
        if (!latest) return false
        const page = shownPage.current
        // a change in a space is undone where it can be seen
        if (latest.space !== undefined && !(page.page === 'folder' && page.path === latest.space))
          notify(`The last change was in “${noteName(latest.space.split('/').at(-1)!)}”: open it there to undo it`)
        else void undoLatest(notify)
        return true
      }),
    [notify]
  )

  // WebKitGTK's threaded scrolling can stop the window drawing on Linux (wheelScroll.ts): there the window scrolls
  // itself. The main process says whether this is Linux (the window with its own title bar, shared/windowChrome.ts),
  // as WebKitGTK's user agent need not name Linux.
  useEffect(() => (hasOwnTitleBar ? listenForScrolling(window) : undefined), [])

  /** Asks before deleting a deck that has cards or subdecks; an empty one goes right away. */
  const askDelete = (deck: DeckInfo): void => {
    if (subtreeIds(decks, deck.id).size === decks.length) return notify('The last deck cannot be deleted', 'error')
    if (deck.total === 0 && !hasChildren(decks, deck.id)) void removeDeck(deck)
    else setDeleting(deck)
  }

  const removeDeck = async (deck: DeckInfo): Promise<void> => {
    setDeleting(null)
    try {
      const token = await window.api.deleteDeck(deck.id)
      await reload()
      notify(`Deleted “${deck.name}”`, 'ok', async () => {
        await window.api.undoChange(token)
        await reload()
        open(deck.id)
      })
    } catch (e) {
      notify(errorMessage(e), 'error')
    }
  }
  /** Asks before making all cards of a deck new again. */
  const askForget = (deck: DeckInfo): void => {
    if (deck.total === 0) return notify(`“${deck.name}” has no cards`)
    if (deck.total === deck.progress.new) return notify(`All cards in “${deck.name}” are new already`)
    setForgetting(deck)
  }

  const forgetDeck = async (deck: DeckInfo): Promise<void> => {
    setForgetting(null)
    try {
      const token = await window.api.forgetDeck(deck.id)
      await reload()
      if (token === null) return
      notify(`“${deck.name}” starts over: all cards are new`, 'ok', async () => {
        await window.api.undoChange(token)
        await reload()
      })
    } catch (e) {
      notify(errorMessage(e), 'error')
    }
  }

  const openNote = (path: string, line?: number): void => go(line ? { page: 'note', path, line } : { page: 'note', path })
  const openPdf = (path: string, pageNumber?: number, annotationId?: string | null): void =>
    go({ page: 'pdf', path, ...(pageNumber ? { pageNumber } : {}), ...(annotationId ? { annotationId } : {}) })
  const openFolder = (path: string): void => go({ page: 'folder', path })
  const [spaceTarget, setSpaceTarget] = useState<SpaceTarget | null>(null)
  const designSpace = (parent = ''): void => setSpaceTarget({ kind: 'new', parent })
  const [madeSpace, setMadeSpace] = useState<{ path: string; setups: SpaceSetupValues } | null>(null)
  const createSpace = async (place: SpacePlace, space: Space, limits: FolderOptions | null, setups: SpaceSetupValues): Promise<void> => {
    const path = place.kind === 'folder' ? place.path : await window.api.createNoteFolder(place.parent, place.name)
    if (place.kind === 'new') notesChanged()
    setSpaces((now) => ({ ...now, [path]: space }))
    setSpaceTarget(null)
    if (place.kind === 'new') openFolder(path)
    if (limits) {
      try {
        await window.api.setFolderOptions(path, limits)
        await reload()
      } catch (e) {
        notify(errorMessage(e), 'error')
      }
    }
    setMadeSpace({ path, setups })
  }

  useEffect(() => onOpenPdfReference((ref) => openPdf(ref.path, ref.page, ref.annotationId)), [])

  /** Something was imported into a folder: reload, say what came in, and offer to take it back (not for an Anki package). */
  const imported = (result: ImportedIntoFolder): void => {
    void (async () => {
      // the main process changed the spaces: a change here would otherwise write the old ones back
      await reloadSettings()
      await reload()
      notesChanged()
      const { undoToken, folder } = result
      const undo = undoToken !== null
        ? async (): Promise<void> => {
            await window.api.undoChange(undoToken)
            if (folder) await window.api.deleteNote(folder)
            await reloadSettings()
            if (folder) noteMoved(folder, null)
            await reload()
            notesChanged()
          }
        : undefined
      notify(importedMessage(result), 'ok', undo)
    })()
  }

  importedRef.current = imported

  const noteMoved = (from: string, to: string | null): void => {
    setFavorites((now) =>
      now.some((path) => isWithin(path, from)) ? now.flatMap((path) => (!isWithin(path, from) ? [path] : to === null ? [] : [movedPath(path, from, to)])) : now
    )
    setSpaces((now) =>
      Object.keys(now).some((path) => isWithin(path, from) || hasSeenWithin(now[path], from) || now[path].groups.some((g) => g.modules.some((m) => 'path' in m && isWithin(m.path, from))))
        ? relocateSpaces(now, from, to)
        : now
    )
    updateCalendar((now) => relocateCalendar(now, from, to))
    movePdfStudyPrefs(from, to)
    moveRememberedPlaces(from, to)
    followMove(from, to)
    setSplit((now) => now && splitAfterMove(now, from, to))
    if (to !== null) void window.api.notesFolder().then((folder) => notesMoved(folder, from, to), () => {})
  }
  const followMove = (from: string, to: string | null): void =>
    setHistory(({ stack, at }) => ({
      at,
      stack: stack.map((r): Route => {
        if ((r.page !== 'note' && r.page !== 'folder' && r.page !== 'pdf') || !isWithin(r.path, from)) return r
        return to === null ? { page: 'deck', id: null } : { ...r, path: movedPath(r.path, from, to) }
      })
    }))

  const deckOf = (id: number | null): DeckInfo | undefined => decks.find((d) => d.id === id)

  const shownPlace = 'path' in route ? route.path : 'id' in route ? folderOf(deckOf(route.id)) : null
  const shownDeck = route.page === 'deck' ? deckOf(route.id) : undefined
  const openItems = [
    ...(route.page === 'note' || route.page === 'pdf' ? [{ path: route.path }] : []),
    ...(shownDeck ? [{ deckId: shownDeck.id, folder: folderOf(shownDeck) }] : []),
    ...(split ? [{ path: split.path }] : [])
  ]
  const openActivityItem = ({ path, deckId, folder }: { path: string | null; deckId: number | null; folder?: boolean }): void => {
    if (deckId !== null) return open(deckId)
    if (path === null) return
    if (folder) openFolder(path)
    else if (path.toLowerCase().endsWith(NOTE_EXTENSION)) openNote(path)
    else if (isPdfPath(path)) openPdf(path)
    else void run(() => window.api.openNoteFile(path))
  }

  const openPluginPanel = (pluginId: string, panelId: string, request?: unknown): void =>
    setPanel({ pluginId, panelId, request: request ?? null, requestId: ++panelRequests.current })
  const leavePluginPage = (): void => (history.at > 0 ? step(-1) : open(null))

  // the space the page is in (a folder, a note, a deck or what is studied there): the whole view takes its look
  const spaceOf = (path: string | null | undefined): string | null => {
    const parts = path ? path.split('/') : []
    for (let i = 1; i <= parts.length; i++) {
      const folder = parts.slice(0, i).join('/')
      if (spaceFolders.has(folder)) return folder
    }
    return null
  }
  const pageSpace = spaceOf(
    'path' in route ? route.path : (route.page === 'deck' || route.page === 'study' || route.page === 'graph') && route.id !== null ? deckOf(route.id)?.folderPath : null
  )

  const pluginHost: HostBase = {
    decks,
    deck: 'id' in route ? deckOf(route.id) ?? null : null,
    view: hostView(route, pageSpace, studiedCard),
    notify,
    reload,
    openDeck: open,
    study: (id) => go({ page: 'study', id }),
    openPage: (pluginId, pageId, params) => go({ page: 'plugin', pluginId, pageId, params: params ?? {} }),
    closePage: () => route.page === 'plugin' && leavePluginPage(),
    openPanel: openPluginPanel,
    closePanel: () => setPanel(null),
    openSettings: () => openSettings(),
    windowControls: hasOwnTitleBar && panel ? <WindowControls /> : undefined
  }

  runPluginItem.current = (pluginId, itemId) => runMenuItem(pluginId, itemId, toPluginHost(pluginHost, pluginId), notify)

  useEffect(() => {
    if (madeSpace) finishSpaceSetups(madeSpace.path, madeSpace.setups, (pluginId) => toPluginHost(pluginHost, pluginId), notify)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [madeSpace])

  const pluginPage = usePluginPageInfo(route.page === 'plugin' ? route.pluginId : '', route.page === 'plugin' ? route.pageId : '')

  const surface = pageSpace ? spaceSurface(spaces[pageSpace], spaceBackgrounds) : null

  // where the page is: All decks › parent decks › the deck (› Study)
  /** The folders of a path as crumbs; spaces stand out. `linkLast` makes the last one a link too. */
  const folderCrumbs = (parts: string[], linkLast: boolean): Crumb[] =>
    parts.map((part, i) => {
      const path = parts.slice(0, i + 1).join('/')
      const space = spaceFolders.has(path)
      return {
        label: placeName(shared.spaces, path) ?? noteName(part),
        icon: space ? <SpaceIcon path={path} size={16} /> : undefined,
        space,
        onClick: i < parts.length - 1 || linkLast ? () => openFolder(path) : undefined
      }
    })
  const atHome = route.page === 'deck' && !deckOf(route.id)
  const crumbs: Crumb[] = [{ label: 'Home', icon: <HouseIcon size={18} />, onClick: atHome ? undefined : () => open(null) }]
  if (route.page === 'plugin') crumbs.push({ label: pluginPage?.title ?? 'Plug-in', icon: pluginPage?.icon })
  else if (route.page === 'spaces') crumbs.push({ label: 'All spaces', icon: <LayoutGrid size={16} /> })
  else if (route.page === 'calendar') crumbs.push({ label: 'Calendar', icon: <CalendarDays size={16} /> })
  else if (route.page === 'note' || route.page === 'pdf' || route.page === 'folder' || route.page === 'studyFolder' || route.page === 'graphFolder') {
    const parts = route.path.split('/')
    crumbs.push(...folderCrumbs(route.page === 'note' || route.page === 'pdf' ? parts.slice(0, -1) : parts, route.page !== 'folder'))
    if (route.page === 'note') crumbs.push({ label: noteName(parts.at(-1)!) })
    if (route.page === 'pdf') crumbs.push({ label: pdfName(parts.at(-1)!) })
    if (route.page === 'studyFolder') crumbs.push({ label: 'Study', icon: <GraduationCapIcon size={18} /> })
    if (route.page === 'graphFolder') crumbs.push({ label: 'Card graph' })
  } else {
    const deck = deckOf(route.id)
    const path: DeckInfo[] = []
    for (let d = deck; d; d = deckOf(d.parentId)) path.unshift(d)
    const last = route.page === 'deck' ? path.length - 1 : path.length
    // where the deck is filed: its folders and spaces
    if (deck?.folderPath) crumbs.push(...folderCrumbs(deck.folderPath.split('/'), true))
    path.forEach((d, i) =>
      crumbs.push({ label: d.name, icon: d.icon ? <span className="crumb-emoji">{d.icon}</span> : undefined, onClick: i < last ? () => open(d.id) : undefined })
    )
    if (route.page === 'study') crumbs.push({ label: 'Study', icon: <GraduationCapIcon size={18} /> })
    if (route.page === 'graph') crumbs.push({ label: 'Card graph', icon: <NetworkIcon size={18} /> })
  }

  const notePage = (path: string, line: number | undefined, onOpen: (path: string, line?: number) => void): ReactNode => (
    <Suspense fallback={<div className="page"><Spinner /></div>}>
      <Note key={path} path={path} name={noteName(path.split('/').at(-1)!)} line={line} notify={notify} onOpenNote={onOpen}
        onMoved={noteMoved} />
    </Suspense>
  )
  const pdfPage = (pdf: { path: string; pageNumber?: number; annotationId?: string | null }, onOpen: (path: string, line?: number) => void): ReactNode => (
    <Suspense fallback={<div className="page"><Spinner /></div>}>
      <PdfViewer
        key={pdf.path}
        path={pdf.path}
        initialPage={pdf.pageNumber}
        initialAnnotationId={pdf.annotationId ?? null}
        decks={decks}
        onOpenNote={onOpen}
        onCardsChanged={() => void reload()}
        notify={notify}
      />
    </Suspense>
  )
  // two editors of one note would save over each other's typing
  const openInMain = route.page === 'note' ? route.path : null
  const openBeside = (pane: OpenPane): void => {
    if (pane.page === 'note' && pane.path === openInMain) return notify('This note is already open')
    setSplit(pane)
  }
  useEffect(() => {
    if (split?.page === 'note' && split.path === openInMain) setSplit(null)
  }, [split, openInMain])
  // what opens from the split view stays in it
  const openNoteBeside = (path: string): void => openBeside({ page: 'note', path })

  let content: ReactNode
  const openDeck = route.page === 'deck' && route.id !== null ? deckOf(route.id) : undefined
  if (route.page === 'deck' && route.id !== null) {
    content = openDeck ? (
      <DeckPage
        key={openDeck.id}
        deck={openDeck}
        decks={decks}
        version={version}
        onStudy={(id) => go({ page: 'study', id })}
        onGraph={(id) => go({ page: 'graph', id })}
        onAdd={setAddingTo}
        onDeleteDeck={askDelete}
        onForgetDeck={askForget}
        onPrintDeck={printDeck}
        onShareDeck={(deck) => void shareDeck(deck)}
        onExportDeck={setExporting}
        reload={reload}
        notify={notify}
      />
    ) : null
  } else if (route.page === 'deck') {
    content = (
      <Dashboard
        decks={decks}
        version={version}
        layout={appearance.subdecks}
        onOpen={open}
        onStudy={(id) => go({ page: 'study', id })}
        onGraph={(id) => go({ page: 'graph', id })}
        // from "All decks", cards go into the first deck until another is chosen
        onAdd={(id) => setAddingTo(id ?? decks[0]?.id ?? null)}
        onDeleteDeck={askDelete}
        onForgetDeck={askForget}
        onImportDeckFile={() => void run(() => openDeckFile(setDeckFile, ankiImported, false, spaceImported))}
        onIntroduction={() => setReplayingIntroduction(true)}
        onOpenNote={openNote}
        favoriteSpaces={shownFavorites}
        onOpenSpace={openFolder}
        onOpenCalendar={() => go({ page: 'calendar' })}
        onStudySpace={(path, ids) => go({ page: 'studyFolder', path, ids })}
        onFavorite={favorite}
        reload={reload}
        notify={notify}
      />
    )
  } else if (route.page === 'graph') {
    content = (
      <CardGraph
        key={route.id ?? 'all'}
        deckId={route.id}
        decks={decks}
        onOpenNote={openNote}
        onEditCard={setEditingCard}
        onAnswered={() => void reload()}
        notify={notify}
      />
    )
  } else if (route.page === 'study') {
    const deck = deckOf(route.id)
    content = (route.id === null || deck) && (
      <Study
        key={route.id ?? 'all'}
        deckId={deck?.id ?? decks.filter((d) => d.parentId === null).map((d) => d.id)}
        deckName={deck?.name ?? 'All decks'}
        decks={decks}
        onDone={() => open(route.id)}
        onCard={setStudiedCard}
        onChanged={() => void reload()}
        notify={notify}
      />
    )
  } else if (route.page === 'graphFolder') {
    content = <CardGraph folder={route.path} onOpenNote={openNote} key={route.path} deckId={route.ids} decks={decks} onEditCard={setEditingCard} onAnswered={() => void reload()} notify={notify} />
  } else if (route.page === 'studyFolder') {
    const { path, ids } = route
    content = (
      <Study
        key={path}
        folder={path}
        deckId={ids.filter((id) => deckOf(id))}
        deckName={placeTitle(shared.spaces, path)}
        decks={decks}
        onDone={() => openFolder(path)}
        onCard={setStudiedCard}
        onChanged={() => void reload()}
        notify={notify}
      />
    )
  } else if (route.page === 'calendar') {
    content = <CalendarPage spaces={spaces} notify={notify} onSettings={() => openSettings('calendar')} />
  } else if (route.page === 'spaces') {
    content = (
      <SpacesPage
        spaces={spaces}
        decks={decks}
        favorites={shownFavorites}
        onOpen={openFolder}
        onFavorite={favorite}
        onStudy={(path, ids) => go({ page: 'studyFolder', path, ids })}
        onCreate={designSpace}
      />
    )
  } else if (route.page === 'folder') {
    content = (
      <FolderPage
        key={route.path}
        decks={decks}
        decksLoaded={decksLoaded}
        path={route.path}
        onOpenDeck={open}
        onOpenNote={openNote}
        onOpenPdf={openPdf}
        onOpenFolder={openFolder}
        onStudy={(id) => go({ page: 'study', id })}
        space={spaces[route.path] ?? null}
        spaceDefaults={spaceDefaults}
        onMakeSpace={() => setSpaceTarget({ kind: 'folder', path: route.path })}
        onReviseSpace={(update) => setSpaces((now) => reviseSpace(now, route.path, update))}
        undoShortcut={undoShortcut}
        version={version}
        notify={notify}
        spaceFolders={spaceFolders}
        onDeleteSpace={() => askDeleteSpace(route.path)}
        onUnspace={() => unspace(route.path)}
        favorite={favorites.includes(route.path)}
        onStudyAll={(ids) => go({ page: 'studyFolder', path: route.path, ids })}
        onAddCards={setAddingTo}
        onSearch={() => setSearchOpen('space')}
        onStudyFolder={(path, ids) => go({ page: 'studyFolder', path, ids })}
        onGraph={(ids) => go({ page: 'graphFolder', path: route.path, ids })}
        reloadDecks={reload}
        onMoved={noteMoved}
        onImported={imported}
        onDeleteDeck={askDelete}
        onExportDeck={setExporting}
        onForgetAll={(list) => forgetMany(route.path, list)}
        onFavorite={(on) => favorite(route.path, on)}
      />
    )
  } else if (route.page === 'note') {
    content = notePage(route.path, route.line, openNote)
  } else if (route.page === 'pdf') {
    content = pdfPage(route, openNote)
  } else {
    content = <PluginPageView pluginId={route.pluginId} pageId={route.pageId} params={route.params} onLeave={() => open(null)} />
  }

  return (
    // the "?" links (HelpLink) open the help from anywhere, dialogs included
    <HelpContext.Provider value={openHelp}>
      <SharedSpacesContext.Provider value={shared}>
      <FolderRoomsContext.Provider value={folderRooms}>
      <SpaceIconsContext.Provider value={spaceIcons}>
      <SpaceBackgroundsContext.Provider value={spaceBackgrounds}>
      <PluginHostProvider base={pluginHost}>
      <div className="shell">
        <Sidebar
          decks={decks}
          activeId={'id' in route && !(route.page === 'graph' && route.id === null) ? route.id : undefined}
          onOpen={open}
          onSearch={() => setSearchOpen('everything')}
          onGraph={() => go({ page: 'graph', id: null })}
          graphOpen={route.page === 'graph' && route.id === null}
          onSettings={() => openSettings()}
          onSyncSettings={() => openSettings('sync')}
          onDeleteDeck={askDelete}
          onForgetDeck={askForget}
          onPrintDeck={printDeck}
          onPrintFolder={(folder) => setPrinting({ folder })}
          onShareDeck={(deck) => void shareDeck(deck)}
          onExportDeck={setExporting}
          onHelp={() => openHelp('getting-started')}
          activeNote={route.page === 'note' ? route.path : null}
          activePdf={route.page === 'pdf' ? route.path : null}
          activeFolder={route.page === 'folder' ? route.path : null}
          onOpenNote={openNote}
          onOpenPdf={openPdf}
          onOpenBeside={openBeside}
          onOpenFolder={openFolder}
          spaceFolders={spaceFolders}
          onDeleteSpace={askDeleteSpace}
          onUnspace={unspace}
          favoriteSpaces={shownFavorites}
          onReorderFavorites={setFavorites}
          onFavoriteSpace={favorite}
          onStudyDeck={(id) => go({ page: 'study', id })}
          onStudyFolder={(path, ids) => go({ page: 'studyFolder', path, ids })}
          onGraphFolder={(path, ids) => go({ page: 'graphFolder', path, ids })}
          onNewSpace={() => designSpace()}
          spacesOpen={route.page === 'spaces'}
          onSpaces={() => go({ page: 'spaces' })}
          calendarOpen={route.page === 'calendar'}
          onCalendar={() => go({ page: 'calendar' })}
          onNoteMoved={noteMoved}
          onImported={imported}
          settingsOpen={settingsOpen}
          activePluginPage={route.page === 'plugin' ? { pluginId: route.pluginId, pageId: route.pageId } : null}
          onOpenPluginPage={(pluginId, pageId, params) => go({ page: 'plugin', pluginId, pageId, params: params ?? {} })}
          helpOpen={helpAt !== null}
          reload={reload}
          notify={notify}
          newDeckRequest={newDeckRequest}
          resizer={
            <SidebarResizer side={appearance.sidebarSide} onResize={(sidebarWidth) => setAppearance({ sidebarWidth })} />
          }
        />

        <div className="study-workspace">
          <div className={`content ${surface ? `${styles.backdrop} ${surface.className}` : ''}`} style={surface?.style}>
            <TopBar
              crumbs={crumbs}
              canBack={history.at > 0}
              canForward={history.at < history.stack.length - 1}
              onBack={() => step(-1)}
              onForward={() => step(1)}
              onToggleSidebar={studying ? undefined : toggleSidebar}
              sidebarHidden={appearance.sidebarHidden}
              showWindowControls={!panel}
              actions={
                panels.length > 0 && (
                  <PluginPanelToggles
                    className={styles.companionToggle}
                    open={panel}
                    hidden={route.page === 'plugin' && pluginPage?.hidesPanel ? { pluginId: route.pluginId, panelId: pluginPage.hidesPanel } : null}
                    onToggle={(pluginId, panelId) =>
                      panel?.pluginId === pluginId && panel.panelId === panelId ? setPanel(null) : openPluginPanel(pluginId, panelId)
                    }
                  />
                )
              }
            />
            <UpdateNotice />
            <SharedPlace path={shownPlace} beside={split?.path ?? null} />
            <PluginNotices onOpenManager={() => openSettings('plugins')} />
            <SplitView
              pane={split}
              onChange={(pane) => (pane ? openBeside(pane) : setSplit(null))}
              onOpenMain={(pane) => (pane.page === 'note' ? openNote(pane.path) : openPdf(pane.path))}
              renderPage={(pane) => (pane.page === 'note' ? notePage(pane.path, undefined, openNoteBeside) : pdfPage(pane, openNoteBeside))}
            >
              <main key={mainKey(route)}>
                <Suspense fallback={null}>{content}</Suspense>
              </main>
            </SplitView>
          </div>

          {panel && <PluginPanelHost open={panel} onClose={() => setPanel(null)} />}
        </div>

        {searchOpen && (
          <SearchDialog
            decks={decks}
            spaceFolders={spaceFolders}
            openSpace={pageSpace}
            startInSpace={searchOpen === 'space'}
            onClose={() => setSearchOpen(null)}
            onOpenDeck={open}
            onOpenFolder={openFolder}
            onOpenNote={openNote}
            onOpenPdf={openPdf}
            onOpenCard={setEditingCard}
            onSpaces={() => go({ page: 'spaces' })}
            onGraph={() => go({ page: 'graph', id: null })}
            onCalendar={() => go({ page: 'calendar' })}
            notify={notify}
          />
        )}

        {addingTo !== null && (
          <Suspense fallback={null}>
            <AddCardsDialog
              decks={decks}
              deckId={addingTo}
              onAdded={() => void reload()}
              onClose={() => setAddingTo(null)}
              notify={notify}
            />
          </Suspense>
        )}

        {spaceTarget && (
          <SpaceOnboarding target={spaceTarget} decks={decks} defaults={spaceDefaults} onCreate={createSpace} onClose={() => setSpaceTarget(null)} />
        )}

        {deleting && (
          <DeleteDeckDialog deck={deleting} decks={decks} onConfirm={() => void removeDeck(deleting)} onClose={() => setDeleting(null)} />
        )}

        {forgetting && (
          <ForgetDeckDialog deck={forgetting} onConfirm={() => void forgetDeck(forgetting)} onClose={() => setForgetting(null)} />
        )}

        {printing && (
          <Suspense fallback={null}>
            <PrintDialog printed={printing} decks={decks} notify={notify} onClose={() => setPrinting(null)} />
          </Suspense>
        )}

        {sharing && (
          <ShareDialog
            deck={sharing}
            notify={notify}
            onClose={() => setSharing(null)}
            onExport={() => {
              setExporting(sharing)
              setSharing(null)
            }}
          />
        )}
        <SpaceActivity place={shownPlace} open={openItems} decks={decks} onOpen={openActivityItem} />
        {(shared.dialog !== null || shared.leaving !== null) && (
          <Suspense fallback={null}>
            <SharedSpaceDialogs notify={notify} reload={reload} onSettings={() => openSettings('sync')} onOpen={openFolder} onMoved={noteMoved} onShowDeck={showSharedDeck} />
          </Suspense>
        )}
        {exporting && <ExportDeckFileDialog deck={exporting} notify={notify} onClose={() => setExporting(null)} />}

        {deckFile && (
          <ImportDeckFileDialog
            preview={deckFile}
            decks={decks}
            notify={notify}
            onClose={() => setDeckFile(null)}
            onImported={async (deckId) => {
              await reload()
              open(deckId)
            }}
            onUndone={reload}
          />
        )}

        {editingCard && (
          <CardEditor
            card={editingCard}
            decks={decks}
            notify={notify}
            onClose={() => setEditingCard(null)}
            onChanged={async () => {
              setEditingCard(null)
              await reload()
            }}
          />
        )}

        {settingsOpen && (
          <Suspense fallback={null}>
            <Settings
              decks={decks}
              appearance={appearance}
              onChange={setAppearance}
              onImportDeckFile={() => void run(() => openDeckFile(setDeckFile, ankiImported, false, spaceImported))}
              onClose={() => setSettingsOpen(false)}
              initialSection={settingsSection}
              spaceDefaults={spaceDefaults}
              onSpaceDefaults={setSpaceDefaults}
              undoShortcut={undoShortcut}
              onUndoShortcut={setUndoShortcut}
              reload={reload}
              notify={notify}
            />
          </Suspense>
        )}

        {helpAt !== null && (
          <Suspense fallback={null}>
            <Help
              to={helpAt}
              onOpen={openHelp}
              onClose={() => setHelpAt(null)}
              onIntroduction={() => {
                setHelpAt(null)
                setReplayingIntroduction(true)
              }}
            />
          </Suspense>
        )}

        {introductionOpen && (
          <Suspense fallback={null}>
            <Onboarding
              onClose={() => {
                setOnboardingSeen(true)
                setReplayingIntroduction(false)
              }}
              onFinish={() => {
                setOnboardingSeen(true)
                setReplayingIntroduction(false)
                open(null)
                setTouring(true)
              }}
            />
          </Suspense>
        )}

        {touring && (
          <Suspense fallback={null}>
            <Tour onClose={() => setTouring(false)} />
          </Suspense>
        )}

        <Dialog open={deletingSpace !== null} onOpenChange={(open) => !open && setDeletingSpace(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Delete the space “{deletingSpace ? placeTitle(shared.spaces, deletingSpace) : ''}”?</DialogTitle>
              <DialogDescription>
                Its notes, files and folders go to the Trash. Its decks stay, with their cards, at the top of the sidebar.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDeletingSpace(null)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={() => {
                  if (deletingSpace) deleteSpace(deletingSpace)
                  setDeletingSpace(null)
                }}
              >
                Delete space
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <ImportProgressOverlay />
        <SubdeckMigrationOverlay />

        {/* both regions stay mounted, so screen readers announce what appears in them */}
        {createPortal(
          <>
            <div className="toast-region" role="status" aria-live="polite">
              {toast?.kind === 'ok' && <ToastMessage toast={toast} onUndo={undoToast} />}
            </div>
            <div className="toast-region" role="alert" aria-live="assertive">
              {toast?.kind === 'error' && <ToastMessage toast={toast} onUndo={undoToast} onDismiss={() => setToast(null)} />}
            </div>
          </>,
          document.body
        )}
      </div>
      </PluginHostProvider>
      </SpaceBackgroundsContext.Provider>
      </SpaceIconsContext.Provider>
      </FolderRoomsContext.Provider>
      </SharedSpacesContext.Provider>
    </HelpContext.Provider>
  )
}
