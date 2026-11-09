import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { findHelp, renderHelp, searchHelp, TOPICS } from '../help'
import { SearchIcon } from '../components/Icons'
import { isMac } from '../platform'
import styles from '../css/Help.module.css'

/** Follows a click on a link to another help page (data-help, see help.ts) instead of leaving the app. */
export const onHelpLink = (open: (to: string) => void) => (e: MouseEvent) => {
  const link = (e.target as HTMLElement).closest('a[data-help]')
  if (!link) return
  e.preventDefault()
  open(link.getAttribute('data-help')!)
}

/** The help: its contents, a search across all pages, and one page, scrolled to `to`'s section. */
export function Help({ to, onOpen }: { to: string; onOpen: (to: string) => void }) {
  const [query, setQuery] = useState('')
  const found = findHelp(to) ?? { topic: TOPICS[0] }
  const html = useMemo(() => renderHelp(found.topic.markdown, isMac), [found.topic])
  const hits = useMemo(() => searchHelp(query), [query])
  const article = useRef<HTMLElement>(null)

  useEffect(() => {
    const target = found.section && article.current?.querySelector(`#help-${found.section.id}`)
    if (target) target.scrollIntoView({ block: 'start' })
    // another page: from its top (the help pages share the scrolled <main>)
    else article.current?.closest('main')?.scrollTo({ top: 0 })
  }, [found.topic, found.section])

  const open = (next: string): void => {
    setQuery('')
    onOpen(next)
  }

  return (
    <div className={`page ${styles.page}`}>
      <nav className={styles.nav}>
        <label className="search">
          <SearchIcon />
          <input type="search" placeholder="Search the help" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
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
  )
}
