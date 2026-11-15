import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { findHelp, renderHelp, searchHelp, TOPICS } from '../help'
import { CloseIcon, SearchIcon } from '../components/Icons'
import { isMac } from '../platform'
import styles from '../css/Help.module.css'

/** Follows a click on a link to another help page (data-help, see help.ts) instead of leaving the app. */
const onHelpLink = (open: (to: string) => void) => (e: MouseEvent) => {
  const link = (e.target as HTMLElement).closest('a[data-help]')
  if (!link) return
  e.preventDefault()
  open(link.getAttribute('data-help')!)
}

/**
 * The help, in a drawer over the app: its contents, a search across all pages, and one page, scrolled to `to`'s
 * section. Whatever is open underneath (a study session, a card being edited) stays as it was.
 */
export function Help({ to, onOpen, onClose }: { to: string; onOpen: (to: string) => void; onClose: () => void }) {
  const [query, setQuery] = useState('')
  // opened again at another place (a "?", the menu): show that instead of the search results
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
  // what had the focus before, to get it back on closing
  const [before] = useState(() => document.activeElement as HTMLElement | null)
  const backdrop = useRef<HTMLDivElement>(null)

  // the rest of the window (the app, an open dialog) is out of reach meanwhile, also for Tab; before the focus
  // returns there on closing (effects are cleaned up in this order)
  useEffect(() => {
    const others = [...document.body.children].filter((el): el is HTMLElement => el instanceof HTMLElement && el !== backdrop.current && !el.inert)
    for (const el of others) el.inert = true
    return () => {
      for (const el of others) el.inert = false
    }
  }, [])

  useEffect(() => {
    search.current?.focus()
    return () => before?.focus()
  }, [before])

  useEffect(() => {
    const target = found.section && article.current?.querySelector(`#help-${found.section.id}`)
    if (target) target.scrollIntoView({ block: 'start' })
    // another page: from its top
    else body.current?.scrollTo({ top: 0 })
  }, [found.topic, found.section])

  const open = (next: string): void => {
    setQuery('')
    onOpen(next)
  }

  return createPortal(
    <div
      ref={backdrop}
      className={styles.backdrop}
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return
        // the click would take the focus that closing gives back
        e.preventDefault()
        onClose()
      }}
    >
      <aside
        className={styles.drawer}
        role="dialog"
        aria-modal="true"
        aria-label="Help"
        // clicks on its text keep the focus in here, so keys never reach the screen underneath
        tabIndex={-1}
        onKeyDown={(e) => {
          // keep keys (1–4, Space, Escape while studying) from reaching the window's listeners
          e.stopPropagation()
          if (e.key === 'Escape') onClose()
        }}
      >
        <header className={styles.head}>
          <h1 className={styles.title}>Help</h1>
          <button className={`icon-button ${styles.close}`} title="Close help" aria-label="Close help" onClick={onClose}>
            <CloseIcon />
          </button>
        </header>
        <div ref={body} className={styles.body}>
          <div className={styles.page}>
            <nav className={styles.nav}>
              <label className="search">
                <SearchIcon />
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
      </aside>
    </div>,
    document.body
  )
}
