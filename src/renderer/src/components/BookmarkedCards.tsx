import { useMemo, useState } from 'react'
import type { DeckInfo } from '../../../shared/api'
import { BOOKMARKED_TERM } from '../../../shared/bookmarks'
import styles from '../css/BookmarkedCards.module.css'
import { plural, type Notify } from '../util'
import { CardList } from './Cards'
import { Input } from './shadcn/input'

const NONE_BOOKMARKED = "No card is bookmarked here. Bookmark a card while you study it, or in a deck's card list, and it shows up here."

/** The bookmarked cards of some decks, in the card list of a deck page: opened, stepped through, edited and unbookmarked there. */
export function BookmarkedCards({
  decks: deckIds,
  allDecks,
  version,
  notify,
  onChanged
}: {
  decks: number[]
  allDecks: DeckInfo[]
  version: number
  notify: Notify
  onChanged: () => void
}) {
  const [text, setText] = useState('')
  const [count, setCount] = useState<{ count: number; more: boolean } | null>(null)
  const key = deckIds.join(',')
  const scope = useMemo(() => (key ? key.split(',').map(Number) : []), [key])
  return (
    <div className={styles.panel}>
      <div className={styles.head}>
        <Input type="search" value={text} placeholder="Filter front, back or tags" aria-label="Search the bookmarked cards" onChange={(e) => setText(e.target.value)} />
        {count && <span className={styles.count}>{count.more ? `${count.count}+ bookmarked cards` : plural(count.count, 'bookmarked card')}</span>}
      </div>
      <CardList
        compact
        decks={allDecks}
        deckId={scope}
        query={`${BOOKMARKED_TERM} ${text}`.trim()}
        version={version}
        onCount={(n, more) => setCount({ count: n, more })}
        onChanged={onChanged}
        onTag={setText}
        notify={notify}
        empty={text ? undefined : NONE_BOOKMARKED}
      />
    </div>
  )
}
