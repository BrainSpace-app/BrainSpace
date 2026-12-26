import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { CalendarDays, CornerDownLeft, FileTextIcon, Folder as FolderIcon, House, LayoutGrid, NetworkIcon, Presentation, WalletCards, X } from 'lucide-react'
import type { CardRecord, DeckInfo } from '../../../shared/api'
import { foldersIn, parentPath, plainMatch, type NoteFolder, type NoteMatch } from '../../../shared/notes'
import type { PdfMatch } from '../../../shared/pdfs'
import { cardScopeOf, decksInFolder, isBelow } from '../../../shared/searchScope'
import { displayPath } from '../decks'
import { useLoad } from '../hooks'
import { placePath, placeTitle, useSharedSpaces } from '../sharedSpaces'
import { errorMessage, previewText, type Notify } from '../util'
import { Button } from './shadcn/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from './shadcn/command'
import { Dialog, DialogContent, DialogTitle } from './shadcn/dialog'
import { SpaceIcon } from './SpaceIcon'
import { DeckIcon } from './ui'
import styles from '../css/SearchDialog.module.css'

const GROUP_RESULTS = 8
const CARD_RESULTS = 12
const SEARCH_DELAY_MS = 150

interface Found {
  query: string
  folder: string | null
  notes: NoteMatch[]
  pdfs: PdfMatch[]
  cards: CardRecord[]
}

const NOTHING_FOUND: Found = { query: '', folder: null, notes: [], pdfs: [], cards: [] }

