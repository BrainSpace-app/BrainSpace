import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { CardRecord, CollectionInfo, DeckFilePreview, DeckInfo, ExternalChange, ImportResult, MenuCommand, SpaceInfo } from '../../shared/api'
import { isWithin, movedPath, noteName, type NoteEntry } from '../../shared/notes'
import { spaceOfNote } from '../../shared/spaces'
import { useAppearance } from './appearance'
import { backup, exportCsv, importApkg, importCsv, importSummary } from './data'
import { hasChildren, subtreeIds } from './decks'
import { useRun } from './hooks'
import { onNotesChanged } from './noteSession'
import { useSetting } from './settings'
import { listenForShortcuts } from './windowShortcuts'
import { hasOwnTitleBar, platform } from './platform'
import { listenForScrolling } from './wheelScroll'
import { AddCardsDialog } from './components/AddCardsDialog'
import { CardEditor } from './components/Cards'
import { DeleteDeckDialog, ForgetDeckDialog } from './components/DeckDialogs'
import { ExportDeckFileDialog, ImportDeckFileDialog, openDeckFile } from './components/DeckFileDialogs'
import { ImportProgressOverlay } from './components/ImportProgress'
import { PrintDialog } from './components/PrintDialog'
import { HelpContext } from './components/HelpLink'
import { CircleHelp, Network } from 'lucide-react'
import { GearIcon, Logo, NoteIcon, StudyIcon } from './components/Icons'
import { SearchField } from './components/SearchField'
import { SearchResults } from './components/SearchResults'
import { SpaceSidebar } from './components/SpaceSidebar'
import { SidebarResizer } from './components/SidebarResizer'
import { Button } from './components/shadcn/button'
import { TopBar, WindowControls, type Crumb } from './components/TopBar'
import { UpdateNotice } from './components/UpdateNotice'
import styles from './css/App.module.css'
import { Dashboard } from './views/Dashboard'
import { CardGraph } from './views/CardGraph'
import { Settings, type SettingsSectionId } from './views/Settings'
import { Study } from './views/Study'
import { Help } from './views/Help'
import { Note } from './views/Note'
import { SpaceOverview } from './views/SpaceOverview'
import { Spaces } from './views/Spaces'
import { errorMessage, type Notify } from './util'
import { useContributions } from './plugins/registry'
import { PluginHostProvider, type HostBase } from './plugins/host'
import { startPluginLoader } from './plugins/loader'
import { PluginNotices } from './plugins/PluginNotices'
import { PluginPageView, PluginPanelHost, PluginPanelToggles, usePluginPageTitle, type OpenPanel } from './plugins/slots'

/**
 * What the main area shows. Decks, study sessions and notes are in the space their deck or notes folder belongs to,
 * found from the deck or the path, so a page always shows the space it is in now.
 */
type Route =
  /** The start screen: all spaces. */
  | { page: 'spaces' }
  | { page: 'space'; id: number }
  | { page: 'deck'; id: number }
  | { page: 'study'; id: number }
  /** A page of a plug-in (`register.page`). */
  | { page: 'plugin'; pluginId: string; pageId: string; params: Record<string, unknown> }
  /** `line`: where to start in the note (from 1), e.g. a search result's. */
  | { page: 'note'; path: string; line?: number }
  /** The card graph of a deck, or of all decks. */
  | { page: 'graph'; id: number | null }

const HOME: Route = { page: 'spaces' }

/** The note opened last in each space, by space id. */
const readLastNotes = (stored: unknown): Record<string, string> =>
  stored && typeof stored === 'object' && !Array.isArray(stored)
    ? Object.fromEntries(Object.entries(stored).filter((e): e is [string, string] => typeof e[1] === 'string'))
    : {}

interface Toast {
  id: number
  message: string
  kind: 'ok' | 'error'
  undo?: () => Promise<void>
}

const mainKey = (route: Route): string =>
  route.page === 'plugin' ? `plugin:${route.pluginId}/${route.pageId}` : route.page + ('id' in route ? route.id : '')

