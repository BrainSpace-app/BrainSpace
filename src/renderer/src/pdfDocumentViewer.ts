import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { AnnotationEditorType, AnnotationMode, GlobalWorkerOptions, getDocument, type PDFDocumentProxy } from 'pdfjs-dist'
// pdf_viewer.mjs reads the core library from globalThis.pdfjsLib, which importing 'pdfjs-dist' above sets
import { EventBus, FindState, PDFFindController, PDFLinkService, PDFViewer, ScrollMode } from 'pdfjs-dist/web/pdf_viewer.mjs'
import 'pdfjs-dist/web/pdf_viewer.css'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { errorMessage } from './util'

GlobalWorkerOptions.workerSrc = workerUrl

export type PdfLayout = 'continuous' | 'single'
export type PdfZoomPreset = 'auto' | 'page-fit' | 'page-width' | 'page-actual'
export type PdfZoom = PdfZoomPreset | number

export type PdfLoadState = { kind: 'loading' } | { kind: 'ready'; doc: PDFDocumentProxy } | { kind: 'error'; message: string }

export type PdfFindStatus = 'idle' | 'pending' | 'found' | 'notFound' | 'wrapped'

export interface PdfFindResult {
  status: PdfFindStatus
  current: number
  total: number
}

const IDLE_FIND: PdfFindResult = { status: 'idle', current: 0, total: 0 }

const FIND_STATUS: Record<number, PdfFindStatus> = {
  [FindState.FOUND]: 'found',
  [FindState.NOT_FOUND]: 'notFound',
  [FindState.WRAPPED]: 'wrapped',
  [FindState.PENDING]: 'pending'
}

const WHEEL_ZOOM_CAP = 20

const PRESETS: ReadonlySet<string> = new Set<PdfZoomPreset>(['auto', 'page-fit', 'page-width', 'page-actual'])

interface PageHost {
  page: number
  host: HTMLDivElement
}

/**
 * Shows a PDF with pdf.js's own viewer, the one Firefox uses: continuous scrolling, lazy page rendering, text
 * selection, clickable links and find. `pageHosts` holds one element per page, laid over it, for the caller's marks.
 */
