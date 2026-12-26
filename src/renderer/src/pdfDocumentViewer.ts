import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { AnnotationEditorType, AnnotationMode, GlobalWorkerOptions, getDocument, type PDFDocumentProxy } from 'pdfjs-dist'
// pdf_viewer.mjs reads the core library from globalThis.pdfjsLib, which importing 'pdfjs-dist' above sets
import { EventBus, FindState, PDFFindController, PDFLinkService, PDFViewer, ScrollMode } from 'pdfjs-dist/web/pdf_viewer.mjs'
import 'pdfjs-dist/web/pdf_viewer.css'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { loadSections, type PdfSection } from './pdfOutline'
import { PdfSupportFiles } from './pdfSupportFiles'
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

const isPreset = (zoom: unknown): zoom is PdfZoomPreset => typeof zoom === 'string' && PRESETS.has(zoom)

export const readPdfZoom = (stored: unknown): PdfZoom =>
  isPreset(stored) || (typeof stored === 'number' && stored >= 0.1 && stored <= 10) ? stored : 'auto'

interface Place {
  page: number
  offset: number
}

function placeOf(viewer: PDFViewer, container: HTMLElement): Place {
  const page = viewer.currentPageNumber
  const box = pageDivOf(viewer, page).getBoundingClientRect()
  return { page, offset: (container.getBoundingClientRect().top - box.top) / box.height }
}

function showPlace(viewer: PDFViewer, container: HTMLElement, { page, offset }: Place): void {
  viewer.currentPageNumber = page
  const box = pageDivOf(viewer, page).getBoundingClientRect()
  container.scrollTop += box.top - container.getBoundingClientRect().top + offset * box.height
}

const pageDivOf = (viewer: PDFViewer, page: number): HTMLDivElement => (viewer.getPageView(page - 1) as { div: HTMLDivElement }).div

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
  initialZoom,
  initialLayout,
  containerClass,
  overlayClass,
  onExternalLink
}: {
  hostRef: RefObject<HTMLDivElement | null>
  url: string
  initialPage: number
  initialZoom: PdfZoom
  initialLayout: PdfLayout
  containerClass: string
  overlayClass: string
  onExternalLink: (href: string) => void
}) {
  const viewerRef = useRef<PDFViewer | null>(null)
  const busRef = useRef<EventBus | null>(null)
  const [load, setLoad] = useState<PdfLoadState>({ kind: 'loading' })
  const [page, setPage] = useState(initialPage)
  const [scale, setScale] = useState(1)
  const [zoom, setZoomState] = useState<PdfZoom>(initialZoom)
  const [sections, setSections] = useState<PdfSection[]>([])
  const [backPage, setBackPage] = useState<number | null>(null)
  const placesRef = useRef<Place[]>([])
  const linksRef = useRef<PDFLinkService | null>(null)
  const [layout, setLayoutState] = useState<PdfLayout>(initialLayout)
  const [pageHosts, setPageHosts] = useState<PageHost[]>([])
  const [find, setFind] = useState<PdfFindResult>(IDLE_FIND)

  const initialViewRef = useRef({ page: initialPage, zoom: initialZoom, layout: initialLayout })
  const externalLinkRef = useRef(onExternalLink)
  useEffect(() => {
    initialViewRef.current = { page: initialPage, zoom: initialZoom, layout: initialLayout }
    externalLinkRef.current = onExternalLink
  }, [initialPage, initialZoom, initialLayout, onExternalLink])

  const rememberPlace = useCallback((nextPage: number) => {
    const viewer = viewerRef.current
    if (!viewer?.pdfDocument || viewer.currentPageNumber === nextPage) return
    const place = placeOf(viewer, viewer.container)
    placesRef.current.push(place)
    setBackPage(place.page)
  }, [])

  const goBack = useCallback(() => {
    const viewer = viewerRef.current
    const place = placesRef.current.pop()
    if (!viewer || !place) return
    setBackPage(placesRef.current.at(-1)?.page ?? null)
    showPlace(viewer, viewer.container, place)
  }, [])

  const forgetPlaces = useCallback(() => {
    placesRef.current = []
    setBackPage(null)
  }, [])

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
    const linkService = new PDFLinkService({ eventBus, ignoreDestinationZoom: true })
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
    linkService.setHistory({
      pushCurrentPosition: () => {},
      push: ({ pageNumber }: { pageNumber: number }) => rememberPlace(pageNumber),
      pushPage: rememberPlace,
      back: goBack,
      forward: () => {}
    })
    linksRef.current = linkService
    viewerRef.current = viewer
    busRef.current = eventBus

    const observers: MutationObserver[] = []
    eventBus.on('pagesinit', () => {
      const initial = initialViewRef.current
      if (initial.layout === 'single') viewer.scrollMode = ScrollMode.PAGE
      viewer.currentScaleValue = String(initial.zoom)
      viewer.currentPageNumber = Math.min(Math.max(1, initial.page), viewer.pagesCount)
      const hosts: PageHost[] = []
      for (let i = 0; i < viewer.pagesCount; i++) {
        const pageDiv = (viewer.getPageView(i) as { div: HTMLDivElement }).div
        const overlay = document.createElement('div')
        overlay.className = overlayClass
        overlay.dataset.pdfOverlay = ''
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
    eventBus.on('pagechanging', ({ pageNumber }: { pageNumber: number }) => {
      setPage(pageNumber)
      const places = placesRef.current
      while (places.at(-1)?.page === pageNumber) places.pop()
      setBackPage(places.at(-1)?.page ?? null)
    })
    eventBus.on('scalechanging', ({ scale: next, presetValue }: { scale: number; presetValue?: string }) => {
      setScale(next)
      setZoomState(isPreset(presetValue) ? presetValue : next)
    })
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
    setSections([])
    forgetPlaces()
    const task = getDocument({ url, BinaryDataFactory: PdfSupportFiles })
    task.promise.then(
      (doc) => {
        if (!active) return
        if (!doc.numPages) return setLoad({ kind: 'error', message: 'The file has no pages.' })
        viewer.setDocument(doc)
        linkService.setDocument(doc)
        setLoad({ kind: 'ready', doc })
        loadSections(doc).then((list) => active && setSections(list), () => {})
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
      linksRef.current = null
      busRef.current = null
      container.remove()
      void task.destroy()
    }
  }, [hostRef, url, containerClass, overlayClass, rememberPlace, goBack, forgetPlaces])

  const goToPage = useCallback((pageNumber: number) => {
    const viewer = viewerRef.current
    if (!viewer?.pdfDocument) return
    viewer.currentPageNumber = Math.min(Math.max(1, pageNumber), viewer.pagesCount)
  }, [])

  const setZoom = useCallback((zoom: PdfZoom) => {
    const viewer = viewerRef.current
    if (!viewer?.pdfDocument) return
    if (typeof zoom === 'number') {
      viewer.currentScale = zoom
      setZoomState(zoom)
    } else viewer.currentScaleValue = zoom
  }, [])

  const zoomIn = useCallback(() => viewerRef.current?.increaseScale(), [])
  const zoomOut = useCallback(() => viewerRef.current?.decreaseScale(), [])

  const openSection = useCallback((section: PdfSection) => {
    if (section.url) externalLinkRef.current(section.url)
    else if (section.dest) void linksRef.current?.goToDestination(section.dest)
  }, [])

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
    zoom,
    layout,
    sections,
    backPage,
    pageHosts,
    find,
    goToPage,
    openSection,
    rememberPlace,
    goBack,
    forgetPlaces,
    setZoom,
    zoomIn,
    zoomOut,
    setLayout,
    findText,
    closeFind
  }
}
