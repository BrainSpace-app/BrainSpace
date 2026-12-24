import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CalendarDays, CornerDownLeft, FileTextIcon, Folder as FolderIcon, House, LayoutGrid, NetworkIcon, Presentation, WalletCards } from 'lucide-react'
import type { CardRecord, DeckInfo } from '../../../shared/api'
import { foldersIn, parentPath, plainMatch, type NoteFolder, type NoteMatch } from '../../../shared/notes'
import type { PdfMatch } from '../../../shared/pdfs'
import { displayPath } from '../decks'
import { useLoad } from '../hooks'
import { errorMessage, previewText, type Notify } from '../util'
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
  notes: NoteMatch[]
  pdfs: PdfMatch[]
  cards: CardRecord[]
}

const NOTHING_FOUND: Found = { query: '', notes: [], pdfs: [], cards: [] }

function useFound(query: string, notify: Notify): Found {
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
        window.api.searchNotes(query).catch(() => []),
        window.api.searchPdfs(query).catch(() => []),
        window.api.searchCards(query, null, CARD_RESULTS + 1).catch(cardsFailed)
      ]).then(([notes, pdfs, cards]) => current && setFound({ query, notes, pdfs, cards }))
    }, SEARCH_DELAY_MS)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [query, notify])
  return found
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

export function SearchDialog({
  decks,
  spaceFolders,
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
  const [text, setText] = useState('')
  const query = text.trim()
  const found = useFound(query, notify)
  const recent = useLoad(() => window.api.recentDecks().catch(() => []), [], notify)
  const tree = useLoad(() => window.api.noteTree().catch(() => []), [], notify)
  const opener = useRef(document.activeElement as HTMLElement | null)
  const chosen = useRef<(() => void) | null>(null)

  const choose = (open: () => void) => (): void => {
    chosen.current = open
    onClose()
  }

  const wanted = query.toLowerCase()
  const matches = (name: string): boolean => name.toLowerCase().includes(wanted)
  const shownDecks = query
    ? decks.filter((d) => matches(d.path)).slice(0, GROUP_RESULTS)
    : (recent ?? []).flatMap((id) => decks.find((d) => d.id === id) ?? [])
  const folders = query ? foldersIn(tree ?? []).filter((f) => matches(f.path)) : []
  const spaces = folders.filter((f) => spaceFolders.has(f.path)).slice(0, GROUP_RESULTS)
  const plainFolders = folders.filter((f) => !spaceFolders.has(f.path)).slice(0, GROUP_RESULTS)
  const pages = [
    { name: 'Home', icon: <House />, open: () => onOpenDeck(null) },
    { name: 'All spaces', icon: <LayoutGrid />, open: onSpaces },
    { name: 'Card graph', icon: <NetworkIcon />, open: onGraph },
    { name: 'Calendar', icon: <CalendarDays />, open: onCalendar }
  ].filter((page) => matches(page.name))

  const folderResult = (folder: NoteFolder, icon: ReactNode): ReactNode => (
    <Result
      key={folder.path}
      value={`folder:${folder.path}`}
      icon={icon}
      name={folder.name}
      detail={parentPath(folder.path)}
      onSelect={choose(() => onOpenFolder(folder.path))}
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
          <CommandInput value={text} onValueChange={setText} placeholder="Search decks, spaces, notes, PDFs and cards" />
          <CommandList label="Results">
            {found.query === query && <CommandEmpty>No results for “{query}”</CommandEmpty>}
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
            {plainFolders.length > 0 && <CommandGroup heading="Folders">{plainFolders.map((folder) => folderResult(folder, <FolderIcon />))}</CommandGroup>}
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
