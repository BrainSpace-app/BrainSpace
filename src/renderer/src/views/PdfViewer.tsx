import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { GlobalWorkerOptions, TextLayer, getDocument, type PDFDocumentProxy, type PDFPageProxy, type RenderTask } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import {
  BookOpenTextIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  CopyIcon,
  CropIcon,
  FilePlus2Icon,
  HighlighterIcon,
  LayersIcon,
  Maximize2Icon,
  MessageSquareIcon,
  MessageSquarePlusIcon,
  MousePointer2Icon,
  PanelLeftIcon,
  PanelRightIcon,
  PresentationIcon,
  ScrollTextIcon,
  SearchIcon,
  StickyNoteIcon,
  Trash2Icon,
  XIcon,
  ZoomInIcon,
  ZoomOutIcon
} from 'lucide-react'
import { pdfFileUrl, type DeckInfo } from '../../../shared/api'
import {
  PDF_COLORS,
  pdfRefLabel,
  type PdfAnnotation,
  type PdfAnnotationColor,
  type PdfRect
} from '../../../shared/pdfs'
import { copyPdfSnippet } from '../pdfClipboard'
import { SendToDeckDialog, SendToNoteDialog, type PdfSnippetPayload } from '../components/PdfReferenceDialogs'
import { PdfSplitNote, type PdfSplitNoteHandle } from '../components/PdfSplitNote'
import { Button } from '../components/shadcn/button'
import { Spinner } from '../components/shadcn/spinner'
import { useRun } from '../hooks'
import { useSetting } from '../settings'
import { errorMessage, type Notify } from '../util'
import styles from '../css/PdfViewer.module.css'

GlobalWorkerOptions.workerSrc = workerUrl

type ViewMode = 'slides' | 'scroll'
type ToolMode = 'select' | 'region' | 'note'

interface PendingTextSelection {
  page: number
  quote: string
  rects: PdfRect[]
}

interface PdfStudyPref {
  page?: number
  notePath?: string | null
  deckId?: number | null
  tags?: string
}

const readStudyPrefs = (stored: unknown): Record<string, PdfStudyPref> =>
  stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, PdfStudyPref>) : {}

const COLOR_CLASS: Record<PdfAnnotationColor, string> = {
  yellow: styles.colorYellow,
  green: styles.colorGreen,
  blue: styles.colorBlue,
  pink: styles.colorPink,
  purple: styles.colorPurple
}

const PIN_CLASS: Record<PdfAnnotationColor, string> = {
  yellow: styles.pinYellow,
  green: styles.pinGreen,
  blue: styles.pinBlue,
  pink: styles.pinPink,
  purple: styles.pinPurple
}

const CARD_BORDER_CLASS: Record<PdfAnnotationColor, string> = {
  yellow: styles.cardBorderYellow,
  green: styles.cardBorderGreen,
  blue: styles.cardBorderBlue,
  pink: styles.cardBorderPink,
  purple: styles.cardBorderPurple
}

const SWATCH_CLASS: Record<PdfAnnotationColor, string> = {
  yellow: styles.swatchYellow,
  green: styles.swatchGreen,
  blue: styles.swatchBlue,
  pink: styles.swatchPink,
  purple: styles.swatchPurple
}

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n))

function unionRect(rects: PdfRect[]): PdfRect | null {
  if (rects.length === 0) return null
  let minX = 1
  let minY = 1
  let maxX = 0
  let maxY = 0
  for (const r of rects) {
    minX = Math.min(minX, r.x)
    minY = Math.min(minY, r.y)
    maxX = Math.max(maxX, r.x + r.w)
    maxY = Math.max(maxY, r.y + r.h)
  }
  const pad = 0.015
  const x = clamp01(minX - pad)
  const y = clamp01(minY - pad)
  const w = clamp01(maxX + pad) - x
  const h = clamp01(maxY + pad) - y
  return w > 0.01 && h > 0.01 ? { x, y, w, h } : null
}

async function captureCanvasCrop(
  source: HTMLCanvasElement,
  rect: PdfRect | null
): Promise<{ base64: string; bytes: Uint8Array; previewUrl: string } | null> {
  const sw = source.width
  const sh = source.height
  if (!sw || !sh) return null
  const sx = rect ? Math.floor(rect.x * sw) : 0
  const sy = rect ? Math.floor(rect.y * sh) : 0
  const cw = Math.max(1, rect ? Math.ceil(rect.w * sw) : sw)
  const ch = Math.max(1, rect ? Math.ceil(rect.h * sh) : sh)

  const out = document.createElement('canvas')
  out.width = cw
  out.height = ch
  const ctx = out.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(source, sx, sy, cw, ch, 0, 0, cw, ch)

  const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, 'image/png'))
  if (!blob) return null
  const buffer = await blob.arrayBuffer()
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return { base64: btoa(binary), bytes, previewUrl: URL.createObjectURL(blob) }
}

