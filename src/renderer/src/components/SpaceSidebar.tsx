import { useEffect, useState, type ReactNode } from 'react'
import type { CardRecord, DeckInfo, SpaceInfo } from '../../../shared/api'
import type { NoteEntry } from '../../../shared/notes'
import { examText, type Notify } from '../util'
import { ChevronIcon, GearIcon, ImportIcon } from './Icons'
import { SearchField } from './SearchField'
import { SearchResults } from './SearchResults'
import { SpaceBadge } from './SpaceBadge'
import { SpaceSettingsDialog } from './SpaceSettings'
import { Button } from './shadcn/button'
import { SpaceTree } from './SpaceTree'
import styles from '../css/SpaceSidebar.module.css'

/** The sidebar inside a space: back to all spaces, the space, a search of it, its overview and its contents. */
export function SpaceSidebar({
  space,
  spaces,
  decks,
  notes,
  overviewOpen,
  activeDeckId,
  activeNote,
  onAllSpaces,
  onOverview,
  onOpenSpace,
  onOpenDeck,
  onOpenNote,
  onOpenCard,
  onNoteMoved,
  onDeleteDeck,
  onForgetDeck,
  onPrintDeck,
  onShareDeck,
  onImportDeckFile,
  reload,
  reloadNotes,
  notify,
  resizer,
  newDeckRequest,
  searchRequest
}: {
  space: SpaceInfo
  spaces: SpaceInfo[]
  decks: DeckInfo[]
  notes: NoteEntry[]
  overviewOpen: boolean
  activeDeckId: number | null
  activeNote: string | null
  onAllSpaces: () => void
  onOverview: () => void
  onOpenSpace: (id: number) => void
  onOpenDeck: (id: number) => void
  onOpenNote: (path: string, line?: number) => void
  onOpenCard: (card: CardRecord) => void
  onNoteMoved: (from: string, to: string | null) => void
  onDeleteDeck: (deck: DeckInfo) => void
  onForgetDeck: (deck: DeckInfo) => void
  onPrintDeck: (deck: DeckInfo) => void
  onShareDeck: (deck: DeckInfo) => void
  onImportDeckFile: () => void
  reload: () => Promise<void>
  reloadNotes: () => Promise<void>
  notify: Notify
  /** The handle on the sidebar's edge to change its width. */
  resizer: ReactNode
  /** Bumped by the menu's New Deck… */
  newDeckRequest: number
  /** Bumped by the menu's Search (⌘K). */
  searchRequest: number
}) {
  const [query, setQuery] = useState('')
  const [editingSpace, setEditingSpace] = useState<number | null>(null)
  useEffect(() => setQuery(''), [space.id])
  const deckIds = new Set(decks.filter((d) => d.spaceId === space.id).map((d) => d.id))
  const done = (open: () => void) => (): void => {
    open()
    setQuery('')
  }

  return (
    <aside className={`sidebar ${styles.sidebar}`} aria-label={space.name}>
      {resizer}
      <button className={styles.back} onClick={onAllSpaces}>
        <ChevronIcon left />
        All spaces
      </button>
      <div className={styles.space}>
        <SpaceBadge space={space} />
        <div className={styles.spaceText}>
          <div className={styles.spaceName}>{space.name}</div>
          {space.examDate !== null && <div className={styles.exam}>{examText(space.examDate)}</div>}
        </div>
        <Button variant="ghost" size="icon-sm" className={styles.spaceSettings}
          aria-label={`Space settings for ${space.name}`} title="Space settings" onClick={() => setEditingSpace(space.id)}>
          <GearIcon />
        </Button>
      </div>

      <SearchField value={query} onChange={setQuery} placeholder="Search this space" focusRequest={searchRequest} />

      {query.trim() ? (
        <SearchResults
          query={query}
          scope={{ deckIds, notesFolder: space.notesFolder }}
          spaces={spaces}
          decks={decks}
          onOpenSpace={onOpenSpace}
          onOpenDeck={(id) => done(() => onOpenDeck(id))()}
          onOpenNote={(path, line) => done(() => onOpenNote(path, line))()}
          onOpenCard={onOpenCard}
          notify={notify}
        />
      ) : (
        <nav className={styles.nav} aria-label="Space">
          <button className={`${styles.overview} ${overviewOpen ? styles.current : ''}`} aria-current={overviewOpen ? 'page' : undefined} onClick={onOverview}>
            <OverviewIcon />
            Overview
          </button>
          <SpaceTree
            space={space}
            decks={decks}
            notes={notes}
            activeDeckId={activeDeckId}
            activeNote={activeNote}
            onOpenDeck={onOpenDeck}
            onOpenNote={onOpenNote}
            onNoteMoved={onNoteMoved}
            onDeleteDeck={onDeleteDeck}
            onForgetDeck={onForgetDeck}
            onPrintDeck={onPrintDeck}
            onShareDeck={onShareDeck}
            reload={reload}
            reloadNotes={reloadNotes}
            notify={notify}
            newDeckRequest={newDeckRequest}
          />
        </nav>
      )}

      <div className={styles.foot}>
        <button className={styles.footButton} onClick={onImportDeckFile} title={`Import a deck file (.bsdeck) into ${space.name} (⌘O)`}>
          <ImportIcon />
          Import deck…
        </button>
      </div>

      {editingSpace === space.id && <SpaceSettingsDialog key={space.id} space={space} notify={notify}
        onClose={() => setEditingSpace(null)} onSaved={reload}
        onDeleted={async () => {
          setEditingSpace(null)
          onAllSpaces()
          await reload()
          notify(`Deleted the space “${space.name}”. Its decks and notes are kept.`)
        }} />}
    </aside>
  )
}

const OverviewIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <rect x="3" y="3" width="7" height="7" rx="1" />
    <rect x="14" y="3" width="7" height="7" rx="1" />
    <rect x="3" y="14" width="7" height="7" rx="1" />
    <rect x="14" y="14" width="7" height="7" rx="1" />
  </svg>
)
