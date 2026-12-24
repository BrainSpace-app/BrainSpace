import { useEffect, useRef, useState, type DragEvent, type PointerEvent, type ReactNode, type SyntheticEvent } from 'react'
import { FileTextIcon, PresentationIcon, XIcon } from 'lucide-react'
import { noteName } from '../../../shared/notes'
import { pdfName } from '../../../shared/pdfs'
import { getSidebarCarried, isDragOutside, setActiveCarried } from '../dragItem'
import {
  DEFAULT_SHARE,
  boundaryOf,
  clampShare,
  dropInto,
  loadSplitLayout,
  paneOf,
  samePane,
  saveSplitLayout,
  sideAt,
  snapShare,
  type OpenPane,
  type SplitLayout
} from '../splitView'
import { placePath, useSharedSpaces } from '../sharedSpaces'
import { Button } from './shadcn/button'
import styles from '../css/SplitView.module.css'

/** Marks a drag of the pane by its title bar, which only moves the pane: the sidebar never takes it as a file. */
const PANE_DRAG_TYPE = 'application/x-brainspace-split-pane'

type PaneName = 'main' | 'split'

/** A page that takes dropped items itself, such as a space, keeps them: they are no drops for the split view. */
const takesDrops = (e: DragEvent): boolean => !!(e.target as Element).closest?.('[data-takes-drops]')

const fileName = (path: string): string => path.split('/').at(-1) ?? path
const titleOf = (pane: OpenPane): string => (pane.page === 'note' ? noteName(fileName(pane.path)) : pdfName(fileName(pane.path)))
const PaneIcon = ({ pane }: { pane: OpenPane }) => (pane.page === 'note' ? <FileTextIcon size={14} /> : <PresentationIcon size={14} />)

/** Where a drag over the window would land, as shares of its width, and what dropping there does. */
interface DropPreview {
  left: number
  width: number
  label: string
}

/**
 * The main area and, beside it, a second pane with a note or a PDF: the slides on one side and the notes on the other,
 * as in a lecture. A note or PDF dragged from the sidebar onto one half of the window opens there.
 */
