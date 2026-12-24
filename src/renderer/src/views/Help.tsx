import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { PlayIcon, SearchIcon, X } from 'lucide-react'
import { dialogOpen } from '../dialogLayers'
import { findHelp, renderHelp, searchHelp, TOPICS } from '../help'
import { Button } from '../components/shadcn/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '../components/shadcn/dialog'
import { isMac } from '../platform'
import styles from '../css/Help.module.css'

const onHelpLink = (open: (to: string) => void) => (e: MouseEvent) => {
  const link = (e.target as HTMLElement).closest('a[data-help]')
  if (!link) return
  e.preventDefault()
  open(link.getAttribute('data-help')!)
}

/**
 * The help in a dialog over the app, at `to` (a page, or a section of it: "studying#deck-options"). Whatever is open
 * underneath, a study session or a card being edited, stays as it was.
 */
export function Help({
  to,
  onOpen,
  onClose,
  onIntroduction
}: {
  to: string
  onOpen: (to: string) => void
  onClose: () => void
  onIntroduction: () => void
}) {
  const [query, setQuery] = useState('')
  const [openedOverDialog] = useState(dialogOpen)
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
  const opener = useRef(document.activeElement as HTMLElement | null)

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
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent
        className={styles.dialog}
        aria-modal="true"
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          search.current?.focus()
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          if (opener.current?.isConnected) opener.current.focus()
        }}
        // the study screen listens on the window for 1–4, Space and Escape
        onKeyDown={(e) => e.stopPropagation()}
      >
        <header className={styles.header}>
          <div className={styles.headerText}>
            <DialogTitle className={styles.title}>Help</DialogTitle>
            <DialogDescription className={styles.subtitle}>How BrainSpace works, with a search across all topics</DialogDescription>
          </div>
          <div className={styles.headerActions}>
            {!openedOverDialog && (
              <Button variant="ghost" size="sm" onClick={onIntroduction}>
                <PlayIcon /> Watch the introduction
              </Button>
            )}
            <DialogClose asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Close help">
                <X size={18} />
              </Button>
            </DialogClose>
          </div>
        </header>
        <div className={styles.layout}>
          <nav className={styles.sidebar} aria-label="Help topics">
            <label className={`search ${styles.search}`}>
              <SearchIcon size={15} />
              <input ref={search} type="search" placeholder="Search the help" value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
            <div className={styles.topics}>
              {TOPICS.map((topic) => {
                const active = !query && topic === found.topic
                return (
                  <Button
                    key={topic.id}
                    variant="ghost"
                    className={active ? styles.activeTopic : styles.topic}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => open(topic.id)}
                  >
                    {topic.title}
                  </Button>
                )
              })}
            </div>
          </nav>

          <div ref={body} className={styles.content}>
            {query ? (
              <section className={styles.results} aria-live="polite">
                {hits.length === 0 && <p className="muted">Nothing found for “{query}”.</p>}
                {hits.map((hit) => (
                  <button key={hit.topic.id + (hit.section?.id ?? '')} className={styles.hit} onClick={() => open(hit.section ? `${hit.topic.id}#${hit.section.id}` : hit.topic.id)}>
                    <b>{hit.title}</b>
                    {hit.section && <span className="muted small">{hit.topic.title}</span>}
                    <span className={`muted small ${styles.snippet}`}>{hit.snippet}</span>
                  </button>
                ))}
              </section>
            ) : (
              <article ref={article} className={styles.text} onClick={onHelpLink(open)} dangerouslySetInnerHTML={{ __html: html }} />
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
