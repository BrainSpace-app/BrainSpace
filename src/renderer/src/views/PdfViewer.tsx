import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactElement
} from 'react'
import { createPortal } from 'react-dom'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import {
  BookOpenTextIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  CopyIcon,
  CropIcon,
  EllipsisIcon,
  FileIcon,
  FilePlus2Icon,
  HighlighterIcon,
  KeyboardIcon,
  LayersIcon,
  MessageSquareIcon,
  MessageSquarePlusIcon,
  PanelLeftIcon,
  PanelRightIcon,
  ScrollTextIcon,
  SearchIcon,
  SendIcon,
  StickyNoteIcon,
  TextCursorIcon,
  Trash2Icon,
  XIcon,
  ZoomInIcon,
  ZoomOutIcon,
  type LucideIcon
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
import { usePdfDocumentViewer, type PdfZoom } from '../pdfDocumentViewer'
import { SendToDeckDialog, SendToNoteDialog, type PdfSnippetPayload } from '../components/PdfReferenceDialogs'
import { PdfSplitNote, type PdfSplitNoteHandle } from '../components/PdfSplitNote'
import { Button } from '../components/shadcn/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '../components/shadcn/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '../components/shadcn/popover'
import { Spinner } from '../components/shadcn/spinner'
import { ToggleGroup, ToggleGroupItem } from '../components/shadcn/toggle-group'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../components/shadcn/tooltip'
import { useRun } from '../hooks'
import { useSetting } from '../settings'
import { PDF_STUDY_PREFS, patchStudyPref, readStudyPrefs, type PdfStudyPref } from '../pdfStudyPrefs'
import { errorMessage, type Notify } from '../util'
import { inActivePane } from '../splitView'
import { scrollBehavior } from '../motion'
import styles from '../css/PdfViewer.module.css'

type ToolMode = 'select' | 'region' | 'note'

const TOOLS: { id: ToolMode; label: string; hint: string; Icon: LucideIcon }[] = [
  { id: 'select', label: 'Text', hint: 'Select text to highlight or reference', Icon: TextCursorIcon },
  { id: 'region', label: 'Region', hint: 'Drag a box over any part of the page', Icon: CropIcon },
  { id: 'note', label: 'Pin', hint: 'Click the page to pin a comment', Icon: MessageSquarePlusIcon }
]

const KINDS: Record<PdfAnnotation['kind'], { label: string; Icon: LucideIcon }> = {
  highlight: { label: 'Highlight', Icon: HighlighterIcon },
  region: { label: 'Region', Icon: CropIcon },
  note: { label: 'Pin', Icon: MessageSquareIcon }
}

const ZOOM_CHOICES: { value: PdfZoom; label: string }[] = [
  { value: 'auto', label: 'Automatic' },
  { value: 'page-fit', label: 'Fit page' },
  { value: 'page-width', label: 'Fit width' },
  { value: 'page-actual', label: 'Actual size' }
]
const ZOOM_PERCENTS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]

const SHORTCUTS: [keys: string, action: string][] = [
  ['← →', 'Previous / next page'],
  ['⌘F', 'Find in PDF'],
  ['⌘ + scroll', 'Zoom (or pinch)'],
  ['+ −', 'Zoom in / out'],
  ['0', 'Automatic zoom'],
  ['Esc', 'Cancel']
]

interface PendingTextSelection {
  page: number
  quote: string
  rects: PdfRect[]
}

const INK_CLASS: Record<PdfAnnotationColor, string> = {
  yellow: styles.inkYellow,
  green: styles.inkGreen,
  blue: styles.inkBlue,
  pink: styles.inkPink,
  purple: styles.inkPurple
}

function Tip({ label, keys, children }: { label: string; keys?: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6}>
        <span className={styles.tip}>
          {label}
          {keys && <kbd className={styles.tipKeys}>{keys}</kbd>}
        </span>
      </TooltipContent>
    </Tooltip>
  )
}

// a pin marks a point, so the whole page is its picture
const cropRects = (ann: PdfAnnotation): PdfRect[] => (ann.kind === 'note' ? [] : ann.rects)

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n))

const typingTarget = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"], .modal') !== null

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

function relativeRect(r: DOMRect, box: DOMRect): PdfRect {
  return {
    x: clamp01((r.left - box.left) / box.width),
    y: clamp01((r.top - box.top) / box.height),
    w: clamp01(r.width / box.width),
    h: clamp01(r.height / box.height)
  }
}

/** The boxes of the selected text on one page, measured over the text nodes so pdf.js's helper elements never count. */
function selectionRects(range: Range, pageDiv: Element, box: DOMRect): PdfRect[] {
  const textLayer = pageDiv.querySelector('.textLayer')
  if (!textLayer || !box.width || !box.height) return []
  const rects: PdfRect[] = []
  const walker = document.createTreeWalker(textLayer, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) continue
    const part = document.createRange()
    part.selectNodeContents(node)
    if (node === range.startContainer) part.setStart(node, range.startOffset)
    if (node === range.endContainer) part.setEnd(node, range.endOffset)
    for (const r of part.getClientRects()) {
      if (r.width >= 1 && r.height >= 1) rects.push(relativeRect(r, box))
    }
  }
  return rects
}

const CROP_WIDTH = 1600

