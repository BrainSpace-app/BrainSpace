import { ChevronRight, Search } from 'lucide-react'
import { useRef, useState } from 'react'
import type { DeckInfo } from '../../../shared/api'
import { searchHidesNewCard, type CardFaces } from '../../../shared/quickCard'
import { updateSetting, useSetting } from '../settings'
import { plural, type Notify } from '../util'
import { AddCardRow } from './AddCardRow'
import { BookmarkFilter } from './Bookmark'
import { CardList } from './Cards'
import { Button } from './shadcn/button'
import { Input } from './shadcn/input'
import styles from '../css/DeckCards.module.css'

const OPEN_DECKS = 'spaceOpenDecks'
const readOpen = (stored: unknown): number[] => (Array.isArray(stored) ? stored.filter((id): id is number => typeof id === 'number') : [])

/** The decks folded open to show their cards, shared by spaces and folder pages so a deck stays open in both. */
export function useOpenDecks(): { isOpen: (id: number) => boolean; toggle: (id: number) => void } {
  const [open] = useSetting(OPEN_DECKS, readOpen)
  return {
    isOpen: (id) => open.includes(id),
    toggle: (id) => updateSetting(OPEN_DECKS, readOpen, (now) => (now.includes(id) ? now.filter((d) => d !== id) : [...now, id]))
  }
}

export function DeckToggle({ deck, open, onToggle }: { deck: DeckInfo; open: boolean; onToggle: () => void }) {
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-expanded={open}
      aria-label={open ? `Hide the cards of ${deck.name}` : `Show the cards of ${deck.name}`}
      onClick={(e) => {
        e.stopPropagation()
        onToggle()
      }}
    >
      <ChevronRight className={`${styles.chevron} ${open ? styles.open : ''}`} />
    </Button>
  )
}

/** A deck's cards below its row: searched, scrolled through and edited without leaving the page. */
export function DeckCards({ deck, decks, version, notify, onChanged }: { deck: DeckInfo; decks: DeckInfo[]; version: number; notify: Notify; onChanged: () => void }) {
  const [query, setQuery] = useState('')
  const [count, setCount] = useState({ count: deck.total, more: false })
  const panelRef = useRef<HTMLDivElement>(null)
  const latestQuery = useRef(query)
  latestQuery.current = query

  const onAdded = (card: CardFaces): void => {
    if (searchHidesNewCard(latestQuery.current, card)) notify('Card added. The filter hides it in this list.')
    else panelRef.current?.querySelector('.table-scroll')?.scrollTo({ top: 0 })
    onChanged()
  }

  return (
    <div ref={panelRef} className={styles.panel}>
      <div className={styles.head}>
        <label className={styles.search}>
          <Search aria-hidden="true" />
          <Input type="search" value={query} placeholder="Filter cards" aria-label={`Search the cards of ${deck.name}`} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <BookmarkFilter query={query} onChange={setQuery} compact />
        <span className={styles.count}>{query ? `${count.count}${count.more ? '+' : ''} of ${deck.total}` : plural(deck.total, 'card')}</span>
      </div>
      <CardList compact decks={decks} deckId={deck.id} query={query} version={version} onCount={(n, more) => setCount({ count: n, more })} onChanged={onChanged} onTag={setQuery} notify={notify} />
      <AddCardRow deck={deck} notify={notify} onAdded={onAdded} onChanged={onChanged} />
    </div>
  )
}