export function App() {
  const [appearance, setAppearance] = useAppearance()
  // pages visited, for back and forward
  const [history, setHistory] = useState<{ stack: Route[]; at: number }>({ stack: [HOME], at: 0 })
  const route = history.stack[history.at]
  const [decks, setDecks] = useState<DeckInfo[]>([])
  const [spaces, setSpaces] = useState<SpaceInfo[]>([])
  const [collections, setCollections] = useState<CollectionInfo[]>([])
  const [notes, setNotes] = useState<NoteEntry[]>([])
  const [lastNotes, setLastNotes] = useSetting('lastNotes', readLastNotes)
  /** Bumped on every reload, so pages refetch their cards and statistics. */
  const [version, setVersion] = useState(0)
  const [editingCard, setEditingCard] = useState<CardRecord | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId>('appearance')
  const openSettings = (section: SettingsSectionId = 'appearance'): void => {
    setSettingsSection(section)
    setSettingsOpen(true)
  }
  /** The plug-in panel beside the page, one at a time. */
  const [panel, setPanel] = useState<OpenPanel | null>(null)
  const panelRequests = useRef(0)
  const panels = useContributions('panel')
  /** Where the help is open over the app, e.g. "studying" or a section of it, "studying#deck-options". */
  const [helpAt, setHelpAt] = useState<string | null>(null)
  /** The deck the "Add cards" dialog opens with, while it is open. */
  const [addingTo, setAddingTo] = useState<number | null>(null)
  /** The deck waiting for the user to confirm deleting it. */
  const [deleting, setDeleting] = useState<DeckInfo | null>(null)
  /** The deck waiting for the user to confirm forgetting its progress. */
  const [forgetting, setForgetting] = useState<DeckInfo | null>(null)
  /** The deck whose print dialog is open. */
  const [printing, setPrinting] = useState<DeckInfo | null>(null)
  /** The deck whose share dialog (saving it as a deck file) is open. */
  const [sharing, setSharing] = useState<DeckInfo | null>(null)
  /** The deck file opened to import, while its dialog is open. */
  const [deckFile, setDeckFile] = useState<DeckFilePreview | null>(null)
  const [deckFileSpace, setDeckFileSpace] = useState<SpaceInfo | null>(null)
  /** What is typed in the start screen's search. */
  const [query, setQuery] = useState('')
  const [toast, setToast] = useState<Toast | null>(null)
  const toastId = useRef(0)

  const notify = useCallback<Notify>((message, kind = 'ok', undo) => {
    // also where the start check (smoke.ts) sees errors that are handled by showing them
    if (kind === 'error') console.error(message)
    const id = ++toastId.current
    setToast({ id, message, kind, undo })
    // leave time to reach the Undo button
    setTimeout(() => setToast((t) => (t?.id === id ? null : t)), undo ? 7000 : 3500)
  }, [])

  const reload = useCallback(async () => {
    const [nextDecks, nextSpaces, nextCollections] = await Promise.all([window.api.decks(), window.api.spaces(), window.api.collections()])
    setDecks(nextDecks)
    setSpaces(nextSpaces)
    setCollections(nextCollections)
    setVersion((v) => v + 1)
  }, [])

  /** Folder changes also update the decks filed inside them. */
  const reloadNotes = useCallback(async () => {
    const [tree, nextSpaces, nextDecks] = await Promise.all([window.api.noteTree(), window.api.spaces(), window.api.decks()])
    setDecks(nextDecks)
    setNotes(tree)
    setSpaces(nextSpaces)
  }, [])

  useEffect(() => {
    reload().catch((e) => notify(errorMessage(e), 'error'))
  }, [reload, notify])

  // the notes can change in Finder or another editor: look again whenever the window comes back
  useEffect(() => {
    const refresh = (): void => void reloadNotes().catch(() => {})
    refresh()
    window.addEventListener('focus', refresh)
    const stop = onNotesChanged(refresh)
    return () => {
      stop()
      window.removeEventListener('focus', refresh)
    }
  }, [reloadNotes])

  useEffect(() => startPluginLoader(), [])

  // an AI assistant changed cards through MCP: show it (a burst of changes reloads once)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const off = window.api.onDataChanged(() => {
      clearTimeout(timer)
      timer = setTimeout(() => reload().catch(() => {}), 300)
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

  const deckOf = (id: number | null): DeckInfo | undefined => decks.find((d) => d.id === id)
  const spaceById = (id: number | null): SpaceInfo | undefined => spaces.find((s) => s.id === id)

  const routeDeck = route.page === 'deck' || route.page === 'study' || route.page === 'graph' ? route.id : null

  /** The space the page is in, if any. */
  const space: SpaceInfo | undefined =
    route.page === 'space'
      ? spaceById(route.id)
      : routeDeck !== null
        ? spaceById(deckOf(routeDeck)?.spaceId ?? null)
        : route.page === 'note'
          ? spaceOfNote(spaces, route.path)
          : undefined

  const showDeckFile = (preview: DeckFilePreview): void => {
    setDeckFileSpace(space ?? null)
    setDeckFile(preview)
  }

  // the open deck or space was deleted: go back to the start screen
  const routeSpace = route.page === 'space' ? route.id : null
  useEffect(() => {
    if (routeDeck !== null && decks.length > 0 && !decks.some((d) => d.id === routeDeck)) go(HOME)
  }, [decks, routeDeck])
  useEffect(() => {
    if (routeSpace !== null && version > 0 && !spaces.some((s) => s.id === routeSpace)) go(HOME)
  }, [spaces, routeSpace, version])

  // remember the note opened last in its space, for "Continue reading"
  const notePath = route.page === 'note' ? route.path : null
  useEffect(() => {
    if (notePath && space && lastNotes[space.id] !== notePath) setLastNotes((all) => ({ ...all, [space.id]: notePath }))
  }, [notePath, space?.id])

  const go = (next: Route): void =>
    setHistory(({ stack, at }) => {
      if (JSON.stringify(stack[at]) === JSON.stringify(next)) return { stack, at }
      const kept = [...stack.slice(0, at + 1), next].slice(-100)
      return { stack: kept, at: kept.length - 1 }
    })
  const step = (by: -1 | 1): void =>
    setHistory(({ stack, at }) => ({ stack, at: Math.min(Math.max(at + by, 0), stack.length - 1) }))
  const open = (id: number): void => go({ page: 'deck', id })
  const openSpace = (id: number): void => go({ page: 'space', id })
  const openHelp = (to: string): void => setHelpAt(to)
  const toggleSidebar = (): void => setAppearance({ sidebarHidden: !appearance.sidebarHidden })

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
  const [searchRequest, setSearchRequest] = useState(0)
  const run = useRun(notify)
  const ankiImported = useCallback(
    async (result: ImportResult): Promise<void> => {
      notify(importSummary(result))
      await reload()
    },
    [notify, reload]
  )
  const onMenu = useRef<(command: MenuCommand) => void>(() => {})
  onMenu.current = (command) => {
    // the deck that is open, if any, for the commands about "the current deck"
    const current = routeDeck
    const showSidebar = (): void => {
      if (appearance.sidebarHidden) setAppearance({ sidebarHidden: false })
    }
    const actions: Record<MenuCommand, () => void> = {
      addCards: () => setAddingTo(current ?? space?.deckIds[0] ?? decks[0]?.id ?? null),
      newDeck: () => {
        showSidebar()
        setNewDeckRequest((n) => n + 1)
      },
      importApkg: () => void run(() => importApkg(notify, reload, space?.id ?? null)),
      importCsv: () =>
        current === null ? notify('Open the deck to import into first') : void run(() => importCsv(current, notify, reload)),
      exportDeck: () => void run(() => exportCsv(current, notify)),
      exportAll: () => void run(() => exportCsv(null, notify)),
      importDeckFile: () => void run(() => openDeckFile(showDeckFile, ankiImported)),
      exportDeckFile: () => {
        const deck = deckOf(current)
        if (deck) setSharing(deck)
        else notify('Open the deck to share first')
      },
      print: () => {
        const deck = deckOf(current)
        if (deck) setPrinting(deck)
        else notify('Open the deck to print first')
      },
      backup: () => void run(() => backup(notify)),
      settings: () => openSettings(),
      toggleSidebar,
      allDecks: () => go(HOME),
      back: () => step(-1),
      forward: () => step(1),
      search: () => {
        if (space) showSidebar()
        else go(HOME)
        setSearchRequest((n) => n + 1)
      },
      study: () => (current === null ? notify('Open a deck to study first') : go({ page: 'study', id: current })),
      help: () => openHelp('getting-started')
    }
    actions[command]()
  }
  useEffect(() => window.api.onMenu((command) => onMenu.current(command)), [])

  // a deck file opened in Finder, now or before the window loaded
  useEffect(() => {
    const open = (): void =>
      void run(() =>
        openDeckFile(
          (preview) => {
            setDeckFileSpace(null)
            setDeckFile(preview)
          },
          ankiImported,
          true
        )
      )
    open()
    return window.api.onDeckFileOpened(open)
  }, [run, ankiImported])

  // off the Mac the window catches some shortcuts itself: on Linux, which has no application menu, the menu's, and
  // on both Linux and Windows the system's own (full screen, quit and close on Linux); see shared/shortcuts.ts
  useEffect(() => {
    if (platform === 'darwin') return
    return listenForShortcuts(window, platform, (action) => void window.api.windowAction(action), (command) => onMenu.current(command))
  }, [])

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

  const noteMoved = (from: string, to: string | null): void => {
    setHistory(({ stack, at }) => ({
      at,
      stack: stack.map((r): Route => {
        if (r.page !== 'note' || !isWithin(r.path, from)) return r
        return to === null ? HOME : { ...r, path: movedPath(r.path, from, to) }
      })
    }))
    setLastNotes((all) =>
      Object.fromEntries(
        Object.entries(all).flatMap(([id, path]) => (!isWithin(path, from) ? [[id, path]] : to === null ? [] : [[id, movedPath(path, from, to)]]))
      )
    )
  }

  const openPluginPanel = (pluginId: string, panelId: string, request?: unknown): void =>
    setPanel({ pluginId, panelId, request: request ?? null, requestId: ++panelRequests.current })
  const leavePluginPage = (): void => (history.at > 0 ? step(-1) : go(HOME))

  const pluginHost: HostBase = {
    decks,
    deck: routeDeck !== null ? deckOf(routeDeck) ?? null : null,
    notify,
    reload,
    openDeck: (id) => (id === null ? go(HOME) : open(id)),
    study: (id) => go({ page: 'study', id }),
    openPage: (pluginId, pageId, params) => go({ page: 'plugin', pluginId, pageId, params: params ?? {} }),
    closePage: () => route.page === 'plugin' && leavePluginPage(),
    openPanel: openPluginPanel,
    closePanel: () => setPanel(null),
    openSettings: () => openSettings(),
    windowControls: hasOwnTitleBar && panel ? <WindowControls /> : undefined
  }

  const pluginPage = usePluginPageTitle(route.page === 'plugin' ? route.pluginId : '', route.page === 'plugin' ? route.pageId : '')

  // where the page is: All spaces / the space / parent decks or folders / the deck or note (/ Study)
  const crumbs: Crumb[] = [{ label: 'All spaces', icon: <Logo />, onClick: route.page === 'spaces' ? undefined : () => go(HOME) }]
  if (route.page === 'plugin') crumbs.push({ label: pluginPage?.title ?? 'Plug-in', icon: pluginPage?.icon })
  else if (route.page === 'space' && space) crumbs.push({ label: space.name })
  else if (route.page === 'note') {
    const folder = space ? space.notesFolder.split('/') : []
    const parts = route.path.split('/').slice(folder.length)
    if (space) crumbs.push({ label: space.name, onClick: () => openSpace(space.id) })
    else crumbs.push({ label: 'Notes', icon: <NoteIcon /> })
    crumbs.push(...parts.map((part) => ({ label: noteName(part) })))
  } else if (route.page !== 'spaces' && route.page !== 'space') {
    const path: DeckInfo[] = []
    for (let d = deckOf(route.id); d; d = deckOf(d.parentId)) path.unshift(d)
    const last = route.page === 'deck' ? path.length - 1 : path.length
    if (route.id !== null) crumbs.push(space ? { label: space.name, onClick: () => openSpace(space.id) } : { label: 'Not in a space' })
    path.forEach((d, i) =>
      crumbs.push({ label: d.name, icon: d.icon ? <span className="crumb-emoji">{d.icon}</span> : undefined, onClick: i < last ? () => open(d.id) : undefined })
    )
    if (route.page === 'study') crumbs.push({ label: 'Study', icon: <StudyIcon /> })
    if (route.page === 'graph') crumbs.push({ label: 'Card graph' })
  }

  let content: ReactNode
  if (route.page === 'spaces') {
    content = query.trim() ? (
      <div className={styles.searchPage}>
        <SearchResults
          query={query}
          scope={null}
          spaces={spaces}
          decks={decks}
          onOpenSpace={(id) => {
            setQuery('')
            openSpace(id)
          }}
          onOpenDeck={(id) => {
            setQuery('')
            open(id)
          }}
          onOpenNote={(path, line) => {
            setQuery('')
            openNote(path, line)
          }}
          onOpenCard={setEditingCard}
          notify={notify}
        />
      </div>
    ) : (
      <Spaces
        spaces={spaces}
        collections={collections}
        decks={decks}
        notes={notes}
        onOpenSpace={openSpace}
        onOpenDeck={open}
        onOpenNote={openNote}
        onStudy={(id) => go({ page: 'study', id })}
        reload={reload}
        notify={notify}
        newSpaceRequest={newDeckRequest}
      />
    )
  } else if (route.page === 'space') {
    content = space && (
      <SpaceOverview
        space={space}
        decks={decks}
        notes={notes}
        lastNote={lastNotes[space.id] ?? null}
        onStudy={(id) => go({ page: 'study', id })}
        onOpenDeck={open}
        onOpenNote={openNote}
        reload={reload}
        notify={notify}
      />
    )
  } else if (route.page === 'deck') {
    content = (
      <Dashboard
        decks={decks}
        deckId={route.id}
        version={version}
        layout={appearance.subdecks}
        onOpen={(id) => (id === null ? go(space ? { page: 'space', id: space.id } : HOME) : open(id))}
        onStudy={(id) => go({ page: 'study', id })}
        onGraph={(id) => go({ page: 'graph', id })}
        onAdd={(id) => setAddingTo(id ?? decks[0]?.id ?? null)}
        onDeleteDeck={askDelete}
        onForgetDeck={askForget}
        onPrintDeck={setPrinting}
        onShareDeck={setSharing}
        onImportDeckFile={() => void run(() => openDeckFile(showDeckFile, ankiImported))}
        onOpenNote={openNote}
        reload={reload}
        notify={notify}
      />
    )
  } else if (route.page === 'graph') {
    content = (
      <CardGraph
        key={route.id ?? 'all'}
        deckId={route.id}
        onEditCard={setEditingCard}
        onAnswered={() => void reload()}
        notify={notify}
      />
    )
  } else if (route.page === 'study') {
    const deck = deckOf(route.id)
    content = deck && (
      <Study
        key={deck.id}
        deckId={deck.id}
        deckName={deck.name}
        onDone={() => open(deck.id)}
        onChanged={() => void reload()}
        notify={notify}
      />
    )
  } else if (route.page === 'note') {
    const { path } = route
    content = (
      <Note key={path} path={path} name={noteName(path.split('/').at(-1)!)} line={route.line} notify={notify} onOpenNote={openNote}
        onRenamed={(from, to) => {
          noteMoved(from, to)
          void reloadNotes()
        }} />
    )
  } else {
    content = <PluginPageView pluginId={route.pluginId} pageId={route.pageId} params={route.params} onLeave={leavePluginPage} />
  }

  const workspace = (
    <div className="study-workspace">
      <div className="content">
        <TopBar
          crumbs={crumbs}
          canBack={history.at > 0}
          canForward={history.at < history.stack.length - 1}
          onBack={() => step(-1)}
          onForward={() => step(1)}
          onToggleSidebar={space ? toggleSidebar : undefined}
          sidebarHidden={appearance.sidebarHidden}
          showWindowControls={!panel}
          actions={
            <>
              {route.page === 'spaces' && <>
                <SearchField className={styles.homeSearch} value={query} onChange={setQuery}
                  placeholder="Search all spaces" focusRequest={searchRequest} />
                <Button variant="ghost" size="icon-sm" aria-label="Card graph" title="Card graph"
                  onClick={() => go({ page: 'graph', id: null })}>
                  <Network />
                </Button>
                <Button variant="ghost" size="icon-sm" className={styles.settingsToggle}
                  aria-label="App settings" title="App settings" onClick={() => openSettings()}>
                  <GearIcon />
                </Button>
              </>}
              <Button variant="ghost" size="icon-sm" aria-label="Help" title="Help" onClick={() => openHelp('getting-started')}>
                <CircleHelp />
              </Button>
              {panels.length > 0 && (
                <PluginPanelToggles
                  className={styles.companionToggle}
                  open={panel}
                  onToggle={(pluginId, panelId) =>
                    panel?.pluginId === pluginId && panel.panelId === panelId ? setPanel(null) : openPluginPanel(pluginId, panelId)
                  }
                />
              )}
            </>
          }
        />
        <UpdateNotice />
        <PluginNotices onOpenManager={() => openSettings('plugins')} />
        <main key={mainKey(route)}>{content}</main>
      </div>

      {panel && <PluginPanelHost open={panel} onClose={() => setPanel(null)} />}
    </div>
  )

  return (
    // the "?" links (HelpLink) open the help from anywhere, dialogs included
    <HelpContext.Provider value={openHelp}>
      <PluginHostProvider base={pluginHost}>
        {space ? (
          <div className="shell" inert={settingsOpen}>
            <SpaceSidebar
              space={space}
              spaces={spaces}
              decks={decks}
              notes={notes}
              overviewOpen={route.page === 'space'}
              activeDeckId={routeDeck}
              activeNote={notePath}
              onAllSpaces={() => go(HOME)}
              onOverview={() => openSpace(space.id)}
              onOpenSpace={openSpace}
              onOpenDeck={open}
              onOpenNote={openNote}
              onOpenCard={setEditingCard}
              onNoteMoved={noteMoved}
              onDeleteDeck={askDelete}
              onForgetDeck={askForget}
              onPrintDeck={setPrinting}
              onShareDeck={setSharing}
              onImportDeckFile={() => void run(() => openDeckFile(showDeckFile, ankiImported))}
              reload={reload}
              reloadNotes={reloadNotes}
              notify={notify}
              newDeckRequest={newDeckRequest}
              searchRequest={searchRequest}
              resizer={<SidebarResizer side={appearance.sidebarSide} onResize={(sidebarWidth) => setAppearance({ sidebarWidth })} />}
            />
            {workspace}
          </div>
        ) : (
          <div className={styles.bare} inert={settingsOpen}>{workspace}</div>
        )}

        {settingsOpen && (
          <Settings
            decks={decks}
            appearance={appearance}
            onChange={setAppearance}
            onImportDeckFile={() => void run(() => openDeckFile(showDeckFile, ankiImported))}
            onClose={() => setSettingsOpen(false)}
            initialSection={settingsSection}
            reload={reload}
            notify={notify}
          />
        )}

        {addingTo !== null && (
          <AddCardsDialog
            decks={decks}
            deckId={addingTo}
            onAdded={() => void reload()}
            onClose={() => setAddingTo(null)}
            notify={notify}
          />
        )}

        {deleting && (
          <DeleteDeckDialog deck={deleting} decks={decks} onConfirm={() => void removeDeck(deleting)} onClose={() => setDeleting(null)} />
        )}

        {forgetting && (
          <ForgetDeckDialog deck={forgetting} onConfirm={() => void forgetDeck(forgetting)} onClose={() => setForgetting(null)} />
        )}

        {printing && <PrintDialog deck={printing} decks={decks} notify={notify} onClose={() => setPrinting(null)} />}

        {sharing && <ExportDeckFileDialog deck={sharing} notify={notify} onClose={() => setSharing(null)} />}

        {deckFile && (
          <ImportDeckFileDialog
            preview={deckFile}
            space={deckFileSpace}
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

        {helpAt !== null && <Help to={helpAt} onOpen={openHelp} onClose={() => setHelpAt(null)} />}

        <ImportProgressOverlay />

        {toast && (
          <div className={`toast ${toast.kind} ${styles.toast}`} role="status">
            {toast.message}
            {toast.undo && (
              <button
                className="toast-undo"
                onClick={() => {
                  const undo = toast.undo!
                  setToast(null)
                  undo().catch((e) => notify(errorMessage(e), 'error'))
                }}
              >
                Undo
              </button>
            )}
          </div>
        )}
      </PluginHostProvider>
    </HelpContext.Provider>
  )
}
