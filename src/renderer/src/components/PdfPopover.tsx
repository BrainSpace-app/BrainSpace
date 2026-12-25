import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { CopyIcon, FilePlus2Icon, LayersIcon, MessageSquarePlusIcon, Trash2Icon } from 'lucide-react'
import type { PdfAnnotation, PdfAnnotationColor } from '../../../shared/pdfs'
import type { PdfAnchor } from '../pdfSelection'
import { ColorButtons, Tip, type AnnotationActions } from './PdfParts'
import { Button } from './shadcn/button'
import { Popover, PopoverAnchor, PopoverContent } from './shadcn/popover'
import styles from '../css/PdfViewer.module.css'

const percent = (share: number): string => `${share * 100}%`

function PagePopover({
  anchor,
  host,
  label,
  className,
  boundary,
  onClose,
  children
}: {
  anchor: PdfAnchor
  host: HTMLElement
  label: string
  className: string
  boundary: HTMLElement | null
  onClose: () => void
  children: ReactNode
}) {
  const { x, y, w, h } = anchor.rect
  return (
    <Popover open onOpenChange={(open) => !open && onClose()}>
      {createPortal(
        <PopoverAnchor className={styles.popoverAnchor} style={{ left: percent(x), top: percent(y), width: percent(w), height: percent(h) }} />,
        host
      )}
      <PopoverContent
        side={anchor.side}
        sideOffset={8}
        collisionBoundary={boundary}
        collisionPadding={8}
        hideWhenDetached
        aria-label={label}
        className={`${styles.pagePopover} ${className}`}
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          if (document.activeElement === document.body) boundary?.querySelector<HTMLElement>('[tabindex]')?.focus({ preventScroll: true, focusVisible: false })
        }}
      >
        {children}
      </PopoverContent>
    </Popover>
  )
}

export function SelectionPopover({
  anchor,
  host,
  boundary,
  color,
  noteLabel,
  onHighlight,
  onComment,
  onNote,
  onCard,
  onCopy,
  onClose
}: {
  anchor: PdfAnchor
  host: HTMLElement
  boundary: HTMLElement | null
  color: PdfAnnotationColor
  noteLabel: string
  onHighlight: (color: PdfAnnotationColor) => void
  onComment: () => void
  onNote: () => void
  onCard: () => void
  onCopy: () => void
  onClose: () => void
}) {
  return (
    <PagePopover anchor={anchor} host={host} boundary={boundary} label="Selected text" className={styles.selectionPopover} onClose={onClose}>
      <ColorButtons value={color} verb="Highlight" onPick={onHighlight} />
      <span className={styles.barDivider} />
      <Tip label="Highlight and comment">
        <Button size="icon-sm" variant="ghost" aria-label="Highlight and comment" onClick={onComment}>
          <MessageSquarePlusIcon />
        </Button>
      </Tip>
      <Tip label="Copy image & reference">
        <Button size="icon-sm" variant="ghost" aria-label="Copy image & reference" onClick={onCopy}>
          <CopyIcon />
        </Button>
      </Tip>
      <span className={styles.barDivider} />
      <Tip label={noteLabel}>
        <Button size="sm" variant="ghost" onClick={onNote}>
          <FilePlus2Icon /> To note
        </Button>
      </Tip>
      <Button size="sm" variant="ghost" onClick={onCard}>
        <LayersIcon /> Make card
      </Button>
    </PagePopover>
  )
}

export function AnnotationPopover({
  ann,
  anchor,
  host,
  boundary,
  noteLabel,
  actions,
  onClose
}: {
  ann: PdfAnnotation
  anchor: PdfAnchor
  host: HTMLElement
  boundary: HTMLElement | null
  noteLabel: string
  actions: AnnotationActions
  onClose: () => void
}) {
  return (
    <PagePopover anchor={anchor} host={host} boundary={boundary} label="Annotation" className={styles.annotationPopover} onClose={onClose}>
      <textarea
        className={styles.popoverComment}
        aria-label="Comment"
        placeholder="Add a comment…"
        rows={2}
        autoFocus
        value={ann.comment}
        onChange={(e) => actions.onComment(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
          e.preventDefault()
          onClose()
        }}
      />
      <div className={styles.popoverRow}>
        <ColorButtons value={ann.color} verb="Make" onPick={actions.onColor} />
        <div className={styles.popoverActions}>
          <Tip label={noteLabel}>
            <Button size="icon-sm" variant="ghost" aria-label={noteLabel} onClick={actions.onNote}>
              <FilePlus2Icon />
            </Button>
          </Tip>
          <Tip label="Make a flashcard">
            <Button size="icon-sm" variant="ghost" aria-label="Make a flashcard" onClick={actions.onCard}>
              <LayersIcon />
            </Button>
          </Tip>
          <Tip label="Copy image & reference">
            <Button size="icon-sm" variant="ghost" aria-label="Copy image & reference" onClick={actions.onCopy}>
              <CopyIcon />
            </Button>
          </Tip>
          <Tip label="Delete">
            <Button size="icon-sm" variant="ghost" aria-label="Delete annotation" onClick={actions.onDelete}>
              <Trash2Icon />
            </Button>
          </Tip>
        </div>
      </div>
    </PagePopover>
  )
}
