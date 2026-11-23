import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import type { CardRecord, DeckInfo } from '../../../shared/api'
import type { NoteMatch } from '../../../shared/notes'
import { displayPath, hasChildren, subtreeIds, totals } from '../decks'
import { useRun } from '../hooks'
import { useSetting } from '../settings'
import { errorMessage, previewText, type Notify } from '../util'
import { CircleHelpIcon, NetworkIcon } from 'lucide-react'
import { PluginNavSection } from '../plugins/slots'
import { ChevronIcon, GearIcon, HomeIcon, ImportIcon, Logo, NoteIcon, PlusIcon, SearchIcon } from './Icons'
import { QueueCounts, QueueCountsHeader } from './CountChips'
import { NotesTree } from './NotesTree'
import { useContextMenu } from './RowMenu'
import { DeckIcon, IconButton, NameForm } from './ui'
import { keys } from '../platform'

const CARD_RESULTS = 12
const NOTE_RESULTS = 8

const readExpanded = (stored: unknown): Set<number> =>
  new Set(Array.isArray(stored) ? stored.filter((id): id is number => typeof id === 'number') : [])

/** Where a new deck is being typed: below a deck, or at the top level. */
type Adding = number | 'top' | null

/** The deck navigator: search, a collapsible tree that can be rearranged by drag and drop, and settings. */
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
  // which decks are open in the tree, remembered in the database
  const [expanded, setExpanded] = useSetting('expandedDecks', readExpanded)
  const [adding, setAdding] = useState<Adding>(null)
  const [dragged, setDragged] = useState<DeckInfo | null>(null)
  const [dropTarget, setDropTarget] = useState<number | 'top' | null>(null)
  const expandTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const searchInput = useRef<HTMLInputElement>(null)
  const context = useContextMenu()

  const run = useRun(notify)

  const setOpen = (ids: number[], open: boolean): void =>
    setExpanded((prev) => {
      const next = new Set(prev)
      for (const id of ids) {
        if (open) next.add(id)
        else next.delete(id)
      }
      return next
    })

  // show the open deck in the tree
  useEffect(() => {
    if (activeId == null) return
    const ancestors: number[] = []
    let deck = decks.find((d) => d.id === activeId)
    while (deck?.parentId != null) {
      ancestors.push(deck.parentId)
      deck = decks.find((d) => d.id === deck!.parentId)
    }
    if (ancestors.some((id) => !expanded.has(id))) setOpen(ancestors, true)
  }, [activeId, decks])

  // from the menu: New Deck… opens the name field, Search (⌘K) focuses the search
  useEffect(() => {
    if (newDeckRequest) setAdding('top')
  }, [newDeckRequest])
  useEffect(() => {
    if (!searchRequest) return
    searchInput.current?.focus()
    searchInput.current?.select()
  }, [searchRequest])

  useEffect(() => {
    if (!query.trim()) {
      setNotes([])
      return setCards([])
    }
    const timer = setTimeout(() => {
      window.api
        .searchCards(query, null)
        .then(setCards)
        .catch((e) => notify(errorMessage(e), 'error'))
      window.api.searchNotes(query).then(setNotes, () => setNotes([]))
    }, 150)
    return () => clearTimeout(timer)
  }, [query, notify])

  const create = (name: string, parentId: number | null): void => {
    void run(async () => {
      const deck = await window.api.createDeck(name, parentId)
      setAdding(null)
      await reload()
      onOpen(deck.id)
    })
  }

  // --- drag a deck onto another to put it inside, or onto "All decks" to make it top-level ---

  const canDrop = (target: number | 'top'): boolean => {
    if (!dragged) return false
    if (target === 'top') return dragged.parentId !== null
    return target !== dragged.parentId && !subtreeIds(decks, dragged.id).has(target)
  }

  const dropProps = (target: number | 'top') => ({
    onDragOver: (e: DragEvent): void => {
      if (!canDrop(target)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      if (dropTarget === target) return
      setDropTarget(target)
      // hovering over a closed deck opens it, so a deck can be dropped deeper inside
      clearTimeout(expandTimer.current)
      if (typeof target === 'number' && !expanded.has(target) && hasChildren(decks, target))
        expandTimer.current = setTimeout(() => setOpen([target], true), 700)
    },
    onDragLeave: (e: DragEvent): void => {
      if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropTarget((t) => (t === target ? null : t))
    },
    onDrop: (e: DragEvent): void => {
      e.preventDefault()
      const deck = dragged
      endDrag()
      if (!deck || !canDrop(target)) return
      const parentId = target === 'top' ? null : target
      void run(async () => {
        await window.api.moveDeck(deck.id, parentId)
        if (parentId !== null) setOpen([parentId], true)
        await reload()
        const parent = decks.find((d) => d.id === parentId)
        notify(parent ? `Moved “${deck.name}” into “${parent.name}”` : `Moved “${deck.name}” to the top level`)
      })
    }
  })

  const endDrag = (): void => {
    clearTimeout(expandTimer.current)
    setDragged(null)
    setDropTarget(null)
  }

  // decks inside a closed deck are hidden
  const visible: DeckInfo[] = []
  let hiddenBelow = Infinity
  for (const deck of decks) {
    if (deck.depth > hiddenBelow) continue
    hiddenBelow = expanded.has(deck.id) ? Infinity : deck.depth
    visible.push(deck)
  }

  const q = query.trim().toLowerCase()
  const deckResults = q ? decks.filter((d) => d.path.toLowerCase().includes(q)) : []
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
          placeholder="Search decks, cards & notes"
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
        <nav className="tree" onDragEnd={endDrag}>
          <button
            className={`tree-row home ${activeId === null ? 'active' : ''} ${dropTarget === 'top' ? 'drop-into' : ''}`}
            onClick={() => onOpen(null)}
            {...dropProps('top')}
          >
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

          <div className="tree-label">
            Decks
            <IconButton small icon={<PlusIcon />} title="New deck" onClick={() => setAdding('top')} />
            <QueueCountsHeader />
          </div>
          {adding === 'top' && <NewDeckForm depth={0} onCreate={(n) => create(n, null)} onCancel={() => setAdding(null)} />}

          {visible.map((deck) => {
            const parent = hasChildren(decks, deck.id)
            const open = expanded.has(deck.id)
            return (
              <div key={deck.id}>
                <div
                  role="button"
                  tabIndex={0}
                  className={[
                    'tree-row',
                    activeId === deck.id ? 'active' : '',
                    dragged?.id === deck.id ? 'dragging' : '',
                    dropTarget === deck.id ? 'drop-into' : ''
                  ].join(' ')}
                  style={{ paddingLeft: 6 + deck.depth * 14 }}
                  title={displayPath(deck.path)}
                  draggable
                  onClick={() => onOpen(deck.id)}
                  onContextMenu={(e) =>
                    context.show(e, [
                      ['Open', () => onOpen(deck.id)],
                      [
                        'New subdeck',
                        () => {
                          setOpen([deck.id], true)
                          setAdding(deck.id)
                        }
                      ],
                      ['Share…', () => onShareDeck(deck)],
                      ['Print as PDF…', () => onPrintDeck(deck)],
                      ['Forget & relearn…', () => onForgetDeck(deck)],
                      ['Delete…', () => onDeleteDeck(deck), true]
                    ])
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') onOpen(deck.id)
                    if (e.key === 'Delete' || e.key === 'Backspace') onDeleteDeck(deck)
                    if (parent && e.key === 'ArrowRight') setOpen([deck.id], true)
                    if (parent && e.key === 'ArrowLeft') setOpen([deck.id], false)
                  }}
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = 'move'
                    e.dataTransfer.setData('text/plain', deck.path)
                    setDragged(deck)
                  }}
                  {...dropProps(deck.id)}
                >
                  {parent ? (
                    <button
                      className={`chevron ${open ? 'open' : ''}`}
                      aria-expanded={open}
                      title={open ? 'Collapse' : 'Expand'}
                      onClick={(e) => {
                        e.stopPropagation()
                        setOpen([deck.id], !open)
                      }}
                    >
                      <ChevronIcon />
                    </button>
                  ) : (
                    <span className="chevron" />
                  )}
                  <DeckIcon deck={deck} />
                  <span className="tree-name">{deck.name}</span>
                  <IconButton
                    small
                    className="tree-add"
                    icon={<PlusIcon />}
                    title={`New deck in “${deck.name}”`}
                    onClick={() => {
                      setOpen([deck.id], true)
                      setAdding(deck.id)
                    }}
                  />
                  <QueueCounts counts={deck.counts} />
                </div>
                {adding === deck.id && (
                  <NewDeckForm depth={deck.depth + 1} onCreate={(n) => create(n, deck.id)} onCancel={() => setAdding(null)} />
                )}
              </div>
            )
          })}
          {decks.length > 0 && (
            <p className="muted small tree-hint">Drag decks to nest them. Drop on “All decks” to move one back to the top.</p>
          )}

          <NotesTree activePath={activeNote} onOpen={onOpenNote} onMoved={onNoteMoved} notify={notify} />
        </nav>
      )}

      {context.menu}

      <PluginNavSection active={activePluginPage} onOpen={onOpenPluginPage} />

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

const NewDeckForm = ({ depth, onCreate, onCancel }: { depth: number; onCreate: (name: string) => void; onCancel: () => void }) => (
  <NameForm
    className="tree-new"
    style={{ paddingLeft: 26 + depth * 14 }}
    placeholder="Deck name, Enter to add"
    onSubmit={onCreate}
    onCancel={onCancel}
  />
)
