import { useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { MessageSquareIcon, StickyNoteIcon } from 'lucide-react'
import type { PdfAnnotation, PdfRect } from '../../../shared/pdfs'
import { clamp01, type PdfAnchor } from '../pdfSelection'
import { INK_CLASS, KINDS } from './PdfParts'
import styles from '../css/PdfViewer.module.css'

export type PdfTool = 'region' | 'note'

interface Point {
  x: number
  y: number
}

const PIN_SIZE = 0.04
const MIN_REGION = 0.015

const pointIn = (element: Element, e: { clientX: number; clientY: number }): Point | null => {
  const box = element.getBoundingClientRect()
  if (!box.width || !box.height) return null
  return { x: clamp01((e.clientX - box.left) / box.width), y: clamp01((e.clientY - box.top) / box.height) }
}

const pointRect = ({ x, y }: Point): PdfRect => ({ x, y, w: 0, h: 0 })

const contains = (r: PdfRect, { x, y }: Point): boolean => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h

export function highlightAt(page: Element, annotations: PdfAnnotation[], e: { clientX: number; clientY: number }): { ann: PdfAnnotation; rect: PdfRect } | null {
  const overlay = page.querySelector('[data-pdf-overlay]')
  const point = overlay && pointIn(overlay, e)
  if (!point) return null
  for (const ann of [...annotations].reverse()) {
    const rect = ann.kind === 'highlight' ? ann.rects.find((r) => contains(r, point)) : undefined
    if (rect) return { ann, rect }
  }
  return null
}

export function PdfPageMarks({
  page,
  tool,
  annotations,
  selectedId,
  pulseId,
  onSelect,
  onCreate
}: {
  page: number
  tool: PdfTool | null
  annotations: PdfAnnotation[]
  selectedId: string | null
  pulseId: string | null
  onSelect: (ann: PdfAnnotation, anchor: PdfAnchor) => void
  onCreate: (kind: PdfTool, rect: PdfRect, anchor: PdfAnchor) => void
}) {
  const [draft, setDraft] = useState<PdfRect | null>(null)
  const dragStart = useRef<Point | null>(null)

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!tool || e.button !== 0) return
    const point = pointIn(e.currentTarget, e)
    if (!point) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    dragStart.current = point
    if (tool === 'region') setDraft(pointRect(point))
  }

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const start = dragStart.current
    const point = start && tool === 'region' ? pointIn(e.currentTarget, e) : null
    if (!start || !point) return
    setDraft({ x: Math.min(start.x, point.x), y: Math.min(start.y, point.y), w: Math.abs(point.x - start.x), h: Math.abs(point.y - start.y) })
  }

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const start = dragStart.current
    const end = pointIn(e.currentTarget, e)
    dragStart.current = null
    setDraft(null)
    if (!start || !end) return
    if (tool === 'note') {
      onCreate('note', { ...start, w: PIN_SIZE, h: PIN_SIZE }, { page, rect: pointRect(start), side: 'bottom' })
    } else if (draft && draft.w > MIN_REGION && draft.h > MIN_REGION) {
      const upward = end.y < start.y
      onCreate('region', draft, { page, rect: { ...draft, y: upward ? draft.y : draft.y + draft.h, h: 0 }, side: upward ? 'top' : 'bottom' })
    }
  }

  const cancelDrag = (): void => {
    dragStart.current = null
    setDraft(null)
  }

  const markClass = (ann: PdfAnnotation, kindClass: string): string =>
    `${styles.annRect} ${kindClass} ${INK_CLASS[ann.color]} ${ann.id === selectedId ? styles.annSelected : ''} ${ann.id === pulseId ? styles.annPulse : ''}`

  const selectAtPointer = (ann: PdfAnnotation) => (e: ReactMouseEvent<HTMLElement>) => {
    const overlay = e.currentTarget.closest('[data-pdf-overlay]')
    const point = overlay && pointIn(overlay, e)
    const keyboard = e.detail === 0
    if (point) onSelect(ann, { page, rect: keyboard ? pointRect(ann.rects[0]) : pointRect(point), side: 'bottom' })
  }

  return (
    <div
      className={`${styles.overlayLayer} ${tool === 'region' ? styles.overlayRegion : tool === 'note' ? styles.overlayPin : ''}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={cancelDrag}
    >
      {annotations.map((ann) => {
        const [first] = ann.rects
        if (!first) return null
        if (ann.kind === 'note') {
          return (
            <button
              key={ann.id}
              type="button"
              data-ann-id={ann.id}
              data-slot="pdf-pin"
              aria-label={ann.comment ? `Pin: ${ann.comment}` : 'Pin'}
              title={ann.comment || undefined}
              className={markClass(ann, styles.annNotePin)}
              style={{ left: `${first.x * 100}%`, top: `${first.y * 100}%` }}
              onClick={selectAtPointer(ann)}
            >
              {ann.comment ? <MessageSquareIcon /> : <StickyNoteIcon />}
            </button>
          )
        }
        return ann.rects.map((r, index) => (
          <div
            key={`${ann.id}-${index}`}
            data-ann-id={index === 0 ? ann.id : undefined}
            title={ann.comment || KINDS[ann.kind].label}
            className={markClass(ann, ann.kind === 'region' ? styles.annRegion : styles.annHighlight)}
            style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` }}
            onClick={ann.kind === 'region' ? selectAtPointer(ann) : undefined}
          />
        ))
      })}
      {draft && (
        <div
          className={styles.draftRect}
          style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%`, width: `${draft.w * 100}%`, height: `${draft.h * 100}%` }}
        />
      )}
    </div>
  )
}