export function PdfViewer({
  path,
  initialPage,
  initialAnnotationId = null,
  decks,
  onOpenNote,
  onCardsChanged,
  notify
}: {
  path: string
  /** Set when opened via a specific page reference; omitted when opened normally so the last-read slide resumes. */
  initialPage?: number
  initialAnnotationId?: string | null
  decks: DeckInfo[]
  onOpenNote: (notePath: string) => void
  onCardsChanged: () => void
  notify: Notify
}) {
  const [studyPrefs, setStudyPrefs] = useSetting('pdfStudyPrefs', readStudyPrefs)
  const pref = studyPrefs[path] ?? {}
  const updatePref = useCallback(
    (patch: Partial<PdfStudyPref>) =>
      setStudyPrefs((prev) => ({
        ...prev,
        [path]: { ...(prev[path] ?? {}), ...patch }
      })),
    [path, setStudyPrefs]
  )

  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [numPages, setNumPages] = useState(0)
  const [baseSize, setBaseSize] = useState<{ width: number; height: number } | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [page, setPage] = useState(Math.max(1, initialPage ?? pref.page ?? 1))
  const [pageInput, setPageInput] = useState(String(Math.max(1, initialPage ?? pref.page ?? 1)))
  const [mode, setMode] = useState<ViewMode>('slides')
  const [tool, setTool] = useState<ToolMode>('select')
  const [color, setColor] = useState<PdfAnnotationColor>('yellow')
  const [zoom, setZoom] = useState(1)
  const [fitScale, setFitScale] = useState(1)
  const [showThumbs, setShowThumbs] = useState(true)
  const [showInspector, setShowInspector] = useState(false)
  const [showSplitNote, setShowSplitNote] = useState(false)
  const [inspectorScope, setInspectorScope] = useState<'page' | 'all'>('all')
  const [annotations, setAnnotations] = useState<PdfAnnotation[]>([])
  const [selectedAnnId, setSelectedAnnId] = useState<string | null>(initialAnnotationId)
  const [pulseAnnId, setPulseAnnId] = useState<string | null>(initialAnnotationId)
  const [pendingSelection, setPendingSelection] = useState<PendingTextSelection | null>(null)
  const [quickAnnId, setQuickAnnId] = useState<string | null>(null)
  const [noteDialog, setNoteDialog] = useState<PdfSnippetPayload | null>(null)
  const [deckDialog, setDeckDialog] = useState<PdfSnippetPayload | null>(null)

  // In-PDF search state
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchMatches, setSearchMatches] = useState<number[]>([])
  const [searchIndex, setSearchIndex] = useState(0)
  const pageTextCache = useRef<Map<number, string>>(new Map())
  const searchInputRef = useRef<HTMLInputElement>(null)

  const stageRef = useRef<HTMLDivElement>(null)
  const splitNoteRef = useRef<PdfSplitNoteHandle>(null)
  const canvasMap = useRef<Map<number, HTMLCanvasElement>>(new Map())
  const pageCardMap = useRef<Map<number, HTMLDivElement>>(new Map())
  const run = useRun(notify)

  // Clean up object URLs when dialogs close
  useEffect(() => {
    const url = noteDialog?.image?.previewUrl
    return () => {
      if (url) URL.revokeObjectURL(url)
    }
  }, [noteDialog])
  useEffect(() => {
    const url = deckDialog?.image?.previewUrl
    return () => {
      if (url) URL.revokeObjectURL(url)
    }
  }, [deckDialog])

  const computeFitScale = useCallback((vp: { width: number; height: number }, viewMode: ViewMode) => {
    const stage = stageRef.current
    if (!stage || !vp.width || !vp.height) return
    const availW = Math.max(280, stage.clientWidth - 44)
    const availH = Math.max(280, stage.clientHeight - 44)
    const s = viewMode === 'slides' ? Math.min(availW / vp.width, availH / vp.height) : availW / vp.width
    setFitScale(Math.max(0.35, Math.min(2.2, s)))
  }, [])

  // Auto-refit slide when panels (thumbnails, split note, annotations) open/close or window resizes
  useEffect(() => {
    const stage = stageRef.current
    if (!stage || !baseSize) return
    computeFitScale(baseSize, mode)
    const observer = new ResizeObserver(() => computeFitScale(baseSize, mode))
    observer.observe(stage)
    return () => observer.disconnect()
  }, [baseSize, mode, computeFitScale])

  // Load PDF document and annotations
  useEffect(() => {
    let active = true
    setLoading(true)
    setLoadError(null)
    setDoc(null)
    setPendingSelection(null)
    setQuickAnnId(null)
    pageTextCache.current.clear()

    const task = getDocument({ url: pdfFileUrl(path) })
    task.promise
      .then(async (pdf) => {
        if (!active) return
        setDoc(pdf)
        setNumPages(pdf.numPages)
        const start = initialPage ?? pref.page ?? 1
        const target = Math.min(Math.max(1, start), pdf.numPages)
        setPage(target)
        setPageInput(String(target))

        const first = await pdf.getPage(target)
        if (!active) return
        const vp = first.getViewport({ scale: 1 })
        const defaultMode: ViewMode = vp.width >= vp.height ? 'slides' : 'scroll'
        setMode(defaultMode)
        setBaseSize({ width: vp.width, height: vp.height })
        setLoading(false)
      })
      .catch((e: unknown) => {
        if (!active) return
        setLoadError(errorMessage(e))
        setLoading(false)
      })

    window.api.pdfAnnotations(path).then(
      (list) => active && setAnnotations(list),
      () => active && setAnnotations([])
    )

    return () => {
      active = false
      void task.destroy()
    }
  }, [path])

  // Jump to requested page/annotation when navigating to an already-open PDF via reference
  useEffect(() => {
    if (!numPages || !initialPage) return
    const target = Math.min(Math.max(1, initialPage), numPages)
    setPage(target)
    setPageInput(String(target))
    if (initialAnnotationId) {
      setSelectedAnnId(initialAnnotationId)
      setPulseAnnId(initialAnnotationId)
      setShowInspector(true)
      const timer = setTimeout(() => setPulseAnnId(null), 2800)
      return () => clearTimeout(timer)
    }
  }, [initialPage, initialAnnotationId, numPages])

  // Persist last read page per PDF
  useEffect(() => {
    if (!numPages || page < 1) return
    const timer = setTimeout(() => updatePref({ page }), 400)
    return () => clearTimeout(timer)
  }, [page, numPages, updatePref])

  const goToPage = useCallback(
    (next: number) => {
      if (!numPages) return
      const clamped = Math.min(Math.max(1, next), numPages)
      setPage(clamped)
      setPageInput(String(clamped))
      setPendingSelection(null)
      setQuickAnnId(null)
      if (mode === 'scroll') {
        pageCardMap.current.get(clamped)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }
    },
    [numPages, mode]
  )

  // Track visible page while scrolling in Scroll mode
  useEffect(() => {
    if (mode !== 'scroll' || !numPages) return
    const stage = stageRef.current
    if (!stage) return
    const observer = new IntersectionObserver(
      (entries) => {
        let bestPage: number | null = null
        let bestRatio = 0
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio > bestRatio) {
            const p = Number((entry.target as HTMLElement).dataset.page)
            if (Number.isFinite(p)) {
              bestRatio = entry.intersectionRatio
              bestPage = p
            }
          }
        }
        if (bestPage !== null) {
          setPage(bestPage)
          setPageInput(String(bestPage))
        }
      },
      { root: stage, threshold: [0.3, 0.6] }
    )
    for (const el of pageCardMap.current.values()) observer.observe(el)
    return () => observer.disconnect()
  }, [mode, numPages, loading])

  // In-PDF text search across all slides/pages
  useEffect(() => {
    if (!searchOpen || !doc) return
    const needle = searchQuery.trim().toLowerCase()
    if (!needle) {
      setSearchMatches([])
      setSearchIndex(0)
      return
    }
    let cancelled = false
    const timer = setTimeout(() => {
      void (async () => {
        const hits: number[] = []
        for (let i = 1; i <= doc.numPages; i++) {
          if (cancelled) return
          let text = pageTextCache.current.get(i)
          if (text === undefined) {
            const p = await doc.getPage(i)
            const content = await p.getTextContent()
            text = content.items.map((item) => ('str' in item ? item.str : '')).join(' ').toLowerCase()
            pageTextCache.current.set(i, text)
          }
          if (text.includes(needle)) hits.push(i)
        }
        if (cancelled) return
        setSearchMatches(hits)
        setSearchIndex(0)
        if (hits.length > 0) goToPage(hits[0])
      })()
    }, 180)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [searchQuery, searchOpen, doc, goToPage])

  const stepSearch = (delta: 1 | -1): void => {
    if (searchMatches.length === 0) return
    const nextIdx = (searchIndex + delta + searchMatches.length) % searchMatches.length
    setSearchIndex(nextIdx)
    goToPage(searchMatches[nextIdx])
  }

  const effectiveScale = Math.max(0.35, Math.min(3.5, fitScale * zoom))

  const buildPayload = useCallback(
    async (pageNum: number, annotationId: string | null, quote: string, comment: string, rects: PdfRect[]): Promise<PdfSnippetPayload> => {
      const canvas = canvasMap.current.get(pageNum)
      const cropRect = rects.length > 0 ? unionRect(rects) : null
      const image = canvas ? await captureCanvasCrop(canvas, cropRect) : null
      return { pdfPath: path, page: pageNum, annotationId, quote, comment, image }
    },
    [path]
  )

  const deliverToNote = useCallback(
    async (payload: PdfSnippetPayload): Promise<void> => {
      if (showSplitNote && splitNoteRef.current) {
        try {
          const inserted = await splitNoteRef.current.insertSnippet(payload)
          if (payload.image?.previewUrl) URL.revokeObjectURL(payload.image.previewUrl)
          if (inserted) return
        } catch (e) {
          notify(errorMessage(e), 'error')
        }
      }
      setNoteDialog(payload)
    },
    [showSplitNote, notify]
  )

  const createAnnotation = async (
    pageNum: number,
    kind: PdfAnnotation['kind'],
    rects: PdfRect[],
    quote: string,
    comment = '',
    chosenColor: PdfAnnotationColor = color
  ): Promise<PdfAnnotation | null> => {
    try {
      const created = await window.api.addPdfAnnotation(path, {
        page: pageNum,
        kind,
        color: chosenColor,
        rects,
        quote,
        comment
      })
      setAnnotations((prev) => [...prev, created])
      setSelectedAnnId(created.id)
      if (kind === 'region' || kind === 'note') setQuickAnnId(created.id)
      return created
    } catch (e) {
      notify(errorMessage(e), 'error')
      return null
    }
  }

  const updateAnnotation = (id: string, patch: { comment?: string; color?: PdfAnnotationColor }): void => {
    setAnnotations((prev) => prev.map((a) => (a.id === id ? { ...a, ...patch } : a)))
    void window.api.updatePdfAnnotation(path, id, patch).catch((e) => notify(errorMessage(e), 'error'))
  }

  const deleteAnnotation = (id: string): void => {
    void run(async () => {
      await window.api.deletePdfAnnotation(path, id)
      setAnnotations((prev) => prev.filter((a) => a.id !== id))
      if (selectedAnnId === id) setSelectedAnnId(null)
      if (quickAnnId === id) setQuickAnnId(null)
    })
  }

  const sendAnnotationToNote = async (ann: PdfAnnotation): Promise<void> => {
    const payload = await buildPayload(ann.page, ann.id, ann.quote, ann.comment, ann.rects)
    await deliverToNote(payload)
  }

  const sendAnnotationToDeck = async (ann: PdfAnnotation): Promise<void> => {
    const payload = await buildPayload(ann.page, ann.id, ann.quote, ann.comment, ann.rects)
    setDeckDialog(payload)
  }

  const copySnippet = useCallback(
    async (pageNum: number, annotationId: string | null, quote: string, comment: string, rects: PdfRect[]): Promise<void> => {
      try {
        const payload = await buildPayload(pageNum, annotationId, quote, comment, rects)
        await copyPdfSnippet({
          pdfPath: path,
          page: pageNum,
          annotationId,
          quote,
          comment,
          image: payload.image ? { bytes: payload.image.bytes, base64: payload.image.base64 } : null
        })
        if (payload.image?.previewUrl) URL.revokeObjectURL(payload.image.previewUrl)
        notify(
          payload.image
            ? `Copied crop & reference for ${pdfRefLabel(path, pageNum)} — paste in any note or card`
            : `Copied reference for ${pdfRefLabel(path, pageNum)}`
        )
      } catch (e) {
        notify(errorMessage(e), 'error')
      }
    },
    [path, buildPayload, notify]
  )

  const sendCurrentPage = useCallback(
    async (target: 'note' | 'deck'): Promise<void> => {
      const payload = await buildPayload(page, null, '', '', [])
      if (target === 'note') await deliverToNote(payload)
      else setDeckDialog(payload)
    },
    [page, buildPayload, deliverToNote]
  )

  // Study workflow keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        if (document.querySelector('.modal')) return
        e.preventDefault()
        setSearchOpen(true)
        setTimeout(() => {
          searchInputRef.current?.focus()
          searchInputRef.current?.select()
        })
        return
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c') {
        if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable="true"], .modal')) return
        if (document.querySelector('.modal')) return
        if (pendingSelection) {
          e.preventDefault()
          const sel = pendingSelection
          setPendingSelection(null)
          window.getSelection()?.removeAllRanges()
          void copySnippet(sel.page, null, sel.quote, '', sel.rects)
          return
        }
        const selectedAnn = annotations.find((a) => a.id === (quickAnnId ?? selectedAnnId))
        if (selectedAnn) {
          e.preventDefault()
          void copySnippet(selectedAnn.page, selectedAnn.id, selectedAnn.quote, selectedAnn.comment, selectedAnn.rects)
          return
        }
        if (!window.getSelection()?.toString()) {
          e.preventDefault()
          void copySnippet(page, null, '', '', [])
          return
        }
      }
      if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable="true"], .modal')) return
      if (document.querySelector('.modal')) return

      if (e.key === 'Escape') {
        setSearchOpen(false)
        setPendingSelection(null)
        setQuickAnnId(null)
        setTool('select')
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return

      const k = e.key.toLowerCase()
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || k === 'j') {
        e.preventDefault()
        goToPage(page + 1)
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp' || k === 'k') {
        e.preventDefault()
        goToPage(page - 1)
      } else if (k === '1' || k === 't') {
        setTool('select')
      } else if (k === '2' || k === 'r') {
        setTool('region')
      } else if (k === '3' || k === 'p') {
        setTool('note')
      } else if (k === 'n') {
        setShowSplitNote((v) => !v)
      } else if (k === 'c') {
        const selectedAnn = annotations.find((a) => a.id === (quickAnnId ?? selectedAnnId))
        if (selectedAnn) void sendAnnotationToDeck(selectedAnn)
        else void sendCurrentPage('deck')
      } else if (e.key === '+' || e.key === '=') {
        setZoom((z) => Math.min(3, +(z + 0.15).toFixed(2)))
      } else if (e.key === '-') {
        setZoom((z) => Math.max(0.4, +(z - 0.15).toFixed(2)))
      } else if (e.key === '0') {
        setZoom(1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [page, goToPage, annotations, quickAnnId, selectedAnnId, sendCurrentPage])

  const visibleAnnotations = useMemo(() => {
    const list = inspectorScope === 'page' ? annotations.filter((a) => a.page === page) : annotations
    return [...list].sort((a, b) => a.page - b.page || a.createdAt - b.createdAt)
  }, [annotations, inspectorScope, page])

  const pagesToRender = useMemo(() => {
    if (!numPages) return []
    return mode === 'slides' ? [page] : Array.from({ length: numPages }, (_, i) => i + 1)
  }, [numPages, mode, page])

  const annotatedPages = useMemo(() => new Set(annotations.map((a) => a.page)), [annotations])
  const quickAnn = useMemo(() => (quickAnnId ? annotations.find((a) => a.id === quickAnnId) ?? null : null), [annotations, quickAnnId])

  return (
    <div className={styles.viewer}>
      <div className={styles.toolbar}>
        <div className={styles.group}>
          <Button
            size="icon-sm"
            variant={showThumbs ? 'outline' : 'ghost'}
            title="Toggle slide thumbnails"
            onClick={() => setShowThumbs((v) => !v)}
          >
            <PanelLeftIcon size={15} />
          </Button>
          <Button
            size="sm"
            variant={mode === 'slides' ? 'outline' : 'ghost'}
            title="Slide view (one slide at a time)"
            onClick={() => setMode('slides')}
          >
            <PresentationIcon size={14} /> Slides
          </Button>
          <Button
            size="sm"
            variant={mode === 'scroll' ? 'outline' : 'ghost'}
            title="Continuous scroll view"
            onClick={() => setMode('scroll')}
          >
            <ScrollTextIcon size={14} /> Scroll
          </Button>
        </div>

        <span className={styles.divider} />

        <div className={styles.group}>
          <Button size="icon-sm" variant="ghost" title="Previous slide (← / K)" disabled={page <= 1} onClick={() => goToPage(page - 1)}>
            <ChevronLeftIcon size={15} />
          </Button>
          <input
            className={styles.pageInput}
            aria-label="Current page"
            value={pageInput}
            onChange={(e) => setPageInput(e.target.value)}
            onBlur={() => {
              const parsed = Number.parseInt(pageInput, 10)
              if (Number.isFinite(parsed)) goToPage(parsed)
              else setPageInput(String(page))
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                const parsed = Number.parseInt(pageInput, 10)
                if (Number.isFinite(parsed)) goToPage(parsed)
                e.currentTarget.blur()
              }
            }}
          />
          <span className={styles.pageTotal}>/ {numPages || '–'}</span>
          <Button size="icon-sm" variant="ghost" title="Next slide (→ / J)" disabled={page >= numPages} onClick={() => goToPage(page + 1)}>
            <ChevronRightIcon size={15} />
          </Button>
        </div>

        <span className={styles.divider} />

        <div className={styles.group}>
          <Button size="icon-sm" variant="ghost" title="Zoom out (-)" onClick={() => setZoom((z) => Math.max(0.4, +(z - 0.15).toFixed(2)))}>
            <ZoomOutIcon size={15} />
          </Button>
          <span className={styles.zoomLabel}>{Math.round(zoom * 100)}%</span>
          <Button size="icon-sm" variant="ghost" title="Zoom in (+)" onClick={() => setZoom((z) => Math.min(3, +(z + 0.15).toFixed(2)))}>
            <ZoomInIcon size={15} />
          </Button>
          <Button size="icon-sm" variant="ghost" title="Fit slide (0)" onClick={() => setZoom(1)}>
            <Maximize2Icon size={14} />
          </Button>
          <Button
            size="icon-sm"
            variant={searchOpen ? 'outline' : 'ghost'}
            title="Find in PDF (⌘F)"
            onClick={() => {
              setSearchOpen((v) => !v)
              setTimeout(() => searchInputRef.current?.focus())
            }}
          >
            <SearchIcon size={14} />
          </Button>
        </div>

        <span className={styles.divider} />

        <div className={styles.group}>
          <Button
            size="sm"
            variant={tool === 'select' ? 'outline' : 'ghost'}
            title="Select text to highlight or reference (T)"
            onClick={() => setTool('select')}
          >
            <MousePointer2Icon size={14} /> Text
          </Button>
          <Button
            size="sm"
            variant={tool === 'region' ? 'outline' : 'ghost'}
            title="Drag a box over any part of a slide to crop or annotate (R)"
            onClick={() => setTool('region')}
          >
            <CropIcon size={14} /> Region
          </Button>
          <Button
            size="sm"
            variant={tool === 'note' ? 'outline' : 'ghost'}
            title="Click on a slide to place a comment pin (P)"
            onClick={() => setTool('note')}
          >
            <MessageSquarePlusIcon size={14} /> Pin
          </Button>
        </div>

        <div className={styles.colorSwatches} role="radiogroup" aria-label="Annotation color">
          {PDF_COLORS.map((c) => (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={color === c.id}
              title={c.label}
              className={`${styles.swatch} ${SWATCH_CLASS[c.id]} ${color === c.id ? styles.swatchActive : ''}`}
              onClick={() => setColor(c.id)}
            />
          ))}
        </div>

        <span className={styles.spacer} />

        <div className={styles.group}>
          <Button
            size="sm"
            variant={showSplitNote ? 'default' : 'outline'}
            title="Study with a live note side-by-side (N)"
            onClick={() => setShowSplitNote((v) => !v)}
          >
            <BookOpenTextIcon size={14} /> Split note
          </Button>
          <Button
            size="sm"
            variant="outline"
            title="Copy slide image & reference to clipboard (⌘C)"
            onClick={() => void copySnippet(page, null, '', '', [])}
          >
            <CopyIcon size={14} /> Copy
          </Button>
          <Button size="sm" variant="outline" title="Reference this slide in a note" onClick={() => void sendCurrentPage('note')}>
            <FilePlus2Icon size={14} /> To note
          </Button>
          <Button size="sm" variant="outline" title="Create a flashcard from this slide (C)" onClick={() => void sendCurrentPage('deck')}>
            <LayersIcon size={14} /> To deck
          </Button>
          <Button
            size="sm"
            variant={showInspector ? 'outline' : 'ghost'}
            title="Toggle annotations panel"
            onClick={() => setShowInspector((v) => !v)}
          >
            <PanelRightIcon size={15} /> {annotations.length > 0 ? annotations.length : ''}
          </Button>
        </div>
      </div>

      {searchOpen && (
        <div className={styles.searchBar}>
          <SearchIcon size={14} />
          <input
            ref={searchInputRef}
            className={styles.searchInput}
            type="search"
            placeholder="Find text in slides…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') stepSearch(e.shiftKey ? -1 : 1)
              if (e.key === 'Escape') setSearchOpen(false)
            }}
          />
          <span className={styles.searchMeta}>
            {searchQuery.trim()
              ? searchMatches.length > 0
                ? `${searchIndex + 1} / ${searchMatches.length} slides`
                : 'No matches'
              : ''}
          </span>
          <Button size="icon-xs" variant="ghost" disabled={searchMatches.length === 0} onClick={() => stepSearch(-1)} title="Previous match">
            <ChevronUpIcon size={14} />
          </Button>
          <Button size="icon-xs" variant="ghost" disabled={searchMatches.length === 0} onClick={() => stepSearch(1)} title="Next match">
            <ChevronDownIcon size={14} />
          </Button>
          <Button size="icon-xs" variant="ghost" onClick={() => setSearchOpen(false)} title="Close search">
            <XIcon size={14} />
          </Button>
        </div>
      )}

      <div className={styles.body}>
        {showThumbs && doc && (
          <aside className={styles.thumbs} aria-label="Slides">
            {Array.from({ length: numPages }, (_, i) => i + 1).map((n) => (
              <SlideThumb
                key={n}
                doc={doc}
                pageNumber={n}
                active={n === page}
                hasAnnotations={annotatedPages.has(n)}
                onClick={() => goToPage(n)}
              />
            ))}
          </aside>
        )}

        <div ref={stageRef} className={`${styles.stage} ${mode === 'slides' ? styles.stageSlide : ''}`}>
          {loading && (
            <div className={styles.centerState}>
              <Spinner />
              <span>Loading PDF…</span>
            </div>
          )}
          {loadError && (
            <div className={styles.centerState}>
              <p>Could not open this PDF.</p>
              <p className="small">{loadError}</p>
            </div>
          )}
          {!loading &&
            !loadError &&
            doc &&
            pagesToRender.map((pageNum) => (
              <PdfPageCanvas
                key={`${path}:${pageNum}`}
                doc={doc}
                pageNumber={pageNum}
                scale={effectiveScale}
                tool={tool}
                annotations={annotations.filter((a) => a.page === pageNum)}
                selectedAnnId={selectedAnnId}
                pulseAnnId={pulseAnnId}
                registerCanvas={(el) => {
                  if (el) canvasMap.current.set(pageNum, el)
                  else canvasMap.current.delete(pageNum)
                }}
                registerCard={(el) => {
                  if (el) pageCardMap.current.set(pageNum, el)
                  else pageCardMap.current.delete(pageNum)
                }}
                onSelectAnnotation={(id) => {
                  setSelectedAnnId(id)
                  setQuickAnnId(id)
                }}
                onTextSelected={(sel) => {
                  setPendingSelection(sel)
                  if (sel) setQuickAnnId(null)
                }}
                onRegionCreated={(rect) => {
                  void createAnnotation(pageNum, 'region', [rect], '')
                  setTool('select')
                }}
                onNotePinCreated={(rect) => {
                  void createAnnotation(pageNum, 'note', [rect], '')
                  setTool('select')
                }}
              />
            ))}

          {pendingSelection && (
            <div className={styles.selectionBar} role="toolbar" aria-label="Selection actions">
              <Button
                size="sm"
                variant="default"
                onClick={() => {
                  const sel = pendingSelection
                  setPendingSelection(null)
                  window.getSelection()?.removeAllRanges()
                  void createAnnotation(sel.page, 'highlight', sel.rects, sel.quote)
                }}
              >
                <HighlighterIcon size={14} /> Highlight
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const sel = pendingSelection
                  setPendingSelection(null)
                  window.getSelection()?.removeAllRanges()
                  void (async () => {
                    const ann = await createAnnotation(sel.page, 'highlight', sel.rects, sel.quote)
                    const payload = await buildPayload(sel.page, ann?.id ?? null, sel.quote, '', sel.rects)
                    await deliverToNote(payload)
                  })()
                }}
              >
                <FilePlus2Icon size={14} /> {showSplitNote ? 'Insert in note' : 'Put in note'}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const sel = pendingSelection
                  setPendingSelection(null)
                  window.getSelection()?.removeAllRanges()
                  void (async () => {
                    const ann = await createAnnotation(sel.page, 'highlight', sel.rects, sel.quote)
                    const payload = await buildPayload(sel.page, ann?.id ?? null, sel.quote, '', sel.rects)
                    setDeckDialog(payload)
                  })()
                }}
              >
                <LayersIcon size={14} /> Make card
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  const sel = pendingSelection
                  setPendingSelection(null)
                  window.getSelection()?.removeAllRanges()
                  void copySnippet(sel.page, null, sel.quote, '', sel.rects)
                }}
              >
                <CopyIcon size={14} /> Copy
              </Button>
            </div>
          )}

          {!pendingSelection && quickAnn && (
            <div className={styles.selectionBar} role="toolbar" aria-label="Annotation quick actions">
              <input
                className={styles.quickNoteInput}
                placeholder="Add a quick note (Enter to finish)…"
                value={quickAnn.comment}
                autoFocus
                onChange={(e) => updateAnnotation(quickAnn.id, { comment: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === 'Escape') {
                    e.currentTarget.blur()
                    setQuickAnnId(null)
                  }
                }}
              />
              <Button size="sm" variant="outline" onClick={() => void sendAnnotationToNote(quickAnn)}>
                <FilePlus2Icon size={14} /> {showSplitNote ? 'Insert in note' : 'To note'}
              </Button>
              <Button size="sm" variant="default" onClick={() => void sendAnnotationToDeck(quickAnn)}>
                <LayersIcon size={14} /> Make card
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                title="Copy crop & reference (⌘C)"
                onClick={() => void copySnippet(quickAnn.page, quickAnn.id, quickAnn.quote, quickAnn.comment, quickAnn.rects)}
              >
                <CopyIcon size={14} />
              </Button>
              <Button size="icon-sm" variant="ghost" title="Delete annotation" onClick={() => deleteAnnotation(quickAnn.id)}>
                <Trash2Icon size={14} />
              </Button>
              <Button size="icon-sm" variant="ghost" title="Dismiss" onClick={() => setQuickAnnId(null)}>
                <XIcon size={14} />
              </Button>
            </div>
          )}
        </div>

        {showSplitNote && (
          <PdfSplitNote
            ref={splitNoteRef}
            pdfPath={path}
            notePath={pref.notePath ?? null}
            onSelectNote={(notePath) => updatePref({ notePath })}
            onOpenFullNote={onOpenNote}
            onClose={() => setShowSplitNote(false)}
            notify={notify}
          />
        )}

        {showInspector && (
          <aside className={styles.inspector} aria-label="Annotations">
            <div className={styles.inspectorHead}>
              <h2 className={styles.inspectorTitle}>Annotations ({annotations.length})</h2>
              <div className={styles.filterTabs}>
                <Button
                  size="sm"
                  variant={inspectorScope === 'page' ? 'outline' : 'ghost'}
                  onClick={() => setInspectorScope('page')}
                >
                  Slide {page}
                </Button>
                <Button
                  size="sm"
                  variant={inspectorScope === 'all' ? 'outline' : 'ghost'}
                  onClick={() => setInspectorScope('all')}
                >
                  All
                </Button>
              </div>
            </div>
            <div className={styles.annList}>
              {visibleAnnotations.length === 0 && (
                <p className="muted small">
                  Select text on a slide (T), drag a Region box (R), or drop a Pin (P) to annotate and reference parts in your notes or decks.
                </p>
              )}
              {visibleAnnotations.map((ann) => {
                const selected = ann.id === selectedAnnId
                return (
                  <div
                    key={ann.id}
                    className={`${styles.annCard} ${CARD_BORDER_CLASS[ann.color]} ${selected ? styles.annCardSelected : ''}`}
                    onClick={() => {
                      setSelectedAnnId(ann.id)
                      if (ann.page !== page) goToPage(ann.page)
                      setPulseAnnId(ann.id)
                      setTimeout(() => setPulseAnnId((cur) => (cur === ann.id ? null : cur)), 1600)
                    }}
                  >
                    <div className={styles.annCardHead}>
                      <span>
                        Slide {ann.page} · {ann.kind === 'region' ? 'Region' : ann.kind === 'note' ? 'Pin' : 'Highlight'}
                      </span>
                      <div className={styles.colorSwatches} onClick={(e) => e.stopPropagation()}>
                        {PDF_COLORS.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            title={c.label}
                            className={`${styles.swatch} ${SWATCH_CLASS[c.id]} ${ann.color === c.id ? styles.swatchActive : ''}`}
                            onClick={() => updateAnnotation(ann.id, { color: c.id })}
                          />
                        ))}
                      </div>
                    </div>
                    {ann.quote && <p className={styles.annQuote}>“{ann.quote}”</p>}
                    <textarea
                      className={styles.annCommentInput}
                      placeholder="Add a note or explanation…"
                      value={ann.comment}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => updateAnnotation(ann.id, { comment: e.target.value })}
                    />
                    <div className={styles.annActions} onClick={(e) => e.stopPropagation()}>
                      <Button size="sm" variant="outline" title="Insert into note" onClick={() => void sendAnnotationToNote(ann)}>
                        <FilePlus2Icon size={13} /> Note
                      </Button>
                      <Button size="sm" variant="outline" title="Create flashcard in a deck" onClick={() => void sendAnnotationToDeck(ann)}>
                        <LayersIcon size={13} /> Deck
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        title="Copy crop & reference (⌘C)"
                        onClick={() => void copySnippet(ann.page, ann.id, ann.quote, ann.comment, ann.rects)}
                      >
                        <CopyIcon size={13} />
                      </Button>
                      <Button size="icon-sm" variant="ghost" title="Delete annotation" onClick={() => deleteAnnotation(ann.id)}>
                        <Trash2Icon size={13} />
                      </Button>
                    </div>
                  </div>
                )
              })}
            </div>
          </aside>
        )}
      </div>

      <div className={styles.shortcutsBar}>
        <span className={styles.shortcutItem}>
          <kbd>←</kbd> <kbd>→</kbd> Slides
        </span>
        <span className={styles.shortcutItem}>
          <kbd>T</kbd> Text
        </span>
        <span className={styles.shortcutItem}>
          <kbd>R</kbd> Region crop
        </span>
        <span className={styles.shortcutItem}>
          <kbd>P</kbd> Pin
        </span>
        <span className={styles.shortcutItem}>
          <kbd>N</kbd> Split note
        </span>
        <span className={styles.shortcutItem}>
          <kbd>C</kbd> Make card
        </span>
        <span className={styles.shortcutItem}>
          <kbd>⌘C</kbd> Copy crop + ref
        </span>
        <span className={styles.shortcutItem}>
          <kbd>⌘F</kbd> Find
        </span>
      </div>

      {noteDialog && (
        <SendToNoteDialog
          payload={noteDialog}
          defaultNotePath={pref.notePath ?? null}
          onSelectedNote={(notePath) => updatePref({ notePath })}
          onClose={() => setNoteDialog(null)}
          onOpenNote={onOpenNote}
          notify={notify}
        />
      )}
      {deckDialog && (
        <SendToDeckDialog
          payload={deckDialog}
          decks={decks}
          defaultDeckId={pref.deckId ?? null}
          defaultTags={pref.tags ?? ''}
          onRemember={(deckId, tags) => updatePref({ deckId, tags })}
          onClose={() => setDeckDialog(null)}
          onAdded={onCardsChanged}
          notify={notify}
        />
      )}
    </div>
  )
}

