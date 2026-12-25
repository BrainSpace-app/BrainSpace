import { useEffect, useState, type RefObject } from 'react'
import { ChevronDownIcon, ChevronUpIcon, SearchIcon, XIcon } from 'lucide-react'
import type { PdfFindResult } from '../pdfDocumentViewer'
import { Button } from './shadcn/button'
import styles from '../css/PdfViewer.module.css'

export function PdfFindBar({
  inputRef,
  result,
  onFind,
  onClose
}: {
  inputRef: RefObject<HTMLInputElement | null>
  result: PdfFindResult
  onFind: (query: string, options?: { again?: boolean; previous?: boolean }) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const step = (previous: boolean): void => onFind(query, { again: true, previous })
  const meta = result.status === 'notFound' ? 'No matches' : result.total > 0 ? `${result.current} of ${result.total}` : ''

  useEffect(() => inputRef.current?.focus(), [inputRef])

  return (
    <div className={styles.findBar} role="search">
      <SearchIcon className={styles.findIcon} />
      <input
        ref={inputRef}
        className={styles.findInput}
        type="search"
        placeholder="Find in PDF"
        aria-label="Find in PDF"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          onFind(e.target.value)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') step(e.shiftKey)
          if (e.key === 'Escape') onClose()
        }}
      />
      <span className={styles.findMeta} aria-live="polite">
        {query.trim() && meta}
      </span>
      <Button size="icon-xs" variant="ghost" aria-label="Previous match" disabled={result.total === 0} onClick={() => step(true)}>
        <ChevronUpIcon />
      </Button>
      <Button size="icon-xs" variant="ghost" aria-label="Next match" disabled={result.total === 0} onClick={() => step(false)}>
        <ChevronDownIcon />
      </Button>
      <Button size="icon-xs" variant="ghost" aria-label="Close search" onClick={onClose}>
        <XIcon />
      </Button>
    </div>
  )
}
