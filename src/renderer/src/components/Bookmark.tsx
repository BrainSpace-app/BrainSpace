import { Bookmark } from 'lucide-react'
import { BOOKMARKED_TERM, parseSearch, withBookmarkTerm } from '../../../shared/bookmarks'
import styles from '../css/Bookmarks.module.css'
import { Toggle } from './shadcn/toggle'

/** The small bookmark that shows a card is bookmarked. */
export function BookmarkMark({ className = '' }: { className?: string }) {
  return (
    <span className={`${styles.mark} ${className}`} title="Bookmarked" role="img" aria-label="Bookmarked">
      <Bookmark />
    </span>
  )
}

/** Keeps the card search to bookmarked cards by putting `is:bookmarked` in front of it, where the learner can see it. */
export function BookmarkFilter({ query, onChange, compact = false }: { query: string; onChange: (query: string) => void; compact?: boolean }) {
  return (
    <Toggle
      className={`${styles.filter} ${compact ? styles.compact : ''}`}
      pressed={parseSearch(query).bookmarkedOnly}
      onPressedChange={(pressed) => onChange(withBookmarkTerm(query, pressed))}
      aria-label={compact ? 'Only bookmarked cards' : undefined}
      title={`Show only bookmarked cards (searches for ${BOOKMARKED_TERM})`}
    >
      <Bookmark />
      {!compact && ' Bookmarked'}
    </Toggle>
  )
}
