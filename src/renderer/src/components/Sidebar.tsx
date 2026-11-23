import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CircleHelpIcon, Folder as FolderIcon, NetworkIcon, Presentation, SquareDashedMousePointer, Star } from 'lucide-react'
import type { CardRecord, DeckInfo } from '../../../shared/api'
import { noteName, type NoteEntry, type NoteFolder, type NoteMatch } from '../../../shared/notes'
import type { PdfMatch } from '../../../shared/pdfs'
import { displayPath, totals } from '../decks'
import { keys } from '../platform'
import { PluginNavSection } from '../plugins/slots'
import { errorMessage, previewText, type Notify } from '../util'
import { ContentTree } from './ContentTree'
import { CreateButtons } from './CreateButtons'
import { QueueCounts } from './CountChips'
import { GearIcon, HomeIcon, ImportIcon, Logo, NoteIcon, SearchIcon } from './Icons'
import { DeckIcon } from './ui'
import { SpaceIcon } from './SpaceIcon'

const FOLDER_RESULTS = 8
const CARD_RESULTS = 12
const NOTE_RESULTS = 8
const PDF_RESULTS = 8

const foldersIn = (entries: readonly NoteEntry[]): NoteFolder[] =>
  entries.flatMap((entry) => (entry.kind === 'folder' ? [entry, ...foldersIn(entry.children)] : []))

/** The sidebar: search, unified tree of decks, folders and notes, and settings. */
export function Sidebar({
  decks,
  activeId,
  onOpen,
  onOpenCard,
  onGraph,
  graphOpen,
  onSettings,
  onHelp,
  onDeleteDeck,
  onForgetDeck,
  onPrintDeck,
  onShareDeck,
  onImportDeckFile,
  activeNote,
  onOpenNote,
  activePdf = null,
  onOpenPdf,
  activeFolder,
  onOpenFolder,
  spaceFolders,
  onDeleteSpace,
  onUnspace,
  favoriteSpaces = [],
  onStudyDeck,
  onStudyFolder,
  onGraphFolder,
  onCreateSpace,
  spacesOpen = false,
  onSpaces = () => {},
  onNoteMoved,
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
  onHelp: () => void
  /** Asks to delete a deck, with its subdecks and cards. */
  onDeleteDeck: (deck: DeckInfo) => void
  /** Asks to make all cards of a deck new again. */
  onForgetDeck: (deck: DeckInfo) => void
  /** Opens the dialog to print a deck as a PDF study sheet. */
  onPrintDeck: (deck: DeckInfo) => void
  /** Opens the dialog to save a deck as a deck file, to share it. */
  onShareDeck: (deck: DeckInfo) => void
  /** Asks for a deck file to import. */
  onImportDeckFile: () => void
  activeNote: string | null
  onOpenNote: (path: string, line?: number) => void
  activePdf?: string | null
  onOpenPdf?: (path: string, page?: number, annotationId?: string | null) => void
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
  /** Whether the page of all spaces is open. */
  spacesOpen?: boolean
  onSpaces?: () => void
  /** A note or folder was renamed (`to`, its new path) or moved to the Trash (`to` null). */
  onNoteMoved: (from: string, to: string | null) => void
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
      window.api.searchNotes(query).then(setNotes, () => setNotes([]))
      window.api.searchPdfs?.(query).then(setPdfs, () => setPdfs([]))
      window.api.noteTree().then((tree) => setFolders(foldersIn(tree)), () => setFolders([]))
    }, 150)
    return () => clearTimeout(timer)
  }, [query, notify])

  const q = query.trim().toLowerCase()
  const deckResults = q ? decks.filter((d) => d.path.toLowerCase().includes(q)) : []
  const folderResults = q ? folders.filter((f) => f.path.toLowerCase().includes(q)) : []
  const all = totals(decks)

  return (
    <aside className="sidebar">
      {resizer}
      <div className="brand">
        <Logo />
        BrainSpace
      </div>

      <label className="search">
        <SearchIcon />
        <input
          ref={searchInput}
          type="search"
          placeholder="Search decks, folders, cards & notes"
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
                <NoteIcon />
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
          <button className={`tree-row home ${activeId === null ? 'active' : ''}`} onClick={() => onOpen(null)}>
            <span className="tree-icon">
              <HomeIcon />
            </span>
            <span className="tree-name">All decks</span>
            <QueueCounts counts={all.counts} />
          </button>
          <button className={`tree-row ${graphOpen ? 'active' : ''}`} onClick={onGraph} title="All cards as a graph: similar cards together, in topics">
            <span className="tree-icon">
              <NetworkIcon size={16} />
            </span>
            <span className="tree-name">Card graph</span>
          </button>
          <button className={`tree-row home ${spacesOpen ? 'active' : ''}`} onClick={onSpaces}>
            <span className="tree-icon">
              <SquareDashedMousePointer size={16} />
            </span>
            <span className="tree-name">Spaces</span>
          </button>
          {favoriteSpaces.length > 0 && (
            <div role="group" aria-label="Favorites">
              <div className="tree-label">
                <Star size={12} /> Favorites
              </div>
              {favoriteSpaces.map((path) => (
                <button key={path} className={`tree-row ${activeFolder === path ? 'active' : ''}`} title={path} onClick={() => onOpenFolder(path)}>
                  <span className="tree-icon">
                    <SpaceIcon path={path} size={16} />
                  </span>
                  <span className="tree-name">{noteName(path.split('/').at(-1) ?? path)}</span>
                </button>
              ))}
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
            activeFolder={activeFolder}
            onOpenFolder={onOpenFolder}
            spaceFolders={spaceFolders}
            onDeleteSpace={onDeleteSpace}
            onUnspace={onUnspace}
            onStudyDeck={onStudyDeck}
            onStudyFolder={onStudyFolder}
            onGraphFolder={onGraphFolder}
            onNoteMoved={onNoteMoved}
            onDeleteDeck={onDeleteDeck}
            onForgetDeck={onForgetDeck}
            onPrintDeck={onPrintDeck}
            onShareDeck={onShareDeck}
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
          onNote={() => setNoteClicks((n) => n + 1)}
          onFolder={() => setFolderClicks((n) => n + 1)}
          onSpace={onCreateSpace && (() => setSpaceClicks((n) => n + 1))}
        />
      )}

      <div className="sidebar-foot">
        <button className="tree-row" onClick={onImportDeckFile} title="Import a deck file (.bsdeck) someone shared with you (⌘O)">
          <span className="tree-icon">
            <ImportIcon />
          </span>
          <span className="tree-name">Import deck file</span>
        </button>
        <button className={`tree-row ${settingsOpen ? 'active' : ''}`} onClick={onSettings}>
          <span className="tree-icon">
            <GearIcon />
          </span>
          <span className="tree-name">Settings</span>
        </button>
        <button className={`tree-row ${helpOpen ? 'active' : ''}`} onClick={onHelp}>
          <span className="tree-icon">
            <CircleHelpIcon size={16} />
          </span>
          <span className="tree-name">Help</span>
        </button>
      </div>
    </aside>
  )
}
