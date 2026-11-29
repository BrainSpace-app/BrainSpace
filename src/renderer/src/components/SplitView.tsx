import { useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { ArrowLeftRightIcon, FileTextIcon, ListIcon, PresentationIcon, XIcon } from 'lucide-react'
import { allNotes, noteName, parentPath } from '../../../shared/notes'
import { pdfName } from '../../../shared/pdfs'
import { DEFAULT_SHARE, clampShare, loadSplitLayout, saveSplitLayout, type SplitLayout, type SplitPane } from '../splitView'
import { Button } from './shadcn/button'
import { Input } from './shadcn/input'
import styles from '../css/SplitView.module.css'

type Openable = Exclude<SplitPane, { page: 'choose' }>

const fileName = (path: string): string => path.split('/').at(-1) ?? path
const titleOf = (pane: Openable): string => (pane.page === 'note' ? noteName(fileName(pane.path)) : pdfName(fileName(pane.path)))

/**
 * The main area, and next to it a second pane with a note or a PDF: slides on one side and notes on the other,
 * as in a lecture. Without a pane it is the main area alone.
 */
export function SplitView({
  pane,
  onChange,
  onClose,
  renderPage,
  children
}: {
  pane: SplitPane | null
  onChange: (pane: SplitPane) => void
  onClose: () => void
  renderPage: (pane: Openable) => ReactNode
  /** The main area. */
  children: ReactNode
}) {
  const [layout, setLayout] = useState(loadSplitLayout)
  const containerRef = useRef<HTMLDivElement>(null)
  const frame = useRef(0)
  const latest = useRef(layout)

  const commit = (next: SplitLayout): void => {
    latest.current = next
    setLayout(next)
    saveSplitLayout(next)
  }

  const shareAt = (clientX: number): number => {
    const rect = containerRef.current!.getBoundingClientRect()
    const fromEdge = layout.side === 'right' ? rect.right - clientX : clientX - rect.left
    return clampShare(fromEdge / rect.width)
  }

  // while dragging: one update per frame, saved on release
  const drag = (e: PointerEvent<HTMLDivElement>): void => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
    latest.current = { ...layout, share: shareAt(e.clientX) }
    frame.current ||= requestAnimationFrame(() => {
      frame.current = 0
      setLayout(latest.current)
    })
  }

  const release = (e: PointerEvent<HTMLDivElement>): void => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
    e.currentTarget.releasePointerCapture(e.pointerId)
    cancelAnimationFrame(frame.current)
    frame.current = 0
    commit(latest.current)
  }

  // the pane grows when the separator moves away from it
  const towardPane = layout.side === 'right' ? 'ArrowLeft' : 'ArrowRight'
  const awayFromPane = layout.side === 'right' ? 'ArrowRight' : 'ArrowLeft'

  return (
    <div ref={containerRef} className={styles.layout}>
      {children}
      {pane && (
        <section
          className={`${styles.pane} ${layout.side === 'left' ? styles.left : ''}`}
          style={{ flexBasis: `${layout.share * 100}%` }}
          aria-label="Split view"
        >
          <div
            className={styles.separator}
            role="separator"
            tabIndex={0}
            aria-label="Resize split view"
            aria-orientation="vertical"
            aria-valuemin={25}
            aria-valuemax={75}
            aria-valuenow={Math.round(layout.share * 100)}
            title="Drag to resize · double-click for half and half"
            onPointerDown={(e) => {
              e.preventDefault()
              e.currentTarget.setPointerCapture(e.pointerId)
            }}
            onPointerMove={drag}
            onPointerUp={release}
            onPointerCancel={release}
            onDoubleClick={() => commit({ ...layout, share: DEFAULT_SHARE })}
            onKeyDown={(e) => {
              const step = e.key === towardPane ? 0.05 : e.key === awayFromPane ? -0.05 : 0
              if (step) {
                e.preventDefault()
                commit({ ...layout, share: clampShare(layout.share + step) })
              } else if (e.key === 'Home') {
                e.preventDefault()
                commit({ ...layout, share: DEFAULT_SHARE })
              }
            }}
          />
          <header className={styles.header}>
            {pane.page === 'choose' ? (
              <span className={styles.title}>Open beside</span>
            ) : (
              <>
                {pane.page === 'note' ? <FileTextIcon size={14} /> : <PresentationIcon size={14} />}
                <span className={styles.title} title={pane.path}>
                  {titleOf(pane)}
                </span>
                <Button size="icon-sm" variant="ghost" title="Open something else" aria-label="Open something else" onClick={() => onChange({ page: 'choose' })}>
                  <ListIcon size={14} />
                </Button>
              </>
            )}
            <Button
              size="icon-sm"
              variant="ghost"
              title="Swap sides"
              aria-label="Swap sides"
              onClick={() => commit({ ...layout, side: layout.side === 'right' ? 'left' : 'right' })}
            >
              <ArrowLeftRightIcon size={14} />
            </Button>
            <Button size="icon-sm" variant="ghost" title="Close split view" aria-label="Close split view" onClick={onClose}>
              <XIcon size={14} />
            </Button>
          </header>
          <div className={styles.body} data-pane="split">
            {pane.page === 'choose' ? <SplitPicker onPick={onChange} /> : renderPage(pane)}
          </div>
        </section>
      )}
    </div>
  )
}

/** The notes and PDFs to open in the split view, filtered by what is typed. */
function SplitPicker({ onPick }: { onPick: (pane: Openable) => void }) {
  const [items, setItems] = useState<Openable[] | null>(null)
  const [query, setQuery] = useState('')

  useEffect(() => {
    let live = true
    void Promise.all([window.api.noteTree(), window.api.pdfList('')]).then(
      ([tree, pdfs]) => {
        if (!live) return
        const notes = allNotes(tree).map((n): Openable => ({ page: 'note', path: n.path }))
        setItems([...pdfs.map((p): Openable => ({ page: 'pdf', path: p.path })), ...notes])
      },
      () => live && setItems([])
    )
    return () => {
      live = false
    }
  }, [])

  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    return (items ?? []).filter((item) => words.every((w) => item.path.toLowerCase().includes(w)))
  }, [items, query])

  return (
    <div className={styles.picker}>
      <p className={styles.hint}>Open a note or slides next to this page, for example to take notes during a lecture.</p>
      <Input
        autoFocus
        aria-label="Find a note or PDF"
        placeholder="Find a note or PDF…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && shown[0]) onPick(shown[0])
        }}
      />
      {items && shown.length === 0 && <p className={styles.hint}>{items.length === 0 ? 'There are no notes or PDFs yet.' : 'Nothing matches.'}</p>}
      <ul className={styles.list}>
        {shown.map((item) => {
          const folder = parentPath(item.path)
          return (
            <li key={`${item.page}:${item.path}`}>
              <button type="button" className={styles.item} onClick={() => onPick(item)}>
                {item.page === 'note' ? <FileTextIcon size={15} /> : <PresentationIcon size={15} />}
                <span className={styles.itemName}>{titleOf(item)}</span>
                {folder && <span className={styles.itemFolder}>{folder}</span>}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
