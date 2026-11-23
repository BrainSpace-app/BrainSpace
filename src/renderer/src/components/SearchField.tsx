import { useEffect, useRef } from 'react'
import { keys } from '../platform'
import { SearchIcon } from './Icons'
import styles from '../css/SearchField.module.css'

/** A search box; ⌘K (`focusRequest`) focuses it and Escape empties it. */
export function SearchField({
  value,
  onChange,
  placeholder,
  focusRequest,
  onEnter,
  className = ''
}: {
  value: string
  onChange: (value: string) => void
  placeholder: string
  /** Bumped by the menu's Search (⌘K). */
  focusRequest: number
  onEnter?: () => void
  className?: string
}) {
  const input = useRef<HTMLInputElement>(null)
  const seen = useRef(focusRequest)
  useEffect(() => {
    if (focusRequest === seen.current) return
    seen.current = focusRequest
    input.current?.focus()
    input.current?.select()
  }, [focusRequest])
  return (
    <label className={`${styles.field} ${className}`}>
      <SearchIcon />
      <input
        ref={input}
        data-slot="input"
        type="search"
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onChange('')
          if (e.key === 'Enter') onEnter?.()
        }}
      />
      <kbd className={styles.kbd}>{keys('⌘K')}</kbd>
    </label>
  )
}