export function usePdfDocumentViewer({
  hostRef,
  url,
  initialPage,
  containerClass,
  overlayClass,
  onExternalLink
}: {
  hostRef: RefObject<HTMLDivElement | null>
  url: string
  initialPage: number
  containerClass: string
  overlayClass: string
  onExternalLink: (href: string) => void
}) {
  const viewerRef = useRef<PDFViewer | null>(null)
  const busRef = useRef<EventBus | null>(null)
  const [load, setLoad] = useState<PdfLoadState>({ kind: 'loading' })
  const [page, setPage] = useState(initialPage)
  const [scale, setScale] = useState(1)
  const [layout, setLayoutState] = useState<PdfLayout>('continuous')
  const [pageHosts, setPageHosts] = useState<PageHost[]>([])
  const [find, setFind] = useState<PdfFindResult>(IDLE_FIND)

  const initialPageRef = useRef(initialPage)
  const externalLinkRef = useRef(onExternalLink)
  useEffect(() => {
    initialPageRef.current = initialPage
    externalLinkRef.current = onExternalLink
  }, [initialPage, onExternalLink])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const container = document.createElement('div')
    container.className = containerClass
    container.tabIndex = 0
    const viewerEl = document.createElement('div')
    viewerEl.className = 'pdfViewer'
    container.append(viewerEl)
    host.append(container)

    const eventBus = new EventBus()
    const linkService = new PDFLinkService({ eventBus })
    const findController = new PDFFindController({ eventBus, linkService })
    const viewer = new PDFViewer({
      container,
      viewer: viewerEl,
      eventBus,
      linkService,
      findController,
      annotationMode: AnnotationMode.ENABLE_FORMS,
      annotationEditorMode: AnnotationEditorType.DISABLE
    })
    linkService.setViewer(viewer)
    viewerRef.current = viewer
    busRef.current = eventBus

    const observers: MutationObserver[] = []
    eventBus.on('pagesinit', () => {
      viewer.currentScaleValue = 'auto'
      viewer.currentPageNumber = Math.min(Math.max(1, initialPageRef.current), viewer.pagesCount)
      const hosts: PageHost[] = []
      for (let i = 0; i < viewer.pagesCount; i++) {
        const pageDiv = (viewer.getPageView(i) as { div: HTMLDivElement }).div
        const overlay = document.createElement('div')
        overlay.className = overlayClass
        pageDiv.append(overlay)
        // pdf.js clears a page's foreign children whenever it redraws it
        const keepAttached = new MutationObserver(() => {
          if (overlay.parentNode !== pageDiv) pageDiv.append(overlay)
        })
        keepAttached.observe(pageDiv, { childList: true })
        observers.push(keepAttached)
        hosts.push({ page: i + 1, host: overlay })
      }
      setPageHosts(hosts)
    })
    eventBus.on('pagechanging', ({ pageNumber }: { pageNumber: number }) => setPage(pageNumber))
    eventBus.on('scalechanging', ({ scale: next }: { scale: number }) => setScale(next))
    eventBus.on('updatefindmatchescount', ({ matchesCount }: { matchesCount: { current: number; total: number } }) =>
      setFind((prev) => ({ ...prev, current: matchesCount.current, total: matchesCount.total }))
    )
    eventBus.on(
      'updatefindcontrolstate',
      ({ state, matchesCount }: { state: number; matchesCount: { current: number; total: number } }) =>
        setFind({ status: FIND_STATUS[state] ?? 'idle', current: matchesCount.current, total: matchesCount.total })
    )

    // pdf.js leaves refitting a preset zoom such as 'auto' to its app when the window or a side panel resizes
    const refit = new ResizeObserver(() => {
      const preset = viewer.currentScaleValue
      if (viewer.pdfDocument && PRESETS.has(preset)) viewer.currentScaleValue = preset
    })
    refit.observe(container)

    const openExternal = (e: MouseEvent): void => {
      const link = e.target instanceof Element ? e.target.closest('a[href]') : null
      if (!(link instanceof HTMLAnchorElement) || !/^(https?|mailto):/i.test(link.href)) return
      e.preventDefault()
      externalLinkRef.current(link.href)
    }
    container.addEventListener('click', openExternal, true)

    const zoomWithWheel = (e: WheelEvent): void => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      // a trackpad pinch sends small deltas, a mouse wheel notch about 100: capping keeps one notch a modest step
      const delta = Math.min(WHEEL_ZOOM_CAP, Math.max(-WHEEL_ZOOM_CAP, e.deltaY))
      viewer.updateScale({ scaleFactor: Math.exp(-delta / 100), origin: [e.clientX, e.clientY] })
    }
    container.addEventListener('wheel', zoomWithWheel, { passive: false })

    let gestureScale = 1
    const startGesture = (e: Event): void => {
      e.preventDefault()
      gestureScale = 1
    }
    const zoomWithGesture = (e: Event): void => {
      const gesture = e as Event & { scale: number; clientX: number; clientY: number }
      e.preventDefault()
      viewer.updateScale({ scaleFactor: gesture.scale / gestureScale, origin: [gesture.clientX, gesture.clientY] })
      gestureScale = gesture.scale
    }
    container.addEventListener('gesturestart', startGesture)
    container.addEventListener('gesturechange', zoomWithGesture)

    let active = true
    setLoad({ kind: 'loading' })
    setPageHosts([])
    setFind(IDLE_FIND)
    const task = getDocument({ url })
    task.promise.then(
      (doc) => {
        if (!active) return
        if (!doc.numPages) return setLoad({ kind: 'error', message: 'The file has no pages.' })
        viewer.setDocument(doc)
        linkService.setDocument(doc)
        setLoad({ kind: 'ready', doc })
      },
      (e: unknown) => active && setLoad({ kind: 'error', message: errorMessage(e) })
    )

    return () => {
      active = false
      refit.disconnect()
      for (const observer of observers) observer.disconnect()
      viewer.setDocument(null)
      linkService.setDocument(null)
      viewerRef.current = null
      busRef.current = null
      container.remove()
      void task.destroy()
    }
  }, [hostRef, url, containerClass, overlayClass])

  const goToPage = useCallback((pageNumber: number) => {
    const viewer = viewerRef.current
    if (!viewer?.pdfDocument) return
    viewer.currentPageNumber = Math.min(Math.max(1, pageNumber), viewer.pagesCount)
  }, [])

  const setZoom = useCallback((zoom: PdfZoom) => {
    const viewer = viewerRef.current
    if (!viewer?.pdfDocument) return
    if (typeof zoom === 'number') viewer.currentScale = zoom
    else viewer.currentScaleValue = zoom
  }, [])

  const zoomIn = useCallback(() => viewerRef.current?.increaseScale(), [])
  const zoomOut = useCallback(() => viewerRef.current?.decreaseScale(), [])

  const setLayout = useCallback((next: PdfLayout) => {
    const viewer = viewerRef.current
    if (!viewer) return
    viewer.scrollMode = next === 'single' ? ScrollMode.PAGE : ScrollMode.VERTICAL
    setLayoutState(next)
  }, [])

  const findText = useCallback((query: string, { again = false, previous = false } = {}) => {
    busRef.current?.dispatch('find', {
      source: null,
      type: again ? 'again' : '',
      query,
      caseSensitive: false,
      entireWord: false,
      highlightAll: true,
      findPrevious: previous,
      matchDiacritics: false
    })
    if (!query) setFind(IDLE_FIND)
  }, [])

  const closeFind = useCallback(() => {
    busRef.current?.dispatch('findbarclose', { source: null })
    setFind(IDLE_FIND)
  }, [])

  const numPages = pageHosts.length

  return {
    load,
    numPages,
    page,
    scale,
    layout,
    pageHosts,
    find,
    goToPage,
    setZoom,
    zoomIn,
    zoomOut,
    setLayout,
    findText,
    closeFind
  }
}