function SlideThumb({
  doc,
  pageNumber,
  active,
  hasAnnotations,
  onClick
}: {
  doc: PDFDocumentProxy
  pageNumber: number
  active: boolean
  hasAnnotations: boolean
  onClick: () => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    let cancelled = false
    let renderTask: RenderTask | null = null
    doc
      .getPage(pageNumber)
      .then((pdfPage) => {
        if (cancelled || !canvasRef.current) return
        const base = pdfPage.getViewport({ scale: 1 })
        const scale = 128 / base.width
        const viewport = pdfPage.getViewport({ scale })
        const canvas = canvasRef.current
        canvas.width = Math.floor(viewport.width)
        canvas.height = Math.floor(viewport.height)
        renderTask = pdfPage.render({ canvas, viewport })
        return renderTask.promise
      })
      .catch(() => {})
    return () => {
      cancelled = true
      renderTask?.cancel()
    }
  }, [doc, pageNumber])

  return (
    <button type="button" className={`${styles.thumb} ${active ? styles.thumbActive : ''}`} onClick={onClick}>
      <canvas ref={canvasRef} className={styles.thumbCanvas} />
      <span className={styles.thumbMeta}>
        <span>{pageNumber}</span>
        {hasAnnotations && <span className={styles.thumbDot} title="Has annotations" />}
      </span>
    </button>
  )
}

