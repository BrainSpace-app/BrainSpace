import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { SearchIcon } from 'lucide-react'
import { findHelp, renderHelp, searchHelp, TOPICS } from '../help'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '../components/shadcn/sheet'
import { isMac } from '../platform'
import styles from '../css/Help.module.css'

const onHelpLink = (open: (to: string) => void) => (e: MouseEvent) => {
  const link = (e.target as HTMLElement).closest('a[data-help]')
  if (!link) return
  e.preventDefault()
  open(link.getAttribute('data-help')!)
}

/**
 * The help in a sheet over the app, at `to` (a page, or a section of it: "studying#deck-options"). Whatever is open
 * underneath, a study session or a card being edited, stays as it was.
 */
export function Help({ to, onOpen, onClose }: { to: string; onOpen: (to: string) => void; onClose: () => void }) {
  const [query, setQuery] = useState('')
  // opened again at another place, by a "?" or the menu: that place, not the search results
  const [shown, setShown] = useState(to)
  if (shown !== to) {
    setShown(to)
    setQuery('')
  }
  const found = findHelp(to) ?? { topic: TOPICS[0] }
  const html = useMemo(() => renderHelp(found.topic.markdown, isMac), [found.topic])
  const hits = useMemo(() => searchHelp(query), [query])
  const article = useRef<HTMLElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const [before] = useState(() => document.activeElement as HTMLElement | null)

  useEffect(() => {
    const target = found.section && article.current?.querySelector(`#help-${found.section.id}`)
    if (target) target.scrollIntoView({ block: 'start' })
    else body.current?.scrollTo({ top: 0 })
  }, [found.topic, found.section])

  const open = (next: string): void => {
    setQuery('')
    onOpen(next)
  }

  return (
    <Sheet open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <SheetContent
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          search.current?.focus()
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          if (before?.isConnected) before.focus()
        }}
        // the study screen listens on the window for 1–4, Space and Escape
        onKeyDown={(e) => e.stopPropagation()}
      >
        <SheetHeader>
          <SheetTitle>Help</SheetTitle>
          <SheetDescription className={styles.hidden}>How BrainSpace works, with a search across all topics</SheetDescription>
        </SheetHeader>
        <div ref={body} className={styles.body}>
          <div className={styles.page}>
            <nav className={styles.nav}>
              <label className="search">
                <SearchIcon size={15} />
                <input ref={search} type="search" placeholder="Search the help" value={query} onChange={(e) => setQuery(e.target.value)} />
              </label>
              {TOPICS.map((topic) => (
                <button key={topic.id} className={`tree-row ${!query && topic === found.topic ? 'active' : ''}`} onClick={() => open(topic.id)}>
                  <span className="tree-name">{topic.title}</span>
                </button>
              ))}
            </nav>

            {query ? (
              <section className={styles.results} aria-live="polite">
                {hits.length === 0 && <p className="muted">Nothing found for “{query}”.</p>}
                {hits.map((hit) => (
                  <button key={hit.topic.id + (hit.section?.id ?? '')} className={styles.hit} onClick={() => open(hit.section ? `${hit.topic.id}#${hit.section.id}` : hit.topic.id)}>
                    <b>{hit.title}</b>
                    {hit.section && <span className="muted small"> · {hit.topic.title}</span>}
                    <span className={`muted small ${styles.snippet}`}>{hit.snippet}</span>
                  </button>
                ))}
              </section>
            ) : (
              <article ref={article} className={`panel ${styles.text}`} onClick={onHelpLink(open)} dangerouslySetInnerHTML={{ __html: html }} />
            )}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  )
}
