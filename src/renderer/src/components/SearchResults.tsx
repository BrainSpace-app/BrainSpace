import { useEffect, useState } from 'react'
import type { CardRecord, DeckInfo, SpaceInfo } from '../../../shared/api'
import { isWithin, type NoteMatch } from '../../../shared/notes'
import { displayPath } from '../decks'
import { errorMessage, previewText, type Notify } from '../util'
import { NoteIcon } from './Icons'
import { SpaceBadge } from './SpaceBadge'
import { DeckIcon } from './ui'
import styles from '../css/SearchResults.module.css'

const CARD_RESULTS = 12
const NOTE_RESULTS = 8
const DECK_RESULTS = 8

/** What a search looks through: one space's decks and notes folder, or everything (null). */
export type SearchScope = { deckIds: ReadonlySet<number>; notesFolder: string } | null

/** Spaces (when searching everything), decks, notes and cards matching `query`. */
export function SearchResults({
  query,
  scope,
  spaces,
  decks,
  onOpenSpace,
  onOpenDeck,
  onOpenNote,
  onOpenCard,
  notify
}: {
  query: string
  scope: SearchScope
  spaces: SpaceInfo[]
  decks: DeckInfo[]
  onOpenSpace: (id: number) => void
  onOpenDeck: (id: number) => void
  onOpenNote: (path: string, line?: number) => void
  onOpenCard: (card: CardRecord) => void
  notify: Notify
}) {
  const [cards, setCards] = useState<CardRecord[]>([])
  const [notes, setNotes] = useState<NoteMatch[]>([])
  const q = query.trim().toLowerCase()

  useEffect(() => {
    if (!q) {
      setNotes([])
      return setCards([])
    }
    const timer = setTimeout(() => {
      window.api
        .searchCards(q, null)
        .then(setCards)
        .catch((e) => notify(errorMessage(e), 'error'))
      window.api.searchNotes(q).then(setNotes, () => setNotes([]))
    }, 150)
    return () => clearTimeout(timer)
  }, [q, notify])

  const inScope = (deckId: number): boolean => !scope || scope.deckIds.has(deckId)
  const spaceResults = scope ? [] : spaces.filter((s) => s.name.toLowerCase().includes(q))
  const deckResults = decks.filter((d) => inScope(d.id) && d.path.toLowerCase().includes(q))
  const noteResults = notes.filter((n) => !scope || isWithin(n.path, scope.notesFolder))
  const cardResults = cards.filter((c) => inScope(c.deckId))

  return (
    <div className={styles.results} role="region" aria-label="Search results">
      {spaceResults.length > 0 && <div className={styles.label}>Spaces</div>}
      {spaceResults.map((s) => (
        <button key={s.id} className={styles.result} onClick={() => onOpenSpace(s.id)}>
          <SpaceBadge space={s} size="sm" />
          <span className={styles.text}>{s.name}</span>
        </button>
      ))}

      <div className={styles.label}>Decks</div>
      {deckResults.length === 0 && <p className={styles.empty}>No decks match.</p>}
      {deckResults.slice(0, DECK_RESULTS).map((d) => (
        <button key={d.id} className={styles.result} onClick={() => onOpenDeck(d.id)}>
          <DeckIcon deck={d} className={styles.icon} />
          <span className={styles.text}>
            <span>{d.name}</span>
            {d.parentId !== null && <span className={styles.detail}>{displayPath(d.path)}</span>}
          </span>
        </button>
      ))}

      {noteResults.length > 0 && <div className={styles.label}>Notes</div>}
      {noteResults.slice(0, NOTE_RESULTS).map((n) => (
        <button key={n.path} className={styles.result} title={n.path} onClick={() => onOpenNote(n.path, n.line ?? undefined)}>
          <span className={`${styles.icon} ${styles.noteIcon}`}>
            <NoteIcon />
          </span>
          <span className={styles.text}>
            <span>{n.name}</span>
            {n.snippet && <span className={styles.detail}>{n.snippet}</span>}
          </span>
        </button>
      ))}

      <div className={styles.label}>Cards</div>
      {cardResults.length === 0 && <p className={styles.empty}>No cards match.</p>}
      {cardResults.slice(0, CARD_RESULTS).map((c) => (
        <button key={c.id} className={styles.result} onClick={() => onOpenCard(c)}>
          <span className={styles.text}>
            <span>{previewText(c.front) || '–'}</span>
            <span className={styles.detail}>
              {previewText(c.back)} · {c.deckName.split('::').at(-1)}
            </span>
          </span>
        </button>
      ))}
      {cardResults.length > CARD_RESULTS && (
        <p className={styles.empty}>
          {cardResults.length >= 500 ? '500+' : cardResults.length - CARD_RESULTS} more. Type more to narrow it down.
        </p>
      )}
    </div>
  )
}
