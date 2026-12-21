import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { CalendarDays, CircleHelpIcon, FileTextIcon, Folder as FolderIcon, House, NetworkIcon, Presentation, SearchIcon, SettingsIcon, LayoutGrid } from 'lucide-react'
import { SyncIndicator } from './SyncIndicator'
import type { CardRecord, DeckInfo } from '../../../shared/api'
import type { ImportedIntoFolder } from '../../../shared/spaceFile'
import { isWithin, noteName, parentPath, foldersIn, type NoteFolder, type NoteMatch } from '../../../shared/notes'
import type { PdfMatch } from '../../../shared/pdfs'
import type { OpenPane } from '../splitView'
import { displayPath, totals } from '../decks'
import {
  extractDroppedItems,
  FAVORITE_TYPE,
  getActiveCarried,
  hasCarried,
  hasExternalFiles,
  hasFavoriteDrag,
  isDragOutside,
  readCarried,
  setActiveCarried,
  type CarriedItem
} from '../dragItem'
import { useRun } from '../hooks'
import { notesChanged, rereadOpenNote, saveOpenNote } from '../noteSession'
import { isMobile, keys } from '../platform'
import { PluginNavSection } from '../plugins/slots'
import { copyDroppedFiles } from '../sidebarDrop'
import { errorMessage, previewText, type Notify } from '../util'
import { ContentTree } from './ContentTree'
import { CopyProgress, useCopyProgress } from './CopyProgress'
import { CreateButtons } from './CreateButtons'
import { useFolderRooms } from '../folderRooms'
import { cappedCounts, dueIn } from '../../../shared/folderLimits'
import { Logo } from './Icons'
import { SpaceIcon } from './SpaceIcon'
import styles from '../css/Sidebar.module.css'
import { DeckIcon } from './ui'

const FOLDER_RESULTS = 8
const CARD_RESULTS = 12
const NOTE_RESULTS = 8
const PDF_RESULTS = 8