async function renderPageImage(
  doc: PDFDocumentProxy,
  pageNumber: number,
  rect: PdfRect | null
): Promise<{ base64: string; bytes: Uint8Array; previewUrl: string } | null> {
  const pdfPage = await doc.getPage(pageNumber)
  const base = pdfPage.getViewport({ scale: 1 })
  const viewport = pdfPage.getViewport({ scale: Math.min(4, CROP_WIDTH / base.width) })
  const page = document.createElement('canvas')
  page.width = Math.floor(viewport.width)
  page.height = Math.floor(viewport.height)
  await pdfPage.render({ canvas: page, viewport }).promise

  const sx = rect ? Math.floor(rect.x * page.width) : 0
  const sy = rect ? Math.floor(rect.y * page.height) : 0
  const cw = Math.max(1, rect ? Math.ceil(rect.w * page.width) : page.width)
  const ch = Math.max(1, rect ? Math.ceil(rect.h * page.height) : page.height)
  const out = document.createElement('canvas')
  out.width = cw
  out.height = ch
  const ctx = out.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(page, sx, sy, cw, ch, 0, 0, cw, ch)

  const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, 'image/png'))
  if (!blob) return null
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return { base64: btoa(binary), bytes, previewUrl: URL.createObjectURL(blob) }
}