function PdfPageCanvas({
  doc,
  pageNumber,
  scale,
  tool,
  annotations,
  selectedAnnId,
  pulseAnnId,
  registerCanvas,
  registerCard,
  onSelectAnnotation,
  onTextSelected,
  onRegionCreated,
  onNotePinCreated
}: {
  doc: PDFDocumentProxy
  pageNumber: number
  scale: number
  tool: ToolMode
  annotations: PdfAnnotation[]
  selectedAnnId: string | null
  pulseAnnId: string | null
  registerCanvas: (canvas: HTMLCanvasElement | null) => void
  registerCard: (card: HTMLDivElement | null) => void
  onSelectAnnotation: (id: string) => void
  onTextSelected: (selection: PendingTextSelection | null) => void
  onRegionCreated: (rect: PdfRect) => void
  onNotePinCreated: (rect: PdfRect) => void
}) {
  const cardRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const textLayerRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 })
  const [draft, setDraft] = useState<PdfRect | null>(null)
  const dragStart = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    registerCanvas(canvasRef.current)
    registerCard(cardRef.current)
    return () => {
      registerCanvas(null)
      registerCard(null)
    }
  }, [registerCanvas, registerCard])

  useEffect(() => {
    let cancelled = false
    let renderTask: RenderTask | null = null
    let textLayer: TextLayer | null = null

    doc
      .getPage(pageNumber)
      .then(async (pdfPage: PDFPageProxy) => {
        if (cancelled) return
        const viewport = pdfPage.getViewport({ scale })
        const dpr = Math.min(window.devicePixelRatio || 1, 2)
        const canvas = canvasRef.current
        const textDiv = textLayerRef.current
        if (!canvas || !textDiv) return

        setSize({ width: viewport.width, height: viewport.height })
        canvas.width = Math.floor(viewport.width * dpr)
        canvas.height = Math.floor(viewport.height * dpr)
        canvas.style.width = `${viewport.width}px`
        canvas.style.height = `${viewport.height}px`

        renderTask = pdfPage.render({
          canvas,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined
        })
        await renderTask.promise
        if (cancelled) return

        textDiv.replaceChildren()
        textDiv.style.setProperty('--scale-factor', String(scale))
        const textContent = await pdfPage.getTextContent()
        if (cancelled) return
        textLayer = new TextLayer({ textContentSource: textContent, container: textDiv, viewport })
        await textLayer.render()
      })
      .catch(() => {})

    return () => {
      cancelled = true
      renderTask?.cancel()
      textLayer?.cancel()
    }
  }, [doc, pageNumber, scale])

  const relativePoint = (e: ReactMouseEvent<HTMLDivElement>): { x: number; y: number } | null => {
    const box = cardRef.current?.getBoundingClientRect()
    if (!box || !box.width || !box.height) return null
    return {
      x: clamp01((e.clientX - box.left) / box.width),
      y: clamp01((e.clientY - box.top) / box.height)
    }
  }

  const handleTextMouseUp = (): void => {
    if (tool !== 'select') return
    const sel = window.getSelection()
    const card = cardRef.current
    if (!sel || sel.isCollapsed || !card) {
      onTextSelected(null)
      return
    }
    const quote = sel.toString().trim()
    if (!quote) {
      onTextSelected(null)
      return
    }
    const box = card.getBoundingClientRect()
    if (!box.width || !box.height) return
    const rects: PdfRect[] = []
    for (let i = 0; i < sel.rangeCount; i++) {
      const range = sel.getRangeAt(i)
      if (!card.contains(range.commonAncestorContainer)) continue
      for (const clientRect of range.getClientRects()) {
        if (clientRect.width < 2 || clientRect.height < 2) continue
        rects.push({
          x: clamp01((clientRect.left - box.left) / box.width),
          y: clamp01((clientRect.top - box.top) / box.height),
          w: clamp01(clientRect.width / box.width),
          h: clamp01(clientRect.height / box.height)
        })
      }
    }
    if (rects.length > 0) onTextSelected({ page: pageNumber, quote, rects })
  }

  const handleOverlayMouseDown = (e: ReactMouseEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    const pt = relativePoint(e)
    if (!pt) return
    if (tool === 'note') {
      e.preventDefault()
      onNotePinCreated({ x: pt.x, y: pt.y, w: 0.04, h: 0.04 })
      return
    }
    if (tool === 'region') {
      e.preventDefault()
      dragStart.current = pt
      setDraft({ x: pt.x, y: pt.y, w: 0, h: 0 })
    }
  }

  const handleOverlayMouseMove = (e: ReactMouseEvent<HTMLDivElement>): void => {
    if (!dragStart.current) return
    const pt = relativePoint(e)
    if (!pt) return
    const x = Math.min(dragStart.current.x, pt.x)
    const y = Math.min(dragStart.current.y, pt.y)
    setDraft({ x, y, w: Math.abs(pt.x - dragStart.current.x), h: Math.abs(pt.y - dragStart.current.y) })
  }

  const handleOverlayMouseUp = (): void => {
    if (!dragStart.current) return
    dragStart.current = null
    if (draft && draft.w > 0.015 && draft.h > 0.015) onRegionCreated(draft)
    setDraft(null)
  }

  return (
    <div
      ref={cardRef}
      data-page={pageNumber}
      className={styles.pageCard}
      style={size.width ? { width: size.width, height: size.height } : undefined}
      onMouseUp={handleTextMouseUp}
    >
      <canvas ref={canvasRef} className={styles.pageCanvas} />
      <div ref={textLayerRef} className={`${styles.textLayer} ${tool !== 'select' ? styles.textLayerDisabled : ''}`} />
      <div
        className={`${styles.overlayLayer} ${tool === 'region' ? styles.overlayInteractive : tool === 'note' ? styles.overlayNote : ''}`}
        onMouseDown={handleOverlayMouseDown}
        onMouseMove={handleOverlayMouseMove}
        onMouseUp={handleOverlayMouseUp}
      >
        {annotations.map((ann) => {
          const selected = ann.id === selectedAnnId
          const pulsing = ann.id === pulseAnnId
          if (ann.kind === 'note' && ann.rects[0]) {
            const r = ann.rects[0]
            return (
              <button
                key={ann.id}
                type="button"
                title={ann.comment || 'Pinned note'}
                className={`${styles.annRect} ${styles.annNotePin} ${PIN_CLASS[ann.color]} ${selected ? styles.annSelected : ''} ${pulsing ? styles.annPulse : ''}`}
                style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%` }}
                onClick={(e) => {
                  e.stopPropagation()
                  onSelectAnnotation(ann.id)
                }}
              >
                {ann.comment ? <MessageSquareIcon size={12} /> : <StickyNoteIcon size={12} />}
              </button>
            )
          }
          return ann.rects.map((r, index) => (
            <div
              key={`${ann.id}-${index}`}
              title={ann.comment || ann.quote || `Slide ${ann.page}`}
              className={`${styles.annRect} ${ann.kind === 'region' ? styles.annRegion : styles.annHighlight} ${COLOR_CLASS[ann.color]} ${selected ? styles.annSelected : ''} ${pulsing ? styles.annPulse : ''}`}
              style={{
                left: `${r.x * 100}%`,
                top: `${r.y * 100}%`,
                width: `${r.w * 100}%`,
                height: `${r.h * 100}%`
              }}
              onClick={(e) => {
                e.stopPropagation()
                onSelectAnnotation(ann.id)
              }}
            />
          ))
        })}
        {draft && (
          <div
            className={styles.draftRect}
            style={{
              left: `${draft.x * 100}%`,
              top: `${draft.y * 100}%`,
              width: `${draft.w * 100}%`,
              height: `${draft.h * 100}%`
            }}
          />
        )}
      </div>
    </div>
  )
}