/** The sidebar: search, unified tree of decks, folders and notes, and settings. */
export function Sidebar({
  decks,
  activeId,
  onOpen,
  onOpenCard,
  onGraph,
  graphOpen,
  onSettings,
  onSyncSettings,
  onHelp,
  onDeleteDeck,
  onForgetDeck,
  onPrintDeck,
  onShareDeck,
  onExportDeck,

  activeNote,
  onOpenNote,
  activePdf = null,
  onOpenPdf,
  onOpenBeside,
  activeFolder,
  onOpenFolder,
  spaceFolders,
  onDeleteSpace,
  onUnspace,
  favoriteSpaces = [],
  onReorderFavorites,
  onFavoriteSpace,
  onStudyDeck,
  onStudyFolder,
  onGraphFolder,
  onCreateSpace,
  spacesOpen = false,
  onSpaces = () => {},
  calendarOpen = false,
  onCalendar = () => {},
  onNoteMoved,
  onImported,
  settingsOpen,
  activePluginPage,
  onOpenPluginPage,
  helpOpen,
  reload,
  notify,
  resizer,
  newDeckRequest,
  searchRequest
}: {
  decks: DeckInfo[]
  /** The deck whose dashboard is shown; null for "All decks", undefined for other pages. */
  activeId: number | null | undefined
  onOpen: (id: number | null) => void
  onOpenCard: (card: CardRecord) => void
  onGraph: () => void
  graphOpen: boolean
  onSettings: () => void
  onSyncSettings: () => void
  onHelp: () => void
  /** Asks to delete a deck, with its subdecks and cards. */
  onDeleteDeck: (deck: DeckInfo) => void
  /** Asks to make all cards of a deck new again. */
  onForgetDeck: (deck: DeckInfo) => void
  /** Opens the dialog to print a deck as a PDF study sheet. */
  onPrintDeck: (deck: DeckInfo) => void
  /** Shares the deck with people through the sync server. */
  onShareDeck: (deck: DeckInfo) => void
  /** Opens the dialog to save a deck as a deck file, to share it. */
  onExportDeck: (deck: DeckInfo) => void

  activeNote: string | null
  onOpenNote: (path: string, line?: number) => void
  activePdf?: string | null
  onOpenPdf?: (path: string, page?: number, annotationId?: string | null) => void
  /** Opens a note or PDF in the split view, next to the page that is open. */
  onOpenBeside?: (pane: OpenPane) => void
  /** The folder whose page is open. */
  activeFolder: string | null
  onOpenFolder: (path: string) => void
  /** The folders that have a space. */
  spaceFolders?: ReadonlySet<string>
  onDeleteSpace?: (path: string) => void
  onUnspace?: (path: string) => void
  onStudyDeck?: (id: number) => void
  onStudyFolder?: (path: string, deckIds: number[]) => void
  onGraphFolder?: (path: string, deckIds: number[]) => void
  /** Makes a new folder a space and opens it. */
  onCreateSpace?: (path: string) => void
  /** The spaces kept at the top. */
  favoriteSpaces?: readonly string[]
  /** Saves a new order for the favorite spaces. */
  onReorderFavorites?: (next: string[]) => void
  /** Adds or removes a space from favorites. */
  onFavoriteSpace?: (path: string, on: boolean) => void
  /** Whether the page of all spaces is open. */
  spacesOpen?: boolean
  onSpaces?: () => void
  /** Whether the calendar is open. */
  calendarOpen?: boolean
  onCalendar?: () => void
  /** A note or folder was renamed (`to`, its new path) or moved to the Trash (`to` null). */
  onNoteMoved: (from: string, to: string | null) => void
  /** Something was imported into a folder (dropped on a row, or from its menu). */
  onImported?: (result: ImportedIntoFolder) => void
  settingsOpen: boolean
  /** The plug-in page that is open, to mark its entry. */
  activePluginPage: { pluginId: string; pageId: string } | null
  onOpenPluginPage: (pluginId: string, pageId: string, params?: Record<string, unknown>) => void
  helpOpen: boolean
  reload: () => Promise<void>
  notify: Notify
  /** The handle on the sidebar's edge to change its width. */
  resizer: ReactNode
  /** Bumped by the menu's New Deck… */
  newDeckRequest: number
  /** Bumped by the menu's Search (⌘K). */
  searchRequest: number
}) {
  const [query, setQuery] = useState('')
  const [cards, setCards] = useState<CardRecord[]>([])
  const [notes, setNotes] = useState<NoteMatch[]>([])
  const [pdfs, setPdfs] = useState<PdfMatch[]>([])
  const [folders, setFolders] = useState<NoteFolder[]>([])
  const searchInput = useRef<HTMLInputElement>(null)
  const [deckClicks, setDeckClicks] = useState(0)
  const [noteClicks, setNoteClicks] = useState(0)
  const [folderClicks, setFolderClicks] = useState(0)
  const [spaceClicks, setSpaceClicks] = useState(0)
  const [draggedFav, setDraggedFav] = useState<string | null>(null)
  const [favDrop, setFavDrop] = useState<{ path: string; kind: 'into' | 'before' | 'after' } | null>(null)
  const [favHeaderDrop, setFavHeaderDrop] = useState(false)
  const [allDecksDrop, setAllDecksDrop] = useState(false)
  const [copyTarget, setCopyTarget] = useState('Contents')
  const { copying, start: startCopy } = useCopyProgress()
  const run = useRun(notify)

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const clear = (): void => {
      setDraggedFav(null)
      setFavDrop(null)
      setFavHeaderDrop(false)
      setAllDecksDrop(false)
    }
    const scheduleClear = (): void => {
      clearTimeout(timer)
      timer = setTimeout(clear, 0)
    }
    window.addEventListener('dragend', clear, true)
    window.addEventListener('drop', scheduleClear, true)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('dragend', clear, true)
      window.removeEventListener('drop', scheduleClear, true)
    }
  }, [])

  const canMoveIntoFavorite = (item: CarriedItem, targetFolder: string): boolean => {
    if (item.kind === 'image') return false
    if (item.kind === 'deck') {
      const deck = decks.find((d) => d.id === item.id)
      return !deck || deck.parentId !== null || (deck.folderPath ?? '') !== targetFolder
    }
    if (parentPath(item.path) === targetFolder) return false
    return !(item.kind === 'folder' && isWithin(targetFolder, item.path))
  }

  const moveItemIntoFavorite = (item: CarriedItem, targetFolder: string): void => {
    if (!canMoveIntoFavorite(item, targetFolder)) return
    if (item.kind === 'deck') {
      const deck = decks.find((d) => d.id === item.id)
      const prevParentId = deck?.parentId ?? null
      const prevFolder = deck?.folderPath ?? null
      return void run(async () => {
        await window.api.moveDeckToFolder(item.id, targetFolder)
        await reload()
        notesChanged()
        notify(`Moved “${deck?.name ?? 'deck'}” into “${noteName(targetFolder.split('/').at(-1)!)}”`, 'ok', async () => {
          if (prevParentId !== null) await window.api.moveDeck(item.id, prevParentId)
          else await window.api.moveDeckToFolder(item.id, prevFolder)
          await reload()
          notesChanged()
        })
      })
    }
    if (item.kind === 'image') return
    const prevFolder = parentPath(item.path)
    const itemName = item.path.split('/').at(-1)?.replace(/\.md$/i, '') ?? item.path
    void run(async () => {
      await saveOpenNote()
      const to = await window.api.moveNote(item.path, targetFolder)
      await reload()
      notesChanged()
      if (to !== item.path) onNoteMoved(item.path, to)
      await rereadOpenNote()
      notify(`Moved “${itemName}” into “${noteName(targetFolder.split('/').at(-1)!)}”`, 'ok', async () => {
        await saveOpenNote()
        const back = await window.api.moveNote(to, prevFolder)
        await reload()
        notesChanged()
        if (back !== to) onNoteMoved(to, back)
        await rereadOpenNote()
      })
    })
  }

  const dropOnFavorite = (e: DragEvent, targetPath: string): void => {
    const favSource = draggedFav ?? e.dataTransfer.getData(FAVORITE_TYPE)
    if (favSource && onReorderFavorites && favSource !== targetPath && favoriteSpaces.includes(favSource)) {
      e.preventDefault()
      e.stopPropagation()
      const position = favDrop?.path === targetPath && favDrop.kind === 'after' ? 'after' : 'before'
      const without = favoriteSpaces.filter((p) => p !== favSource)
      const at = without.indexOf(targetPath)
      if (at >= 0) {
        without.splice(position === 'after' ? at + 1 : at, 0, favSource)
        onReorderFavorites(without)
      }
      setDraggedFav(null)
      setFavDrop(null)
      return
    }
    const carried = readCarried(e.dataTransfer)
    if (carried) {
      e.preventDefault()
      e.stopPropagation()
      setFavDrop(null)
      setActiveCarried(null)
      moveItemIntoFavorite(carried, targetPath)
      return
    }
    if (hasExternalFiles(e.dataTransfer)) {
      const dropped = extractDroppedItems(e.dataTransfer)
      e.preventDefault()
      e.stopPropagation()
      setFavDrop(null)
      if (!dropped.length) return
      setCopyTarget(`“${noteName(targetPath.split('/').at(-1)!)}”`)
      void copyDroppedFiles(dropped, targetPath, {
        copy: { start: startCopy },
        notify,
        onImported,
        onRemoved: (removed) => {
          for (const path of removed) onNoteMoved(path, null)
        }
      })
    }
  }

  useEffect(() => {
    if (!searchRequest) return
    searchInput.current?.focus()
    searchInput.current?.select()
  }, [searchRequest])

  useEffect(() => {
    if (!query.trim()) {
      setNotes([])
      setPdfs([])
      setFolders([])
      return setCards([])
    }
    const timer = setTimeout(() => {
      window.api
        .searchCards(query, null)
        .then(setCards)
        .catch((e) => notify(errorMessage(e), 'error'))
      // notes, PDFs and folders are files on the computer: not in the mobile app
      if (!isMobile) {
        window.api.searchNotes(query).then(setNotes, () => setNotes([]))
        window.api.searchPdfs(query).then(setPdfs, () => setPdfs([]))
        window.api.noteTree().then((tree) => setFolders(foldersIn(tree)), () => setFolders([]))
      }
    }, 150)
    return () => clearTimeout(timer)
  }, [query, notify])

  const q = query.trim().toLowerCase()
  const deckResults = q ? decks.filter((d) => d.path.toLowerCase().includes(q)) : []
  const matching = q ? folders.filter((f) => f.path.toLowerCase().includes(q)) : []
  const spaceResults = matching.filter((f) => spaceFolders?.has(f.path))
  const folderResults = matching.filter((f) => !spaceFolders?.has(f.path))
  const all = totals(decks)
  const rooms = useFolderRooms()

  return (
    <aside className={`app-sidebar ${styles.sidebar}`}>
      {resizer}
      <div className="brand">
        <Logo />
        BrainSpace
      </div>

      <label className="search">
        <SearchIcon size={18} />
        <input
          ref={searchInput}
          type="search"
          aria-label="Search decks, spaces, folders, cards & notes"
          placeholder="Search…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setQuery('')
            if (e.key === 'Enter' && deckResults[0]) {
              onOpen(deckResults[0].id)
              setQuery('')
            }
          }}
        />
        <kbd>{keys('⌘K')}</kbd>
      </label>

      {q ? (
        <div className="tree search-results">
          <div className="tree-label">Decks</div>
          {deckResults.length === 0 && <p className="muted small tree-empty">No decks match.</p>}
          {deckResults.slice(0, 8).map((d) => (
            <button
              key={d.id}
              className="result"
              onClick={() => {
                onOpen(d.id)
                setQuery('')
              }}
            >
              <DeckIcon deck={d} />
              <span className="result-text">
                <span>{d.name}</span>
                {d.parentId !== null && <span className="muted small">{displayPath(d.path)}</span>}
              </span>
            </button>
          ))}
          {spaceResults.length > 0 && <div className="tree-label">Spaces</div>}
          {spaceResults.slice(0, FOLDER_RESULTS).map((f) => (
            <button
              key={f.path}
              className="result"
              title={f.path}
              onClick={() => {
                onOpenFolder(f.path)
                setQuery('')
              }}
            >
              <span className="tree-icon">
                <SpaceIcon path={f.path} size={16} />
              </span>
              <span className="result-text">
                <span>{f.name}</span>
                {f.path !== f.name && <span className="muted small">{f.path}</span>}
              </span>
            </button>
          ))}
          {folderResults.length > 0 && <div className="tree-label">Folders</div>}
          {folderResults.slice(0, FOLDER_RESULTS).map((f) => (
            <button
              key={f.path}
              className="result"
              title={f.path}
              onClick={() => {
                onOpenFolder(f.path)
                setQuery('')
              }}
            >
              <span className="tree-icon">
                <FolderIcon size={16} />
              </span>
              <span className="result-text">
                <span>{f.name}</span>
                {f.path !== f.name && <span className="muted small">{f.path}</span>}
              </span>
            </button>
          ))}
          {notes.length > 0 && <div className="tree-label">Notes</div>}
          {notes.slice(0, NOTE_RESULTS).map((n) => (
            <button
              key={n.path}
              className="result"
              title={n.path}
              onClick={() => {
                onOpenNote(n.path, n.line ?? undefined)
                setQuery('')
              }}
            >
              <span className="tree-icon">
                <FileTextIcon size={18} />
              </span>
              <span className="result-text">
                <span>{n.name}</span>
                {n.snippet && <span className="muted small">{n.snippet}</span>}
              </span>
            </button>
          ))}
          {pdfs.length > 0 && <div className="tree-label">PDFs</div>}
          {pdfs.slice(0, PDF_RESULTS).map((p) => (
            <button
              key={`${p.path}:${p.annotationId ?? ''}`}
              className="result"
              title={p.path}
              onClick={() => {
                onOpenPdf?.(p.path, p.page ?? undefined, p.annotationId)
                setQuery('')
              }}
            >
              <span className="tree-icon">
                <Presentation size={15} />
              </span>
              <span className="result-text">
                <span>{p.name}</span>
                {p.snippet && <span className="muted small">{p.snippet}</span>}
              </span>
            </button>
          ))}
          <div className="tree-label">Cards</div>
          {cards.length === 0 && <p className="muted small tree-empty">No cards match.</p>}
          {cards.slice(0, CARD_RESULTS).map((c) => (
            <button key={c.id} className="result" onClick={() => onOpenCard(c)}>
              <span className="result-text">
                <span>{previewText(c.front) || '—'}</span>
                <span className="muted small">
                  {previewText(c.back)} · {c.deckName.split('::').at(-1)}
                </span>
              </span>
            </button>
          ))}
          {cards.length > CARD_RESULTS && (
            <p className="muted small tree-empty">
              {cards.length >= 500 ? '500+' : cards.length - CARD_RESULTS} more – type more to narrow it down.
            </p>
          )}
        </div>
      ) : (
        <nav className="tree">
          <button
            className={`tree-row home ${activeId === null ? 'active' : ''} ${allDecksDrop ? styles.favoriteDropInto : ''}`}
            onClick={() => onOpen(null)}
            onDragOver={(e) => {
              const active = getActiveCarried()
              if (active?.kind !== 'deck') return
              const deck = decks.find((d) => d.id === active.id)
              if (deck && deck.parentId === null && !deck.folderPath) return
              e.preventDefault()
              e.dataTransfer.dropEffect = 'move'
              if (!allDecksDrop) setAllDecksDrop(true)
            }}
            onDragLeave={(e) => {
              if (isDragOutside(e)) setAllDecksDrop(false)
            }}
            onDrop={(e) => {
              setAllDecksDrop(false)
              const carried = readCarried(e.dataTransfer)
              if (carried?.kind !== 'deck') return
              const deck = decks.find((d) => d.id === carried.id)
              if (deck && deck.parentId === null && !deck.folderPath) return
              e.preventDefault()
              e.stopPropagation()
              setActiveCarried(null)
              const prevParentId = deck?.parentId ?? null
              const prevFolder = deck?.folderPath ?? null
              void run(async () => {
                await window.api.moveDeckToFolder(carried.id, null)
                await reload()
                notesChanged()
                notify(`Moved “${deck?.name ?? 'deck'}” to the top level`, 'ok', async () => {
                  if (prevParentId !== null) await window.api.moveDeck(carried.id, prevParentId)
                  else await window.api.moveDeckToFolder(carried.id, prevFolder)
                  await reload()
                  notesChanged()
                })
              })
            }}
          >
            <span className="tree-icon">
              <House size={17} />
            </span>
            <span className="tree-name">Home</span>
            <span className={styles.count}>{all.due}</span>
          </button>
          {/* the card graph needs the desktop's workers, and spaces are folders on the computer */}
          {!isMobile && (
            <>
              <button className={`tree-row home ${spacesOpen ? 'active' : ''}`} onClick={onSpaces}>
                <span className="tree-icon">
                  <LayoutGrid size={16} />
                </span>
                <span className="tree-name">All spaces</span>
              </button>
              <button className={`tree-row ${graphOpen ? 'active' : ''}`} onClick={onGraph} title="All cards as a graph: similar cards together, in topics">
                <span className="tree-icon">
                  <NetworkIcon size={16} />
                </span>
                <span className="tree-name">Card graph</span>
              </button>
            </>
          )}
          <button className={`tree-row ${calendarOpen ? 'active' : ''}`} onClick={onCalendar}>
            <span className="tree-icon">
              <CalendarDays size={16} />
            </span>
            <span className="tree-name">Calendar</span>
          </button>
          {favoriteSpaces.length > 0 && (
            <div role="group" aria-label="Starred spaces" className={styles.starred}>
              <div
                className={`tree-label ${favHeaderDrop ? styles.favoritesHeaderDrop : ''}`}
                onDragOver={(e) => {
                  if (!onFavoriteSpace || draggedFav || hasFavoriteDrag(e.dataTransfer)) return
                  const active = getActiveCarried()
                  if (active) {
                    if (active.kind !== 'folder' || !spaceFolders?.has(active.path) || favoriteSpaces.includes(active.path)) return
                  } else if (!hasCarried(e.dataTransfer)) {
                    return
                  }
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'copy'
                  if (!favHeaderDrop) setFavHeaderDrop(true)
                }}
                onDragLeave={(e) => {
                  if (isDragOutside(e)) setFavHeaderDrop(false)
                }}
                onDrop={(e) => {
                  setFavHeaderDrop(false)
                  if (!onFavoriteSpace || draggedFav || hasFavoriteDrag(e.dataTransfer)) return
                  const carried = readCarried(e.dataTransfer)
                  setActiveCarried(null)
                  if (carried?.kind === 'folder' && spaceFolders?.has(carried.path)) {
                    e.preventDefault()
                    e.stopPropagation()
                    onFavoriteSpace(carried.path, true)
                    notify(`Starred “${noteName(carried.path.split('/').at(-1)!)}”`)
                  }
                }}
              >
                Starred spaces
              </div>
              {favoriteSpaces.map((path) => {
                const inside = decks.filter((d) => d.parentId === null && d.folderPath && isWithin(d.folderPath, path))
                const due = dueIn(cappedCounts(inside, rooms))
                const dropState = favDrop?.path === path ? favDrop.kind : null
                return (
                  <button
                    key={path}
                    className={[
                      'tree-row',
                      activeFolder === path ? 'active' : '',
                      draggedFav === path ? styles.favoriteDragging : '',
                      dropState === 'into' ? styles.favoriteDropInto : '',
                      dropState === 'before' ? styles.favoriteBefore : '',
                      dropState === 'after' ? styles.favoriteAfter : ''
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    title={path}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = 'move'
                      e.dataTransfer.setData(FAVORITE_TYPE, path)
                      e.dataTransfer.setData('text/plain', noteName(path.split('/').at(-1) ?? path))
                      setDraggedFav(path)
                    }}
                    onDragOver={(e) => {
                      const isFav = draggedFav !== null || hasFavoriteDrag(e.dataTransfer)
                      if (isFav && onReorderFavorites) {
                        if (draggedFav === path) return
                        e.preventDefault()
                        e.dataTransfer.dropEffect = 'move'
                        const box = e.currentTarget.getBoundingClientRect()
                        const kind = e.clientY < box.top + box.height / 2 ? 'before' : 'after'
                        if (favDrop?.path !== path || favDrop.kind !== kind) setFavDrop({ path, kind })
                        return
                      }
                      const isFiles = hasExternalFiles(e.dataTransfer)
                      if (!isFiles) {
                        const active = getActiveCarried()
                        if (active) {
                          if (!canMoveIntoFavorite(active, path)) return
                        } else if (!hasCarried(e.dataTransfer)) {
                          return
                        }
                      }
                      e.preventDefault()
                      e.dataTransfer.dropEffect = isFiles ? 'copy' : 'move'
                      if (favDrop?.path !== path || favDrop.kind !== 'into') setFavDrop({ path, kind: 'into' })
                    }}
                    onDragLeave={(e) => {
                      if (isDragOutside(e)) setFavDrop((cur) => (cur?.path === path ? null : cur))
                    }}
                    onDrop={(e) => dropOnFavorite(e, path)}
                    onClick={() => onOpenFolder(path)}
                  >
                    <span className="tree-icon">
                      <SpaceIcon path={path} size={16} />
                    </span>
                    <span className="tree-name">{noteName(path.split('/').at(-1) ?? path)}</span>
                    {due > 0 && <span className={styles.count}>{due}</span>}
                  </button>
                )
              })}
            </div>
          )}
          {copying && (
            <div className={styles.copyWrap}>
              <CopyProgress copying={copying} into={copyTarget} />
            </div>
          )}

          <ContentTree
            decks={decks}
            activeDeckId={activeId}
            activeNote={activeNote}
            activePdf={activePdf}
            onOpenDeck={onOpen}
            onOpenNote={onOpenNote}
            onOpenPdf={onOpenPdf}
            onOpenBeside={onOpenBeside}
            activeFolder={activeFolder}
            onOpenFolder={onOpenFolder}
            spaceFolders={spaceFolders}
            onDeleteSpace={onDeleteSpace}
            onUnspace={onUnspace}
            onStudyDeck={onStudyDeck}
            onStudyFolder={onStudyFolder}
            onGraphFolder={onGraphFolder}
            onNoteMoved={onNoteMoved}
            onImported={onImported}
            onDeleteDeck={onDeleteDeck}
            onForgetDeck={onForgetDeck}
            onPrintDeck={onPrintDeck}
            onShareDeck={onShareDeck}
            onExportDeck={onExportDeck}
            reload={reload}
            notify={notify}
            newDeckRequest={newDeckRequest + deckClicks}
            newNoteRequest={noteClicks}
            newFolderRequest={folderClicks}
            newSpaceRequest={spaceClicks}
            onCreateSpace={onCreateSpace}
          />
        </nav>
      )}

      <PluginNavSection active={activePluginPage} onOpen={onOpenPluginPage} />

      {!q && (
        <CreateButtons
          onDeck={() => setDeckClicks((n) => n + 1)}
          onNote={isMobile ? undefined : () => setNoteClicks((n) => n + 1)}
          onFolder={isMobile ? undefined : () => setFolderClicks((n) => n + 1)}
          onSpace={onCreateSpace && !isMobile ? () => setSpaceClicks((n) => n + 1) : undefined}
        />
      )}

      <div className={styles.footer}>
        <button className={`tree-row ${settingsOpen ? 'active' : ''}`} onClick={onSettings}>
          <span className="tree-icon">
            <SettingsIcon size={18} />
          </span>
          <span className="tree-name">Settings</span>
        </button>
        <button className={`tree-row ${helpOpen ? 'active' : ''}`} onClick={onHelp}>
          <span className="tree-icon">
            <CircleHelpIcon size={16} />
          </span>
          <span className="tree-name">Help</span>
        </button>
        <SyncIndicator onOpen={onSyncSettings} />
      </div>
    </aside>
  )
}