const openExternal = (href: string): void => void window.api.openExternal(href).catch(() => {})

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
  /** Set when opened via a specific page reference; omitted when opened normally so the last-read page resumes. */
  initialPage?: number
  initialAnnotationId?: string | null
  decks: DeckInfo[]
  onOpenNote: (notePath: string) => void
  onCardsChanged: () => void
  notify: Notify
}) {
  const [studyPrefs, setStudyPrefs] = useSetting(PDF_STUDY_PREFS, readStudyPrefs)
  const pref = studyPrefs[path] ?? {}
  const updatePref = useCallback(
    (patch: Partial<PdfStudyPref>) => setStudyPrefs((prev) => patchStudyPref(prev, path, patch)),
    [path, setStudyPrefs]
  )
  const selectSplitNote = useCallback((notePath: string | null) => updatePref({ notePath }), [updatePref])

  const hostRef = useRef<HTMLDivElement>(null)
  const pdf = usePdfDocumentViewer({
    hostRef,
    url: pdfFileUrl(path),
    initialPage: Math.max(1, initialPage ?? pref.page ?? 1),
    containerClass: styles.stage,
    overlayClass: styles.overlayHost,
    onExternalLink: openExternal
  })
  const doc = pdf.load.kind === 'ready' ? pdf.load.doc : null
  const { page, numPages, goToPage: showPage } = pdf

  const [pageInput, setPageInput] = useState(String(page))
  const [tool, setTool] = useState<ToolMode>('select')
  const [color, setColor] = useState<PdfAnnotationColor>('yellow')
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
  const highlightForCard = useRef<string | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const searchInputRef = useRef<HTMLInputElement>(null)

  const annListRef = useRef<HTMLDivElement>(null)
  const splitNoteRef = useRef<PdfSplitNoteHandle>(null)
  const run = useRun(notify)
  const pendingComments = useRef(new Map<string, { timer: ReturnType<typeof setTimeout>; save: () => void }>())

  useEffect(() => {
    const pending = pendingComments.current
    return () => {
      for (const { timer, save } of pending.values()) {
        clearTimeout(timer)
        save()
      }
    }
  }, [])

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

  useEffect(() => {
    let active = true
    setPendingSelection(null)
    setQuickAnnId(null)
    window.api.pdfAnnotations(path).then(
      (list) => active && setAnnotations(list),
      () => active && setAnnotations([])
    )
    return () => {
      active = false
    }
  }, [path])

  useEffect(() => setPageInput(String(page)), [page])

  useEffect(() => {
    if (!numPages || page < 1) return
    const timer = setTimeout(() => updatePref({ page }), 400)
    return () => clearTimeout(timer)
  }, [page, numPages, updatePref])

  const goToPage = useCallback(
    (next: number) => {
      setPendingSelection(null)
      setQuickAnnId(null)
      showPage(next)
    },
    [showPage]
  )

  const revealAnnotation = useCallback(
    (id: string, pageNumber: number) => {
      showPage(pageNumber)
      requestAnimationFrame(() =>
        hostRef.current?.querySelector(`[data-ann-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'center', behavior: scrollBehavior() })
      )
    },
    [showPage]
  )

  // a reference into an already open PDF moves it to that page or annotation
  useEffect(() => {
    if (!numPages || !initialPage) return
    showPage(initialPage)
    if (!initialAnnotationId) return
    setSelectedAnnId(initialAnnotationId)
    setPulseAnnId(initialAnnotationId)
    setShowInspector(true)
    revealAnnotation(initialAnnotationId, initialPage)
    const timer = setTimeout(() => setPulseAnnId(null), 2800)
    return () => clearTimeout(timer)
  }, [initialPage, initialAnnotationId, numPages, showPage, revealAnnotation])

  const openSearch = useCallback((): void => {
    setSearchOpen(true)
    setTimeout(() => {
      searchInputRef.current?.focus()
      searchInputRef.current?.select()
    })
  }, [])

  const closeSearch = (): void => {
    setSearchOpen(false)
    pdf.closeFind()
  }

  const buildPayload = useCallback(
    async (pageNum: number, annotationId: string | null, quote: string, comment: string, rects: PdfRect[]): Promise<PdfSnippetPayload> => {
      const image = doc ? await renderPageImage(doc, pageNum, rects.length > 0 ? unionRect(rects) : null).catch(() => null) : null
      return { pdfPath: path, page: pageNum, annotationId, quote, comment, image }
    },
    [doc, path]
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
    quote: string
  ): Promise<PdfAnnotation | null> => {
    try {
      const created = await window.api.addPdfAnnotation(path, { page: pageNum, kind, color, rects, quote, comment: '' })
      setAnnotations((prev) => [...prev, created])
      setSelectedAnnId(created.id)
      setQuickAnnId(created.id)
      return created
    } catch (e) {
      notify(errorMessage(e), 'error')
      return null
    }
  }

  const persistAnnotation = (id: string, patch: { comment?: string; color?: PdfAnnotationColor }): void => {
    void window.api.updatePdfAnnotation(path, id, patch).catch((e) => notify(errorMessage(e), 'error'))
  }

  const updateAnnotation = (id: string, patch: { comment?: string; color?: PdfAnnotationColor }): void => {
    setAnnotations((prev) => prev.map((a) => (a.id === id ? { ...a, ...patch } : a)))
    if (patch.comment === undefined) {
      persistAnnotation(id, patch)
      return
    }
    const pending = pendingComments.current
    clearTimeout(pending.get(id)?.timer)
    const save = (): void => {
      pending.delete(id)
      persistAnnotation(id, patch)
    }
    pending.set(id, { timer: setTimeout(save, COMMENT_SAVE_DELAY), save })
  }

  const deleteAnnotation = (id: string): void => {
    clearTimeout(pendingComments.current.get(id)?.timer)
    pendingComments.current.delete(id)
    void run(async () => {
      await window.api.deletePdfAnnotation(path, id)
      setAnnotations((prev) => prev.filter((a) => a.id !== id))
      if (selectedAnnId === id) setSelectedAnnId(null)
      if (quickAnnId === id) setQuickAnnId(null)
    })
  }

  const copySnippet = async (pageNum: number, annotationId: string | null, quote: string, comment: string, rects: PdfRect[]): Promise<void> => {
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
          ? `Copied image & reference for ${pdfRefLabel(path, pageNum)}. Paste it in any note or card.`
          : `Copied reference for ${pdfRefLabel(path, pageNum)}`
      )
    } catch (e) {
      notify(errorMessage(e), 'error')
    }
  }

  const sendAnnotation = async (ann: PdfAnnotation, target: 'note' | 'deck'): Promise<void> => {
    const payload = await buildPayload(ann.page, ann.id, ann.quote, ann.comment, cropRects(ann))
    if (target === 'note') await deliverToNote(payload)
    else setDeckDialog(payload)
  }

  const sendCurrentPage = async (target: 'note' | 'deck'): Promise<void> => {
    const payload = await buildPayload(page, null, '', '', [])
    if (target === 'note') await deliverToNote(payload)
    else setDeckDialog(payload)
  }

  const keyActions = useRef({ goToPage, openSearch, zoomIn: pdf.zoomIn, zoomOut: pdf.zoomOut, setZoom: pdf.setZoom, page })
  useEffect(() => {
    keyActions.current = { goToPage, openSearch, zoomIn: pdf.zoomIn, zoomOut: pdf.zoomOut, setZoom: pdf.setZoom, page }
  })

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const act = keyActions.current
      if (!inActivePane(hostRef.current)) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        if (document.querySelector('.modal')) return
        e.preventDefault()
        act.openSearch()
        return
      }
      if (typingTarget(e.target) || document.querySelector('.modal, [role="menu"]')) return
      if (e.key.startsWith('Arrow') && e.target instanceof Element && e.target.closest('[role="radiogroup"]')) return

      if (e.key === 'Escape') {
        setPendingSelection(null)
        setQuickAnnId(null)
        setTool('select')
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return

      const stage = hostRef.current?.firstElementChild
      const scrollsSideways = stage ? stage.scrollWidth > stage.clientWidth : false
      if (e.key === 'ArrowRight' && !scrollsSideways) {
        e.preventDefault()
        act.goToPage(act.page + 1)
      } else if (e.key === 'ArrowLeft' && !scrollsSideways) {
        e.preventDefault()
        act.goToPage(act.page - 1)
      } else if (e.key === '+' || e.key === '=') {
        act.zoomIn()
      } else if (e.key === '-') {
        act.zoomOut()
      } else if (e.key === '0') {
        act.setZoom('auto')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const visibleAnnotations = useMemo(() => {
    const list = inspectorScope === 'page' ? annotations.filter((a) => a.page === page) : annotations
    return [...list].sort((a, b) => a.page - b.page || a.createdAt - b.createdAt)
  }, [annotations, inspectorScope, page])

  const annotationsByPage = useMemo(() => {
    const groups = new Map<number, PdfAnnotation[]>()
    for (const ann of visibleAnnotations) groups.set(ann.page, [...(groups.get(ann.page) ?? []), ann])
    return [...groups]
  }, [visibleAnnotations])

  const marksByPage = useMemo(() => {
    const groups = new Map<number, PdfAnnotation[]>()
    for (const ann of annotations) groups.set(ann.page, [...(groups.get(ann.page) ?? []), ann])
    return groups
  }, [annotations])

  useEffect(() => {
    if (!showInspector) return
    annListRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() })
  }, [page, showInspector])

  const quickAnn = useMemo(() => (quickAnnId ? annotations.find((a) => a.id === quickAnnId) ?? null : null), [annotations, quickAnnId])

  const captureSelection = (): void => {
    if (tool !== 'select') return
    const sel = window.getSelection()
    const quote = sel?.toString().trim()
    if (!sel || sel.isCollapsed || sel.rangeCount === 0 || !quote) {
      setPendingSelection(null)
      return
    }
    const range = sel.getRangeAt(0)
    const start = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement
    const pageDiv = start?.closest('.page[data-page-number]')
    const overlay = pageDiv?.querySelector(`.${styles.overlayHost}`)
    if (!pageDiv || !overlay || !hostRef.current?.contains(pageDiv)) {
      setPendingSelection(null)
      return
    }
    const rects = selectionRects(range, pageDiv, overlay.getBoundingClientRect())
    if (rects.length === 0) return
    setPendingSelection({ page: Number(pageDiv.getAttribute('data-page-number')), quote, rects })
    setQuickAnnId(null)
  }

  const takeSelection = (): PendingTextSelection | null => {
    const sel = pendingSelection
    setPendingSelection(null)
    window.getSelection()?.removeAllRanges()
    return sel
  }

  const highlightSelection = async ({ askForNote }: { askForNote: boolean }): Promise<{ sel: PendingTextSelection; ann: PdfAnnotation | null } | null> => {
    const sel = takeSelection()
    if (!sel) return null
    const ann = await createAnnotation(sel.page, 'highlight', sel.rects, sel.quote)
    if (!askForNote) setQuickAnnId(null)
    return { sel, ann }
  }

  const focusAnnotation = (ann: PdfAnnotation): void => {
    setSelectedAnnId(ann.id)
    revealAnnotation(ann.id, ann.page)
    setPulseAnnId(ann.id)
    setTimeout(() => setPulseAnnId((cur) => (cur === ann.id ? null : cur)), 1600)
  }

  const commitPageInput = (): void => {
    const parsed = Number.parseInt(pageInput, 10)
    if (Number.isFinite(parsed)) goToPage(parsed)
    else setPageInput(String(page))
  }

  const annotationActions = (ann: PdfAnnotation): AnnotationActions => ({
    onNote: () => void sendAnnotation(ann, 'note'),
    onCard: () => void sendAnnotation(ann, 'deck'),
    onCopy: () => void copySnippet(ann.page, ann.id, ann.quote, ann.comment, cropRects(ann)),
    onColor: (c) => updateAnnotation(ann.id, { color: c }),
    onDelete: () => deleteAnnotation(ann.id)
  })

  const chooseTool = (next: ToolMode): void => {
    setTool(next)
    if (next !== 'select') {
      setPendingSelection(null)
      window.getSelection()?.removeAllRanges()
    }
  }

  const noteTargetLabel = showSplitNote ? 'Insert into split note' : 'Reference in a note…'
  const findMeta =
    pdf.find.status === 'notFound'
      ? 'No matches'
      : pdf.find.total > 0
        ? `${pdf.find.current} of ${pdf.find.total}${pdf.find.status === 'wrapped' ? ', wrapped' : ''}`
        : ''

  return (
    <TooltipProvider delayDuration={400}>
      <div className={styles.viewer}>
        <header className={styles.toolbar}>
          <div className={styles.section}>
            <Tip label={showThumbs ? 'Hide page list' : 'Show page list'}>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Page list"
                aria-pressed={showThumbs}
                className={showThumbs ? styles.pressed : undefined}
                onClick={() => setShowThumbs((v) => !v)}
              >
                <PanelLeftIcon />
              </Button>
            </Tip>

            <ToggleGroup
              type="single"
              value={pdf.layout}
              onValueChange={(v) => (v === 'continuous' || v === 'single') && pdf.setLayout(v)}
              aria-label="Layout"
              className={styles.segmented}
            >
              <Tip label="Scroll through all pages">
                <ToggleGroupItem value="continuous" aria-label="Continuous" className={styles.segment}>
                  <ScrollTextIcon />
                  <span className={styles.label}>Continuous</span>
                </ToggleGroupItem>
              </Tip>
              <Tip label="One page at a time">
                <ToggleGroupItem value="single" aria-label="Single page" className={styles.segment}>
                  <FileIcon />
                  <span className={styles.label}>Single</span>
                </ToggleGroupItem>
              </Tip>
            </ToggleGroup>

            <div className={styles.pill}>
              <Tip label="Previous page" keys="←">
                <Button size="icon-xs" variant="ghost" aria-label="Previous page" disabled={page <= 1} onClick={() => goToPage(page - 1)}>
                  <ChevronLeftIcon />
                </Button>
              </Tip>
              <input
                className={styles.pageInput}
                aria-label="Current page"
                inputMode="numeric"
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value)}
                onFocus={(e) => e.currentTarget.select()}
                onBlur={commitPageInput}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur()
                }}
              />
              <span className={styles.pageTotal}>of {numPages || '–'}</span>
              <Tip label="Next page" keys="→">
                <Button size="icon-xs" variant="ghost" aria-label="Next page" disabled={page >= numPages} onClick={() => goToPage(page + 1)}>
                  <ChevronRightIcon />
                </Button>
              </Tip>
            </div>

            <div className={styles.pill}>
              <Tip label="Zoom out" keys="−">
                <Button size="icon-xs" variant="ghost" aria-label="Zoom out" onClick={pdf.zoomOut}>
                  <ZoomOutIcon />
                </Button>
              </Tip>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" data-slot="zoom-menu" aria-label="Zoom" className={styles.zoomLabel}>
                    {Math.round(pdf.scale * 100)}%
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="center" className={styles.zoomMenu}>
                  {ZOOM_CHOICES.map(({ value, label }) => (
                    <DropdownMenuItem key={label} onSelect={() => pdf.setZoom(value)}>
                      {label}
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                  {ZOOM_PERCENTS.map((value) => (
                    <DropdownMenuItem key={value} onSelect={() => pdf.setZoom(value)}>
                      {value * 100}%
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <Tip label="Zoom in" keys="+">
                <Button size="icon-xs" variant="ghost" aria-label="Zoom in" onClick={pdf.zoomIn}>
                  <ZoomInIcon />
                </Button>
              </Tip>
            </div>
          </div>

          <div className={styles.section}>
            <ToggleGroup
              type="single"
              value={tool}
              onValueChange={(v) => {
                const next = TOOLS.find((t) => t.id === v)
                if (next) chooseTool(next.id)
              }}
              aria-label="Annotation tool"
              className={styles.segmented}
            >
              {TOOLS.map(({ id, label, hint, Icon }) => (
                <Tip key={id} label={hint}>
                  <ToggleGroupItem value={id} aria-label={label} className={styles.segment}>
                    <Icon />
                    <span className={styles.label}>{label}</span>
                  </ToggleGroupItem>
                </Tip>
              ))}
            </ToggleGroup>
            <ColorPicker value={color} onChange={setColor} />
          </div>

          <div className={`${styles.section} ${styles.sectionEnd}`}>
            <Tip label="Find in PDF" keys="⌘F">
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Find in PDF"
                aria-pressed={searchOpen}
                className={searchOpen ? styles.pressed : undefined}
                onClick={() => (searchOpen ? closeSearch() : openSearch())}
              >
                <SearchIcon />
              </Button>
            </Tip>
            <Tip label="Study with a note side by side">
              <Button
                size="sm"
                variant="ghost"
                aria-label="Split note"
                aria-pressed={showSplitNote}
                className={showSplitNote ? styles.pressed : undefined}
                onClick={() => setShowSplitNote((v) => !v)}
              >
                <BookOpenTextIcon />
                <span className={styles.label}>Split note</span>
              </Button>
            </Tip>
            <DropdownMenu>
              <Tip label="Use this page in a note or deck">
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="default" aria-label="Send page">
                    <SendIcon />
                    <span className={styles.label}>Send page</span>
                    <ChevronDownIcon className={styles.caret} />
                  </Button>
                </DropdownMenuTrigger>
              </Tip>
              <DropdownMenuContent align="end" className={styles.menu}>
                <DropdownMenuLabel>Page {page}</DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => void sendCurrentPage('note')}>
                  <FilePlus2Icon /> {noteTargetLabel}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void sendCurrentPage('deck')}>
                  <LayersIcon /> Make a flashcard…
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => void copySnippet(page, null, '', '', [])}>
                  <CopyIcon /> Copy image & reference
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Tip label={showInspector ? 'Hide annotations' : 'Show annotations'}>
              <Button
                size="sm"
                variant="ghost"
                aria-label="Annotations"
                aria-pressed={showInspector}
                className={showInspector ? styles.pressed : undefined}
                onClick={() => setShowInspector((v) => !v)}
              >
                <PanelRightIcon />
                {annotations.length > 0 && <span className={styles.countBadge}>{annotations.length}</span>}
              </Button>
            </Tip>
            <ShortcutsPopover />
          </div>
        </header>

        <div className={styles.body}>
          {showThumbs && doc && (
            <aside className={styles.thumbs} aria-label="Pages">
              {Array.from({ length: doc.numPages }, (_, i) => i + 1).map((n) => (
                <PageThumb
                  key={n}
                  doc={doc}
                  pageNumber={n}
                  active={n === page}
                  hasAnnotations={marksByPage.has(n)}
                  onClick={() => goToPage(n)}
                />
              ))}
            </aside>
          )}

          <div className={styles.stageWrap}>
            <div ref={hostRef} className={styles.stageHost} onMouseUp={captureSelection} />

            {pdf.load.kind === 'loading' && (
              <div className={styles.centerState}>
                <Spinner />
                <span>Loading PDF…</span>
              </div>
            )}
            {pdf.load.kind === 'error' && (
              <div className={styles.centerState}>
                <p>Could not open this PDF.</p>
                <p className="small">{pdf.load.message}</p>
              </div>
            )}

            {pdf.pageHosts.map(({ page: pageNum, host }) =>
              createPortal(
                <PageMarks
                  tool={tool}
                  annotations={marksByPage.get(pageNum) ?? []}
                  selectedAnnId={selectedAnnId}
                  pulseAnnId={pulseAnnId}
                  onSelectAnnotation={(id) => {
                    setSelectedAnnId(id)
                    setQuickAnnId(id)
                  }}
                  onRegionCreated={(rect) => {
                    void createAnnotation(pageNum, 'region', [rect], '')
                    setTool('select')
                  }}
                  onPinCreated={(rect) => {
                    void createAnnotation(pageNum, 'note', [rect], '')
                    setTool('select')
                  }}
                />,
                host,
                String(pageNum)
              )
            )}

            {tool !== 'select' && pdf.load.kind === 'ready' && (
              <div className={styles.toolHint} role="status">
                {tool === 'region' ? 'Drag a box over the page' : 'Click the page to drop a pin'}
                <kbd>Esc</kbd>
              </div>
            )}

            {searchOpen && (
              <div className={styles.findBar} role="search">
                <SearchIcon className={styles.findIcon} />
                <input
                  ref={searchInputRef}
                  className={styles.findInput}
                  type="search"
                  placeholder="Find in PDF"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value)
                    pdf.findText(e.target.value)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') pdf.findText(searchQuery, { again: true, previous: e.shiftKey })
                    if (e.key === 'Escape') closeSearch()
                  }}
                />
                <span className={styles.findMeta} aria-live="polite">
                  {searchQuery.trim() && findMeta}
                </span>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label="Previous match"
                  disabled={pdf.find.total === 0}
                  onClick={() => pdf.findText(searchQuery, { again: true, previous: true })}
                >
                  <ChevronUpIcon />
                </Button>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label="Next match"
                  disabled={pdf.find.total === 0}
                  onClick={() => pdf.findText(searchQuery, { again: true })}
                >
                  <ChevronDownIcon />
                </Button>
                <Button size="icon-xs" variant="ghost" aria-label="Close search" onClick={closeSearch}>
                  <XIcon />
                </Button>
              </div>
            )}

            {pendingSelection && (
              <div className={styles.floatingBar} role="toolbar" aria-label="Selection actions">
                <Button size="sm" variant="ghost" onClick={() => void highlightSelection({ askForNote: true })}>
                  <span className={`${styles.inkDot} ${INK_CLASS[color]}`} /> Highlight
                </Button>
                <span className={styles.barDivider} />
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    void (async () => {
                      const made = await highlightSelection({ askForNote: false })
                      if (made) await deliverToNote(await buildPayload(made.sel.page, made.ann?.id ?? null, made.sel.quote, '', made.sel.rects))
                    })()
                  }
                >
                  <FilePlus2Icon /> {showSplitNote ? 'Insert in note' : 'To note'}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    void (async () => {
                      const made = await highlightSelection({ askForNote: false })
                      if (!made) return
                      highlightForCard.current = made.ann?.id ?? null
                      setDeckDialog(await buildPayload(made.sel.page, made.ann?.id ?? null, made.sel.quote, '', made.sel.rects))
                    })()
                  }
                >
                  <LayersIcon /> Make card
                </Button>
                <Tip label="Copy image & reference">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="Copy image & reference"
                    onClick={() => {
                      const sel = takeSelection()
                      if (sel) void copySnippet(sel.page, null, sel.quote, '', sel.rects)
                    }}
                  >
                    <CopyIcon />
                  </Button>
                </Tip>
              </div>
            )}

            {!pendingSelection && quickAnn && (
              <QuickAnnotationBar
                ann={quickAnn}
                noteLabel={showSplitNote ? 'Insert in note' : 'To note'}
                actions={annotationActions(quickAnn)}
                onComment={(comment) => updateAnnotation(quickAnn.id, { comment })}
                onDismiss={() => setQuickAnnId(null)}
              />
            )}
          </div>

          {showSplitNote && (
            <PdfSplitNote
              ref={splitNoteRef}
              pdfPath={path}
              notePath={pref.notePath ?? null}
              onSelectNote={selectSplitNote}
              onOpenFullNote={onOpenNote}
              onClose={() => setShowSplitNote(false)}
              notify={notify}
            />
          )}

          {showInspector && (
            <aside className={styles.inspector} aria-label="Annotations">
              <div className={styles.inspectorHead}>
                <h2 className={styles.inspectorTitle}>
                  Annotations <span className={styles.countBadge}>{annotations.length}</span>
                </h2>
                <Button size="icon-xs" variant="ghost" aria-label="Close annotations" onClick={() => setShowInspector(false)}>
                  <XIcon />
                </Button>
              </div>
              <ToggleGroup
                type="single"
                value={inspectorScope}
                onValueChange={(v) => (v === 'page' || v === 'all') && setInspectorScope(v)}
                aria-label="Show annotations for"
                className={`${styles.segmented} ${styles.scopeToggle}`}
              >
                <ToggleGroupItem value="page" className={styles.segment}>
                  This page
                </ToggleGroupItem>
                <ToggleGroupItem value="all" className={styles.segment}>
                  All pages
                </ToggleGroupItem>
              </ToggleGroup>
              <div ref={annListRef} className={styles.annList}>
                {annotationsByPage.length === 0 && <AnnotationsEmpty scope={inspectorScope} />}
                {annotationsByPage.map(([pageNum, list]) => (
                  <section key={pageNum} className={styles.annGroup}>
                    <button
                      type="button"
                      data-slot="page-link"
                      className={`${styles.annGroupHead} ${pageNum === page ? styles.annGroupCurrent : ''}`}
                      aria-current={pageNum === page ? 'page' : undefined}
                      onClick={() => goToPage(pageNum)}
                    >
                      Page {pageNum}
                      {pageNum === page && <span className={styles.currentTag}>current</span>}
                    </button>
                    {list.map((ann) => (
                      <AnnotationCard
                        key={ann.id}
                        ann={ann}
                        selected={ann.id === selectedAnnId}
                        noteLabel={noteTargetLabel}
                        actions={annotationActions(ann)}
                        onFocus={() => focusAnnotation(ann)}
                        onComment={(comment) => updateAnnotation(ann.id, { comment })}
                      />
                    ))}
                  </section>
                ))}
              </div>
            </aside>
          )}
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
            onClose={() => {
              if (highlightForCard.current) deleteAnnotation(highlightForCard.current)
              highlightForCard.current = null
              setDeckDialog(null)
            }}
            onAdded={() => {
              highlightForCard.current = null
              onCardsChanged()
            }}
            notify={notify}
          />
        )}
      </div>
    </TooltipProvider>
  )
}

const COMMENT_SAVE_DELAY = 400

interface AnnotationActions {
  onNote: () => void
  onCard: () => void
  onCopy: () => void
  onColor: (color: PdfAnnotationColor) => void
  onDelete: () => void
}

function ColorPicker({ value, onChange }: { value: PdfAnnotationColor; onChange: (color: PdfAnnotationColor) => void }) {
  return (
    <div className={styles.swatches} role="radiogroup" aria-label="Annotation color">
      {PDF_COLORS.map((c) => (
        <Tip key={c.id} label={c.label}>
          <button
            type="button"
            role="radio"
            data-slot="swatch"
            aria-checked={value === c.id}
            aria-label={c.label}
            className={`${styles.swatch} ${INK_CLASS[c.id]}`}
            onClick={() => onChange(c.id)}
          />
        </Tip>
      ))}
    </div>
  )
}

function ShortcutsPopover() {
  return (
    <Popover>
      <Tip label="Keyboard shortcuts">
        <PopoverTrigger asChild>
          <Button size="icon-sm" variant="ghost" aria-label="Keyboard shortcuts">
            <KeyboardIcon />
          </Button>
        </PopoverTrigger>
      </Tip>
      <PopoverContent align="end" className={styles.shortcuts}>
        <h3 className={styles.shortcutsTitle}>Keyboard shortcuts</h3>
        <dl className={styles.shortcutList}>
          {SHORTCUTS.map(([keys, action]) => (
            <div key={keys} className={styles.shortcutRow}>
              <dt>{action}</dt>
              <dd>
                <kbd className={styles.keys}>{keys}</kbd>
              </dd>
            </div>
          ))}
        </dl>
      </PopoverContent>
    </Popover>
  )
}

function AnnotationsEmpty({ scope }: { scope: 'page' | 'all' }) {
  return (
    <div className={styles.empty}>
      <HighlighterIcon className={styles.emptyIcon} />
      <p className={styles.emptyTitle}>{scope === 'page' ? 'Nothing on this page yet' : 'No annotations yet'}</p>
      <ul className={styles.emptyHints}>
        {TOOLS.map(({ id, hint, Icon }) => (
          <li key={id}>
            <Icon className={styles.emptyHintIcon} /> {hint}
          </li>
        ))}
      </ul>
    </div>
  )
}

function AnnotationMenu({ ann, actions }: { ann: PdfAnnotation; actions: AnnotationActions }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon-xs" variant="ghost" aria-label="More actions">
          <EllipsisIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className={styles.menu}>
        <DropdownMenuLabel>Color</DropdownMenuLabel>
        {PDF_COLORS.map((c) => (
          <DropdownMenuItem key={c.id} onSelect={() => actions.onColor(c.id)}>
            <span className={`${styles.inkDot} ${INK_CLASS[c.id]}`} /> {c.label}
            {ann.color === c.id && <CheckIcon className={styles.menuCheck} />}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={actions.onDelete}>
          <Trash2Icon /> Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function AnnotationCard({
  ann,
  selected,
  noteLabel,
  actions,
  onFocus,
  onComment
}: {
  ann: PdfAnnotation
  selected: boolean
  noteLabel: string
  actions: AnnotationActions
  onFocus: () => void
  onComment: (comment: string) => void
}) {
  const { label, Icon } = KINDS[ann.kind]
  return (
    <article
      className={`${styles.annCard} ${INK_CLASS[ann.color]} ${selected ? styles.annCardSelected : ''}`}
      onClick={onFocus}
    >
      <div className={styles.annCardHead}>
        <span className={styles.annKind}>
          <span className={styles.annKindIcon}>
            <Icon />
          </span>
          {label}
        </span>
        <div className={styles.annActions} onClick={(e) => e.stopPropagation()}>
          <Tip label={noteLabel}>
            <Button size="icon-xs" variant="ghost" aria-label={noteLabel} onClick={actions.onNote}>
              <FilePlus2Icon />
            </Button>
          </Tip>
          <Tip label="Make a flashcard">
            <Button size="icon-xs" variant="ghost" aria-label="Make a flashcard" onClick={actions.onCard}>
              <LayersIcon />
            </Button>
          </Tip>
          <Tip label="Copy image & reference">
            <Button size="icon-xs" variant="ghost" aria-label="Copy image & reference" onClick={actions.onCopy}>
              <CopyIcon />
            </Button>
          </Tip>
          <AnnotationMenu ann={ann} actions={actions} />
        </div>
      </div>
      {ann.quote && <blockquote className={styles.annQuote}>{ann.quote}</blockquote>}
      <textarea
        className={styles.annComment}
        placeholder="Add a note…"
        rows={1}
        value={ann.comment}
        onClick={(e) => e.stopPropagation()}
        onFocus={onFocus}
        onChange={(e) => onComment(e.target.value)}
      />
    </article>
  )
}

function QuickAnnotationBar({
  ann,
  noteLabel,
  actions,
  onComment,
  onDismiss
}: {
  ann: PdfAnnotation
  noteLabel: string
  actions: AnnotationActions
  onComment: (comment: string) => void
  onDismiss: () => void
}) {
  const { Icon } = KINDS[ann.kind]
  return (
    <div className={`${styles.floatingBar} ${INK_CLASS[ann.color]}`} role="toolbar" aria-label="Annotation actions">
      <span className={styles.annKindIcon}>
        <Icon />
      </span>
      <input
        className={styles.quickNoteInput}
        placeholder="Add a note, then press Enter"
        value={ann.comment}
        autoFocus={!ann.comment}
        onChange={(e) => onComment(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === 'Escape') {
            e.currentTarget.blur()
            onDismiss()
          }
        }}
      />
      <span className={styles.barDivider} />
      <Button size="sm" variant="ghost" onClick={actions.onNote}>
        <FilePlus2Icon /> {noteLabel}
      </Button>
      <Button size="sm" variant="ghost" onClick={actions.onCard}>
        <LayersIcon /> Make card
      </Button>
      <Tip label="Copy image & reference">
        <Button size="icon-sm" variant="ghost" aria-label="Copy image & reference" onClick={actions.onCopy}>
          <CopyIcon />
        </Button>
      </Tip>
      <AnnotationMenu ann={ann} actions={actions} />
      <Tip label="Done" keys="Esc">
        <Button size="icon-sm" variant="ghost" aria-label="Done" onClick={onDismiss}>
          <XIcon />
        </Button>
      </Tip>
    </div>
  )
}

const THUMB_WIDTH = 128

function PageThumb({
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
  const buttonRef = useRef<HTMLButtonElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [nearView, setNearView] = useState(false)

  useEffect(() => {
    const button = buttonRef.current
    if (!button) return
    const observer = new IntersectionObserver(([entry]) => entry?.isIntersecting && setNearView(true), { rootMargin: '300px 0px' })
    observer.observe(button)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (active) buttonRef.current?.scrollIntoView({ block: 'nearest' })
  }, [active])

  useEffect(() => {
    if (!nearView) return
    let cancelled = false
    let renderTask: RenderTask | null = null
    doc
      .getPage(pageNumber)
      .then((pdfPage) => {
        if (cancelled || !canvasRef.current) return
        const viewport = pdfPage.getViewport({ scale: THUMB_WIDTH / pdfPage.getViewport({ scale: 1 }).width })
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
  }, [doc, pageNumber, nearView])

  return (
    <button
      ref={buttonRef}
      type="button"
      aria-current={active ? 'page' : undefined}
      className={`${styles.thumb} ${active ? styles.thumbActive : ''}`}
      onClick={onClick}
    >
      <canvas ref={canvasRef} className={styles.thumbCanvas} />
      <span className={styles.thumbMeta}>
        <span>{pageNumber}</span>
        {hasAnnotations && <span className={styles.thumbDot} title="Has annotations" />}
      </span>
    </button>
  )
}

const PIN_SIZE = 0.04
const MIN_REGION = 0.015

function PageMarks({
  tool,
  annotations,
  selectedAnnId,
  pulseAnnId,
  onSelectAnnotation,
  onRegionCreated,
  onPinCreated
}: {
  tool: ToolMode
  annotations: PdfAnnotation[]
  selectedAnnId: string | null
  pulseAnnId: string | null
  onSelectAnnotation: (id: string) => void
  onRegionCreated: (rect: PdfRect) => void
  onPinCreated: (rect: PdfRect) => void
}) {
  const [draft, setDraft] = useState<PdfRect | null>(null)
  const dragStart = useRef<{ x: number; y: number } | null>(null)

  const relativePoint = (e: ReactPointerEvent<HTMLDivElement>): { x: number; y: number } | null => {
    const box = e.currentTarget.getBoundingClientRect()
    if (!box.width || !box.height) return null
    return { x: clamp01((e.clientX - box.left) / box.width), y: clamp01((e.clientY - box.top) / box.height) }
  }

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0 || e.target !== e.currentTarget) return
    const pt = relativePoint(e)
    if (!pt) return
    if (tool === 'note') {
      e.preventDefault()
      onPinCreated({ x: pt.x, y: pt.y, w: PIN_SIZE, h: PIN_SIZE })
    } else if (tool === 'region') {
      e.preventDefault()
      e.currentTarget.setPointerCapture(e.pointerId)
      dragStart.current = pt
      setDraft({ x: pt.x, y: pt.y, w: 0, h: 0 })
    }
  }

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const start = dragStart.current
    const pt = start && relativePoint(e)
    if (!start || !pt) return
    setDraft({ x: Math.min(start.x, pt.x), y: Math.min(start.y, pt.y), w: Math.abs(pt.x - start.x), h: Math.abs(pt.y - start.y) })
  }

  const handlePointerUp = (): void => {
    if (!dragStart.current) return
    dragStart.current = null
    if (draft && draft.w > MIN_REGION && draft.h > MIN_REGION) onRegionCreated(draft)
    setDraft(null)
  }

  const markClass = (ann: PdfAnnotation, kindClass: string): string =>
    `${styles.annRect} ${kindClass} ${INK_CLASS[ann.color]} ${ann.id === selectedAnnId ? styles.annSelected : ''} ${ann.id === pulseAnnId ? styles.annPulse : ''}`

  const select = (id: string) => (e: { stopPropagation: () => void }) => {
    e.stopPropagation()
    onSelectAnnotation(id)
  }

  return (
    <div
      className={`${styles.overlayLayer} ${tool === 'region' ? styles.overlayInteractive : tool === 'note' ? styles.overlayNote : ''}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      {annotations.map((ann) => {
        if (ann.kind === 'note') {
          const r = ann.rects[0]
          if (!r) return null
          return (
            <button
              key={ann.id}
              type="button"
              data-ann-id={ann.id}
              title={ann.comment || 'Pinned note'}
              data-slot="pdf-pin"
              className={markClass(ann, styles.annNotePin)}
              style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%` }}
              onClick={select(ann.id)}
            >
              {ann.comment ? <MessageSquareIcon /> : <StickyNoteIcon />}
            </button>
          )
        }
        return ann.rects.map((r, index) => (
          <div
            key={`${ann.id}-${index}`}
            data-ann-id={index === 0 ? ann.id : undefined}
            title={ann.comment || ann.quote || KINDS[ann.kind].label}
            className={markClass(ann, ann.kind === 'region' ? styles.annRegion : styles.annHighlight)}
            style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` }}
            onClick={select(ann.id)}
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