function useFound(query: string, folder: string | null, deckIds: readonly number[] | null, notify: Notify): Found {
  const [found, setFound] = useState(NOTHING_FOUND)
  useEffect(() => {
    if (!query) return setFound(NOTHING_FOUND)
    let current = true
    const cardsFailed = (e: unknown): CardRecord[] => {
      if (current) notify(errorMessage(e), 'error')
      return []
    }
    const timer = setTimeout(() => {
      void Promise.all([
        window.api.searchNotes(query, folder ?? '').catch(() => []),
        window.api.searchPdfs(query, folder ?? '').catch(() => []),
        window.api.searchCards(query, deckIds, CARD_RESULTS + 1).catch(cardsFailed)
      ]).then(([notes, pdfs, cards]) => current && setFound({ query, folder, notes, pdfs, cards }))
    }, SEARCH_DELAY_MS)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [query, folder, deckIds, notify])
  return found.folder === folder ? found : NOTHING_FOUND
}

function Result({ value, icon, name, detail, onSelect }: { value: string; icon: ReactNode; name: string; detail?: string; onSelect: () => void }) {
  return (
    <CommandItem value={value} onSelect={onSelect}>
      <span className={styles.icon}>{icon}</span>
      <span className={styles.name}>{name}</span>
      {detail && <span className={styles.detail}>{detail}</span>}
      <CornerDownLeft className={styles.enter} size={15} aria-hidden="true" />
    </CommandItem>
  )
}

function ScopeButton({ path, name, label, removable = false, onClick }: { path: string; name: string; label: string; removable?: boolean; onClick: () => void }) {
  return (
    <Button
      size="xs"
      variant="outline"
      className={styles.scope}
      aria-label={label}
      title={label}
      onClick={onClick}
      onKeyDown={(e) => e.key === 'Enter' && e.stopPropagation()}
    >
      <SpaceIcon path={path} />
      <span className={styles.scopeName}>{removable ? name : `Only in ${name}`}</span>
      {removable && <X aria-hidden="true" />}
    </Button>
  )
}

export function SearchDialog({
  decks,
  spaceFolders,
  openSpace = null,
  startInSpace = false,
  onClose,
  onOpenDeck,
  onOpenFolder,
  onOpenNote,
  onOpenPdf,
  onOpenCard,
  onSpaces,
  onGraph,
  onCalendar,
  notify
}: {
  decks: DeckInfo[]
  spaceFolders: ReadonlySet<string>
  openSpace?: string | null
  startInSpace?: boolean
  onClose: () => void
  onOpenDeck: (id: number | null) => void
  onOpenFolder: (path: string) => void
  onOpenNote: (path: string, line?: number) => void
  onOpenPdf: (path: string, page?: number, annotationId?: string | null) => void
  onOpenCard: (card: CardRecord) => void
  onSpaces: () => void
  onGraph: () => void
  onCalendar: () => void
  notify: Notify
}) {
  const { spaces: sharedSpaces } = useSharedSpaces()
  const folderName = (path: string): string => placeTitle(sharedSpaces, path)
  const [text, setText] = useState('')
  const query = text.trim()
  const [folder, setFolder] = useState(startInSpace ? openSpace : null)
  const input = useRef<HTMLInputElement>(null)
  const scopedDecks = useMemo(() => (folder === null ? decks : decksInFolder(decks, folder)), [decks, folder])
  const cardScope = useMemo(() => (folder === null ? null : cardScopeOf(decks, folder)), [decks, folder])
  const found = useFound(query, folder, cardScope, notify)
  const recent = useLoad(() => window.api.recentDecks().catch(() => []), [], notify)
  const tree = useLoad(() => window.api.noteTree().catch(() => []), [], notify)
  const opener = useRef(document.activeElement as HTMLElement | null)
  const chosen = useRef<(() => void) | null>(null)

  const choose = (open: () => void) => (): void => {
    chosen.current = open
    onClose()
  }

  const searchIn = (next: string | null): void => {
    input.current?.focus()
    setFolder(next)
  }
  const leaveScopeWhenEmpty = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Backspace' && !e.repeat && !e.currentTarget.value) setFolder(null)
  }

  const wanted = query.toLowerCase()
  const matches = (name: string): boolean => name.toLowerCase().includes(wanted)
  const shownDecks = query
    ? scopedDecks.filter((d) => matches(d.path)).slice(0, GROUP_RESULTS)
    : (recent ?? []).flatMap((id) => scopedDecks.find((d) => d.id === id) ?? [])
  const below = (path: string): string => (folder === null ? path : path.slice(folder.length + 1))
  const shownBelow = (path: string): string => (folder === null ? placePath(sharedSpaces, path) : placePath(sharedSpaces, path).slice(placePath(sharedSpaces, folder).length + 1))
  const folders = query
    ? foldersIn(tree ?? []).filter((f) => (folder === null || isBelow(f.path, folder)) && (matches(below(f.path)) || matches(shownBelow(f.path))))
    : []
  const spaces = folders.filter((f) => spaceFolders.has(f.path)).slice(0, GROUP_RESULTS)
  const plainFolders = folders.filter((f) => !spaceFolders.has(f.path)).slice(0, GROUP_RESULTS)
  const pages = folder !== null ? [] : [
    { name: 'Home', icon: <House />, open: () => onOpenDeck(null) },
    { name: 'All spaces', icon: <LayoutGrid />, open: onSpaces },
    { name: 'Card graph', icon: <NetworkIcon />, open: onGraph },
    { name: 'Calendar', icon: <CalendarDays />, open: onCalendar }
  ].filter((page) => matches(page.name))

  const folderResult = (entry: NoteFolder, icon: ReactNode): ReactNode => (
    <Result
      key={entry.path}
      value={`folder:${entry.path}`}
      icon={icon}
      name={folderName(entry.path)}
      detail={parentPath(placePath(sharedSpaces, entry.path))}
      onSelect={choose(() => onOpenFolder(entry.path))}
    />
  )

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className={styles.dialog}
        aria-modal="true"
        aria-describedby={undefined}
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          if (opener.current?.isConnected) opener.current.focus()
          chosen.current?.()
        }}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <DialogTitle hidden>Search</DialogTitle>
        <Command shouldFilter={false} loop label="Search">
          <CommandInput
            ref={input}
            autoFocus
            value={text}
            onValueChange={setText}
            onKeyDown={leaveScopeWhenEmpty}
            placeholder={folder === null ? 'Search decks, spaces, notes, PDFs and cards' : 'Search cards, notes and PDFs'}
            before={folder !== null && <ScopeButton path={folder} name={folderName(folder)} label={`Remove “${folderName(folder)}” and search everything`} removable onClick={() => searchIn(null)} />}
            after={folder === null && openSpace !== null && <ScopeButton path={openSpace} name={folderName(openSpace)} label={`Search only in “${folderName(openSpace)}”`} onClick={() => searchIn(openSpace)} />}
          />
          <CommandList label="Results">
            {query && found.query === query && (
              <CommandEmpty>
                No results for “{query}”{folder !== null && ` in “${folderName(folder)}”`}
              </CommandEmpty>
            )}
            {!query && folder !== null && recent && <CommandEmpty>Type to search in “{folderName(folder)}”</CommandEmpty>}
            {shownDecks.length > 0 && (
              <CommandGroup heading={query ? 'Decks' : 'Recent decks'}>
                {shownDecks.map((deck) => (
                  <Result
                    key={deck.id}
                    value={`deck:${deck.id}`}
                    icon={<DeckIcon deck={deck} className={styles.icon} />}
                    name={deck.name}
                    detail={displayPath(deck.path.split('::').slice(0, -1).join('::'))}
                    onSelect={choose(() => onOpenDeck(deck.id))}
                  />
                ))}
              </CommandGroup>
            )}
            {spaces.length > 0 && <CommandGroup heading="Spaces">{spaces.map((space) => folderResult(space, <SpaceIcon path={space.path} />))}</CommandGroup>}
            {plainFolders.length > 0 && <CommandGroup heading="Folders">{plainFolders.map((entry) => folderResult(entry, <FolderIcon />))}</CommandGroup>}
            {recent && pages.length > 0 && (
              <CommandGroup heading="Go to">
                {pages.map((page) => (
                  <Result key={page.name} value={`page:${page.name}`} icon={page.icon} name={page.name} onSelect={choose(page.open)} />
                ))}
              </CommandGroup>
            )}
            {found.notes.length > 0 && (
              <CommandGroup heading="Notes">
                {found.notes.slice(0, GROUP_RESULTS).map((note) => (
                  <Result
                    key={note.path}
                    value={`note:${note.path}`}
                    icon={<FileTextIcon />}
                    name={note.name}
                    detail={plainMatch(note.snippet, found.query)}
                    onSelect={choose(() => onOpenNote(note.path, note.line ?? undefined))}
                  />
                ))}
              </CommandGroup>
            )}
            {found.pdfs.length > 0 && (
              <CommandGroup heading="PDFs">
                {found.pdfs.slice(0, GROUP_RESULTS).map((pdf) => (
                  <Result
                    key={`${pdf.path}:${pdf.annotationId ?? ''}`}
                    value={`pdf:${pdf.path}:${pdf.annotationId ?? ''}`}
                    icon={<Presentation />}
                    name={pdf.name}
                    detail={pdf.snippet}
                    onSelect={choose(() => onOpenPdf(pdf.path, pdf.page ?? undefined, pdf.annotationId))}
                  />
                ))}
              </CommandGroup>
            )}
            {found.cards.length > 0 && (
              <CommandGroup heading="Cards">
                {found.cards.slice(0, CARD_RESULTS).map((card) => (
                  <Result
                    key={card.id}
                    value={`card:${card.id}`}
                    icon={<WalletCards />}
                    name={previewText(card.front) || '—'}
                    detail={`${previewText(card.back)} · ${card.deckName.split('::').at(-1)}`}
                    onSelect={choose(() => onOpenCard(card))}
                  />
                ))}
                {found.cards.length > CARD_RESULTS && <p className={styles.more}>More cards match. Keep typing to narrow it down.</p>}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  )
}