export function SplitView({
  pane,
  onChange,
  onOpenMain,
  renderPage,
  children
}: {
  pane: OpenPane | null
  onChange: (pane: OpenPane | null) => void
  onOpenMain: (pane: OpenPane) => void
  renderPage: (pane: OpenPane) => ReactNode
  /** The main area. */
  children: ReactNode
}) {
  const { spaces: sharedSpaces } = useSharedSpaces()
  const [layout, setLayout] = useState(loadSplitLayout)
  const [preview, setPreview] = useState<DropPreview | null>(null)
  const [activePane, setActivePane] = useState<PaneName>('main')
  const containerRef = useRef<HTMLDivElement>(null)
  const movingPane = useRef(false)
  const frame = useRef(0)
  const latest = useRef(layout)

  useEffect(() => {
    const clear = (): void => {
      movingPane.current = false
      setPreview(null)
    }
    window.addEventListener('dragend', clear)
    window.addEventListener('drop', clear)
    return () => {
      window.removeEventListener('dragend', clear)
      window.removeEventListener('drop', clear)
    }
  }, [])

  useEffect(() => {
    if (!pane) setActivePane('main')
  }, [pane])

  const commit = (next: SplitLayout): void => {
    latest.current = next
    setLayout(next)
    saveSplitLayout(next)
  }

  const fractionAt = (clientX: number): number => {
    const rect = containerRef.current!.getBoundingClientRect()
    return (clientX - rect.left) / rect.width
  }

  const dragged = (): OpenPane | null => (movingPane.current ? pane : paneOf(getSidebarCarried()))

  const landing = (item: OpenPane, clientX: number) => {
    const boundary = boundaryOf(pane !== null, layout)
    const at = sideAt(fractionAt(clientX), boundary)
    return { at, boundary, result: dropInto(pane, layout.side, item, at) }
  }

  const previewOf = (item: OpenPane, clientX: number): DropPreview | null => {
    const { at, boundary, result } = landing(item, clientX)
    if ('split' in result && samePane(result.split, pane) && result.side === layout.side) return null
    const [left, width] = at === 'left' ? [0, boundary] : [boundary, 1 - boundary]
    const label = 'main' in result ? 'Open here' : !pane ? `Open on the ${at}` : samePane(result.split, pane) ? 'Move here' : 'Replace'
    return { left, width, label }
  }

  // capture: the note editor and the PDF viewer below must not take a sidebar item as dropped text
  const dragProps = {
    onDragOverCapture: (e: DragEvent<HTMLDivElement>) => {
      const item = dragged()
      if (!item) return
      if (takesDrops(e)) return setPreview(null)
      e.stopPropagation()
      const next = previewOf(item, e.clientX)
      setPreview((now) => (now && next && now.label === next.label && now.left === next.left && now.width === next.width ? now : next))
      if (!next) {
        e.dataTransfer.dropEffect = 'none'
        return
      }
      e.preventDefault()
      e.dataTransfer.dropEffect = movingPane.current ? 'move' : 'copy'
    },
    onDragLeave: (e: DragEvent<HTMLDivElement>) => {
      if (isDragOutside(e)) setPreview(null)
    },
    onDropCapture: (e: DragEvent<HTMLDivElement>) => {
      const item = dragged()
      if (!item || takesDrops(e)) return
      e.preventDefault()
      e.stopPropagation()
      movingPane.current = false
      setActiveCarried(null)
      setPreview(null)
      const { result } = landing(item, e.clientX)
      if ('main' in result) return onOpenMain(result.main)
      if (result.side !== layout.side) commit({ ...layout, side: result.side })
      onChange(result.split)
    }
  }

  const noteActivePane = (e: SyntheticEvent): void => {
    const name = (e.target as Element).closest?.('[data-pane]')?.getAttribute('data-pane')
    if (name === 'main' || name === 'split') setActivePane(name)
  }

  const shareAt = (clientX: number): number => {
    const x = fractionAt(clientX)
    return snapShare(layout.side === 'right' ? 1 - x : x)
  }

  // while dragging: one update per frame, saved on release
  const resize = (e: PointerEvent<HTMLDivElement>): void => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
    latest.current = { ...layout, share: shareAt(e.clientX) }
    frame.current ||= requestAnimationFrame(() => {
      frame.current = 0
      setLayout(latest.current)
    })
  }

  const release = (e: PointerEvent<HTMLDivElement>): void => {
    document.documentElement.classList.remove('resizing')
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
    e.currentTarget.releasePointerCapture(e.pointerId)
    cancelAnimationFrame(frame.current)
    frame.current = 0
    commit(latest.current)
  }

  // the pane grows when the divider moves away from it
  const towardPane = layout.side === 'right' ? 'ArrowLeft' : 'ArrowRight'
  const awayFromPane = layout.side === 'right' ? 'ArrowRight' : 'ArrowLeft'

  return (
    <div
      ref={containerRef}
      className={styles.layout}
      data-active-pane={pane ? activePane : undefined}
      onPointerDownCapture={noteActivePane}
      onFocusCapture={noteActivePane}
      {...dragProps}
    >
      <div className={styles.frame} data-pane="main" data-pane-frame>
        {children}
      </div>
      {pane && (
        <section
          className={`${styles.pane} ${layout.side === 'left' ? styles.left : ''}`}
          style={{ flexBasis: `${layout.share * 100}%` }}
          aria-label={`Split view: ${titleOf(pane)}`}
          data-pane="split"
          data-pane-frame
        >
          <div
            className={styles.divider}
            role="separator"
            tabIndex={0}
            aria-label="Resize split view"
            aria-orientation="vertical"
            aria-valuemin={25}
            aria-valuemax={75}
            aria-valuenow={Math.round(layout.share * 100)}
            title="Drag to resize · double-click for half and half"
            onPointerDown={(e) => {
              if (e.button !== 0) return
              e.preventDefault()
              e.currentTarget.setPointerCapture(e.pointerId)
              document.documentElement.classList.add('resizing')
            }}
            onPointerMove={resize}
            onPointerUp={release}
            onPointerCancel={release}
            onLostPointerCapture={() => document.documentElement.classList.remove('resizing')}
            onDoubleClick={() => commit({ ...layout, share: DEFAULT_SHARE })}
            onKeyDown={(e) => {
              const step = e.key === towardPane ? 0.05 : e.key === awayFromPane ? -0.05 : 0
              if (!step && e.key !== 'Home') return
              e.preventDefault()
              e.stopPropagation()
              commit({ ...layout, share: step ? clampShare(layout.share + step) : DEFAULT_SHARE })
            }}
          >
            <span className={styles.grip} />
          </div>
          <header
            className={styles.titleBar}
            draggable
            title="Drag to the other side to move the pane"
            onDragStart={(e) => {
              movingPane.current = true
              e.dataTransfer.effectAllowed = 'move'
              e.dataTransfer.setData(PANE_DRAG_TYPE, pane.path)
            }}
            onDragEnd={() => (movingPane.current = false)}
          >
            <PaneIcon pane={pane} />
            <span className={styles.title} title={placePath(sharedSpaces, pane.path)}>
              {titleOf(pane)}
            </span>
            <Button size="icon-xs" variant="ghost" className={styles.close} aria-label="Close split view" title="Close split view" onClick={() => onChange(null)}>
              <XIcon />
            </Button>
          </header>
          <div className={styles.body}>{renderPage(pane)}</div>
        </section>
      )}
      {preview && (
        <div className={styles.dropLayer} aria-hidden data-drop-preview>
          <div className={styles.dropZone} style={{ left: `${preview.left * 100}%`, width: `${preview.width * 100}%` }}>
            <span className={styles.dropLabel}>{preview.label}</span>
          </div>
        </div>
      )}
    </div>
  )
}
