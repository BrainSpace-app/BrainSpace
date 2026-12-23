import styles from '../css/TagInput.module.css'
import { useRef, useState } from 'react'
import { displayPath } from '../decks'
import { formatTags, parseTags, tagEntry, tagTone, typeTags } from '../tags'

export function TagChip({ tag, onClick, onRemove }: { tag: string; onClick?: () => void; onRemove?: () => void }) {
  const label = displayPath(tag)
  const className = `${styles.tag} ${styles[`tag-${tagTone(tag)}`] ?? ''}`
  if (onClick)
    return (
      <button type="button" className={className} title={`Show cards matching “${tag}”`} onClick={(e) => { e.stopPropagation(); onClick() }}>
        {label}
      </button>
    )
  return (
    <span className={className} title={tag}>
      {label}
      {onRemove && (
        <button type="button" className={styles.remove} aria-label={`Remove tag ${tag}`} onClick={(e) => { e.stopPropagation(); onRemove() }}>
          ×
        </button>
      )}
    </span>
  )
}

const VISIBLE = 2

/** Chips for a table row: the first few, and how many more there are. */
export function TagList({ tags, onTag }: { tags: string; onTag: (tag: string) => void }) {
  const all = parseTags(tags)
  return (
    <div className={styles.list} title={all.length > VISIBLE ? all.join(', ') : undefined}>
      {all.slice(0, VISIBLE).map((tag) => <TagChip key={tag} tag={tag} onClick={() => onTag(tag)} />)}
      {all.length > VISIBLE && <span className={styles.more}>+{all.length - VISIBLE}</span>}
    </div>
  )
}

export function TagInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [typing, setTyping] = useState({ draft: '', added: false })
  const input = useRef<HTMLInputElement>(null)
  // the form was cleared or saved: what was being typed is gone too
  const current = typing.draft && !parseTags(value).includes(typing.draft) ? { draft: '', added: false } : typing
  const { chips, draft } = tagEntry(value, current.draft, current.added)
  const finish = (): void => setTyping({ draft: '', added: false })

  return (
    <div className={styles.input} onClick={() => input.current?.focus()}>
      {chips.map((tag) => (
        <TagChip key={tag} tag={tag} onRemove={() => onChange(formatTags([...chips.filter((t) => t !== tag), ...(current.added ? [draft] : [])]))} />
      ))}
      <input
        ref={input}
        className={styles.entry}
        aria-label="Tags"
        value={draft}
        placeholder={chips.length ? 'Add a tag…' : 'Type a tag, then press Space'}
        onChange={(e) => {
          const next = typeTags(chips, e.target.value)
          setTyping({ draft: next.draft, added: next.added })
          onChange(next.value)
        }}
        onBlur={finish}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter' && draft) {
            e.preventDefault()
            e.stopPropagation()
            finish()
          } else if (e.key === 'Backspace' && !draft && chips.length) {
            e.preventDefault()
            onChange(formatTags(chips.slice(0, -1)))
          }
        }}
      />
    </div>
  )
}
