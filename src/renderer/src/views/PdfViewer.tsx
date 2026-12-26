import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { Undo2Icon, XIcon } from 'lucide-react'
import { pdfFileUrl, type DeckInfo } from '../../../shared/api'
import { pdfRefLabel, type PdfAnnotation, type PdfAnnotationColor, type PdfRect } from '../../../shared/pdfs'
import { PdfAnnotationList } from '../components/PdfAnnotationList'
import { PdfFindBar } from '../components/PdfFindBar'
import { highlightAt, PdfPageMarks, type PdfTool } from '../components/PdfPageMarks'
import { type AnnotationActions } from '../components/PdfParts'
import { AnnotationPopover, SelectionPopover } from '../components/PdfPopover'
import { SendToDeckDialog, SendToNoteDialog, type PdfSnippetPayload } from '../components/PdfReferenceDialogs'
import { PdfShortcuts } from '../components/PdfShortcuts'
import { PdfSidebar } from '../components/PdfSidebar'
import { PdfSplitNote, type PdfSplitNoteHandle } from '../components/PdfSplitNote'
import { PdfToolbar } from '../components/PdfToolbar'
import { Button } from '../components/shadcn/button'
import { Spinner } from '../components/shadcn/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/shadcn/tabs'
import { TooltipProvider } from '../components/shadcn/tooltip'
import { useKeysOutsideDialogs } from '../dialogLayers'
import { useRun } from '../hooks'
import { scrollBehavior } from '../motion'
import { copyPdfSnippet } from '../pdfClipboard'
import { readPdfZoom, usePdfDocumentViewer } from '../pdfDocumentViewer'
import { cropAround, renderPageImage } from '../pdfPageImage'
import { PDF_PANELS, readPdfPanels, roomFor, visibleSides, type PdfPanels, type PdfRoom, type PdfSide } from '../pdfPanels'
import { boundsOf, isImageOnly, readTextSelection, type PdfAnchor, type PdfTextSelection } from '../pdfSelection'
import { flowingText } from '../pdfQuote'
import { onPdfsChanged, pdfsChanged } from '../pdfSession'
import { onPointerRelease } from '../pointerRelease'
import { PDF_STUDY_PREFS, patchStudyPref, readStudyPrefs, type PdfStudyPref } from '../pdfStudyPrefs'
import { updateSetting, useSetting } from '../settings'
import { inActivePane } from '../splitView'
import { errorMessage, type Notify } from '../util'
import styles from '../css/PdfViewer.module.css'

type OpenPopover = { kind: 'selection'; selection: PdfTextSelection } | { kind: 'annotation'; id: string; anchor: PdfAnchor }

type AnnotationPatch = { comment?: string; color?: PdfAnnotationColor }

interface Snippet {
  page: number
  annotationId: string | null
  quote: string
  comment: string
  rects: PdfRect[]
}

const COMMENT_SAVE_DELAY = 400
const VIEW_SAVE_DELAY = 400
const PULSE_TIME = 2800
const SCAN_HINT_TIME = 8000
const DRAG_DISTANCE = 12

const pageSnippet = (page: number): Snippet => ({ page, annotationId: null, quote: '', comment: '', rects: [] })

const annotationSnippet = (ann: PdfAnnotation): Snippet => ({
  page: ann.page,
  annotationId: ann.id,
  quote: ann.quote,
  comment: ann.comment,
  rects: ann.kind === 'note' ? [] : ann.rects
})

const selectionSnippet = ({ parts }: PdfTextSelection, annotationId: string | null): Snippet => ({
  page: parts[0].page,
  annotationId,
  quote: flowingText(parts.map((part) => part.quote).join('\n')),
  comment: '',
  rects: parts[0].rects
})

const typingTarget = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"]') !== null

const movesWithArrows = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest('[role="radiogroup"], [role="tablist"]') !== null

const openExternal = (href: string): void => void window.api.openExternal(href).catch(() => {})

export function PdfViewer({
  path,
  initialPage,
  initialAnnotationId = null,
  openRequest = 0,
  decks,
  onOpenNote,
  onCardsChanged,
  notify
}: {
  path: string
  initialPage?: number
  initialAnnotationId?: string | null
  openRequest?: number
  decks: DeckInfo[]
  onOpenNote: (notePath: string) => void
  onCardsChanged: () => void
  notify: Notify
}) {
  const [studyPrefs] = useSetting(PDF_STUDY_PREFS, readStudyPrefs)
  const pref = studyPrefs[path] ?? {}
  const updatePref = useCallback(
    (patch: Partial<PdfStudyPref>) => updateSetting(PDF_STUDY_PREFS, readStudyPrefs, (prev) => patchStudyPref(prev, path, patch)),
    [path]
  )
  const selectNote = useCallback((notePath: string | null) => updatePref({ notePath }), [updatePref])

  const [panels, setPanels] = useSetting(PDF_PANELS, readPdfPanels)
  const patchPanels = (patch: Partial<PdfPanels>): void => setPanels((prev) => ({ ...prev, ...patch }))
  const viewerRef = useRef<HTMLDivElement>(null)
  const room = useRoom(viewerRef)
  const [lastOpened, setLastOpened] = useState<PdfSide | null>(null)
  const shown = visibleSides(panels, room, lastOpened)

  const hostRef = useRef<HTMLDivElement>(null)
  const pdf = usePdfDocumentViewer({
    hostRef,
    url: pdfFileUrl(path),
    initialPage: Math.max(1, initialPage ?? pref.page ?? 1),
    initialZoom: readPdfZoom(pref.zoom),
    initialLayout: pref.layout === 'single' ? 'single' : 'continuous',
    containerClass: styles.stage,
    overlayClass: styles.overlayHost,
    onExternalLink: openExternal
  })
  const doc = pdf.load.kind === 'ready' ? pdf.load.doc : null
  const { page, numPages, zoom, layout, goToPage: showPage, rememberPlace } = pdf

  const [tool, setTool] = useState<PdfTool | null>(null)
  const [annotations, setAnnotations] = useState<PdfAnnotation[]>([])
  const [annotationsLoaded, setAnnotationsLoaded] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(initialAnnotationId)
  const [pulseId, setPulseId] = useState<string | null>(null)
  const [scanHint, setScanHint] = useState(false)
  const [popover, setPopover] = useState<OpenPopover | null>(null)
  const [noteDialog, setNoteDialog] = useState<PdfSnippetPayload | null>(null)
  const [deckDialog, setDeckDialog] = useState<PdfSnippetPayload | null>(null)
  const highlightsForCard = useRef<string[]>([])
  const [searchOpen, setSearchOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const searchInputRef = useRef<HTMLInputElement>(null)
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

  useRevokedPreview(noteDialog)
  useRevokedPreview(deckDialog)

  useEffect(() => {
    let active = true
    const load = (): void => {
      window.api.pdfAnnotations(path).then(
        (list) => {
          if (!active) return
          setAnnotations((prev) => [...prev, ...list.filter((a) => !prev.some((known) => known.id === a.id))])
          setAnnotationsLoaded(true)
        },
        (e) => active && notify(errorMessage(e), 'error')
      )
    }
    load()
    const stop = onPdfsChanged(load)
    return () => {
      active = false
      stop()
    }
  }, [path, notify])

  useEffect(() => {
    if (!numPages) return
    const timer = setTimeout(() => updatePref({ page, zoom, layout }), VIEW_SAVE_DELAY)
    return () => clearTimeout(timer)
  }, [page, zoom, layout, numPages, updatePref])

  useEffect(() => {
    if (!pulseId) return
    const timer = setTimeout(() => setPulseId(null), PULSE_TIME)
    return () => clearTimeout(timer)
  }, [pulseId])

  useEffect(() => {
    if (!scanHint) return
    const timer = setTimeout(() => setScanHint(false), SCAN_HINT_TIME)
    return () => clearTimeout(timer)
  }, [scanHint])

  const revealAnnotation = useCallback(
    (id: string, pageNumber: number) => {
      showPage(pageNumber)
      setSelectedId(id)
      setPulseId(id)
      requestAnimationFrame(() =>
        hostRef.current?.querySelector(`[data-ann-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'center', behavior: scrollBehavior() })
      )
    },
    [showPage]
  )

  useEffect(() => {
    if (!numPages || !initialPage) return
    if (!initialAnnotationId) showPage(initialPage)
    else if (annotationsLoaded) revealAnnotation(initialAnnotationId, initialPage)
  }, [initialPage, initialAnnotationId, openRequest, annotationsLoaded, numPages, showPage, revealAnnotation])

  const goToPage = (next: number): void => {
    setPopover(null)
    showPage(next)
  }

  const showSide = (side: PdfSide, open: boolean): void => {
    patchPanels({ [side]: open })
    if (open) setLastOpened(side)
  }
  const uncoverPage = (): void => {
    if (room === 'narrow') setLastOpened(null)
  }

  const openSearch = (): void => {
    setSearchOpen(true)
    searchInputRef.current?.focus()
    searchInputRef.current?.select()
  }
  const closeSearch = (): void => {
    setSearchOpen(false)
    pdf.closeFind()
  }

  const buildPayload = async ({ page: pageNumber, annotationId, quote, comment, rects }: Snippet): Promise<PdfSnippetPayload> => {
    const image = doc ? await renderPageImage(doc, pageNumber, cropAround(rects)).catch(() => null) : null
    return { pdfPath: path, page: pageNumber, annotationId, quote, comment, image }
  }

  const noteShown = shown.panel && panels.panelTab === 'note'
  const noteLabel = noteShown ? 'Insert into the open note' : 'Add to a note…'

  const sendToNote = async (snippet: Snippet): Promise<void> => {
    const payload = await buildPayload(snippet)
    if (noteShown && splitNoteRef.current) {
      try {
        if (await splitNoteRef.current.insertSnippet(payload)) {
          if (payload.image) URL.revokeObjectURL(payload.image.previewUrl)
          return
        }
      } catch (e) {
        notify(errorMessage(e), 'error')
      }
    }
    setNoteDialog(payload)
  }

  const sendToDeck = async (snippet: Snippet): Promise<void> => setDeckDialog(await buildPayload(snippet))

  const copySnippet = (snippet: Snippet): Promise<void> =>
    run(async () => {
      const { image, ...payload } = await buildPayload(snippet)
      await copyPdfSnippet({ ...payload, image: image ? { bytes: image.bytes, base64: image.base64 } : null })
      if (image) URL.revokeObjectURL(image.previewUrl)
      const label = pdfRefLabel(path, snippet.page)
      notify(image ? `Copied image & reference for ${label}. Paste it in any note or card.` : `Copied reference for ${label}`)
    })

  const createAnnotation = async (pageNumber: number, kind: PdfAnnotation['kind'], rects: PdfRect[], quote: string, color = panels.color): Promise<PdfAnnotation> => {
    const created = await window.api.addPdfAnnotation(path, { page: pageNumber, kind, color, rects, quote, comment: '' })
    setAnnotations((prev) => [...prev, created])
    return created
  }

  const persistAnnotation = (id: string, patch: AnnotationPatch): void => {
    void window.api.updatePdfAnnotation(path, id, patch).catch((e) => notify(errorMessage(e), 'error'))
  }

  const updateAnnotation = (id: string, patch: AnnotationPatch): void => {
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

  const removeAnnotation = async (id: string): Promise<void> => {
    clearTimeout(pendingComments.current.get(id)?.timer)
    pendingComments.current.delete(id)
    await window.api.deletePdfAnnotation(path, id)
    setAnnotations((prev) => prev.filter((a) => a.id !== id))
  }

  const deleteAnnotation = (ann: PdfAnnotation): void => {
    setPopover(null)
    void run(async () => {
      await removeAnnotation(ann.id)
      notify('Deleted the annotation', 'ok', async () => {
        await window.api.restorePdfAnnotation(path, ann)
        pdfsChanged()
      })
    })
  }

  const actionsFor = (ann: PdfAnnotation): AnnotationActions => ({
    onNote: () => {
      setPopover(null)
      void sendToNote(annotationSnippet(ann))
    },
    onCard: () => {
      setPopover(null)
      void sendToDeck(annotationSnippet(ann))
    },
    onCopy: () => {
      setPopover(null)
      void copySnippet(annotationSnippet(ann))
    },
    onColor: (color) => updateAnnotation(ann.id, { color }),
    onComment: (comment) => updateAnnotation(ann.id, { comment }),
    onDelete: () => deleteAnnotation(ann)
  })

  const openAnnotation = (ann: PdfAnnotation, anchor: PdfAnchor): void => {
    setSelectedId(ann.id)
    setPopover({ kind: 'annotation', id: ann.id, anchor })
  }

  const takeSelection = (): PdfTextSelection | null => {
    if (popover?.kind !== 'selection') return null
    setPopover(null)
    window.getSelection()?.removeAllRanges()
    return popover.selection
  }

  const highlight = async (selection: PdfTextSelection, color?: PdfAnnotationColor): Promise<PdfAnnotation[]> => {
    const made: PdfAnnotation[] = []
    for (const part of selection.parts) made.push(await createAnnotation(part.page, 'highlight', part.rects, part.quote, color))
    return made
  }

  const withSelection = (action: (selection: PdfTextSelection) => Promise<void>) => (): void => {
    const selection = takeSelection()
    if (selection) void run(() => action(selection))
  }

  const highlightIn = (color: PdfAnnotationColor): void =>
    withSelection(async (selection) => {
      patchPanels({ color })
      await highlight(selection, color)
    })()

  const commentOnSelection = withSelection(async (selection) => {
    const made = await highlight(selection)
    const ann = made.find((a) => a.page === selection.anchor.page)
    if (ann) openAnnotation(ann, selection.anchor)
  })

  const selectionToNote = withSelection(async (selection) => {
    const [first] = await highlight(selection)
    await sendToNote(selectionSnippet(selection, first.id))
  })

  const selectionToCard = withSelection(async (selection) => {
    const made = await highlight(selection)
    highlightsForCard.current = made.map((a) => a.id)
    await sendToDeck(selectionSnippet(selection, made[0].id))
  })

  const copySelection = withSelection((selection) => copySnippet(selectionSnippet(selection, null)))

  const chooseTool = (next: PdfTool | null): void => {
    setTool(next)
    setPopover(null)
    setScanHint(false)
    window.getSelection()?.removeAllRanges()
  }

  const marksByPage = useMemo(() => {
    const groups = new Map<number, PdfAnnotation[]>()
    for (const ann of annotations) groups.set(ann.page, [...(groups.get(ann.page) ?? []), ann])
    return groups
  }, [annotations])
  const markedPages = useMemo(() => new Set(marksByPage.keys()), [marksByPage])

  const readPointer = (e: MouseEvent, dragged: boolean): void => {
    const host = hostRef.current
    if (!host) return
    const selection = readTextSelection(window.getSelection(), host)
    if (selection) return setPopover({ kind: 'selection', selection })
    const target = e.target instanceof Element ? e.target : null
    const pageDiv = target?.closest('.page[data-page-number]')
    if (!pageDiv || target?.closest('a')) return setSelectedId(null)
    if (dragged && !tool && isImageOnly(pageDiv)) return setScanHint(true)
    const pageNumber = Number(pageDiv.getAttribute('data-page-number'))
    const hit = highlightAt(pageDiv, marksByPage.get(pageNumber) ?? [], e)
    if (hit) openAnnotation(hit, { page: pageNumber, rect: boundsOf(hit.rects), side: 'bottom' })
    else setSelectedId(null)
  }

  const watchPointer = (e: ReactPointerEvent): void => {
    if (e.button !== 0) return
    setScanHint(false)
    const { clientX, clientY } = e
    onPointerRelease((up) => setTimeout(() => readPointer(up, Math.hypot(up.clientX - clientX, up.clientY - clientY) > DRAG_DISTANCE)))
  }

  const focusAnnotation = (ann: PdfAnnotation): void => {
    rememberPlace(ann.page)
    revealAnnotation(ann.id, ann.page)
    uncoverPage()
  }

  useKeysOutsideDialogs((e) => {
    if (!inActivePane(hostRef.current)) return
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault()
      openSearch()
      return
    }
    if (typingTarget(e.target) || document.querySelector('[role="menu"]')) return
    if (e.key.startsWith('Arrow') && movesWithArrows(e.target)) return
    if (e.altKey && e.key === 'ArrowLeft' && pdf.backPage !== null) {
      e.preventDefault()
      pdf.goBack()
      return
    }
    if (e.key === 'Escape') {
      chooseTool(null)
      return
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return

    const stage = hostRef.current?.firstElementChild
    const scrollsSideways = stage ? stage.scrollWidth > stage.clientWidth : false
    const key = e.key.toLowerCase()
    if (e.key === 'ArrowRight' && !scrollsSideways) {
      e.preventDefault()
      goToPage(page + 1)
    } else if (e.key === 'ArrowLeft' && !scrollsSideways) {
      e.preventDefault()
      goToPage(page - 1)
    } else if (key === '+' || key === '=') pdf.zoomIn()
    else if (key === '-') pdf.zoomOut()
    else if (key === '0') pdf.setZoom('auto')
    else if (key === 'h') highlightIn(panels.color)
    else if (key === 'r') chooseTool(tool === 'region' ? null : 'region')
    else if (key === 'p') chooseTool(tool === 'note' ? null : 'note')
  })

  const openedAnnotation = popover?.kind === 'annotation' ? annotations.find((a) => a.id === popover.id) : undefined
  const popoverAnchor = popover?.kind === 'selection' ? popover.selection.anchor : popover?.anchor
  const popoverHost = pdf.pageHosts.find((h) => h.page === popoverAnchor?.page)?.host
  const popoverKey = JSON.stringify(popoverAnchor)
  const popoverPlace = popoverAnchor && popoverHost && { anchor: popoverAnchor, host: popoverHost, boundary: hostRef.current }

  return (
    <TooltipProvider delayDuration={400}>
      <div ref={viewerRef} className={styles.viewer}>
        <PdfToolbar
          page={page}
          numPages={numPages}
          scale={pdf.scale}
          zoom={zoom}
          layout={layout}
          tool={tool}
          searching={searchOpen}
          sidebarShown={shown.sidebar}
          panelShown={shown.panel}
          noteLabel={noteLabel}
          onSidebar={() => showSide('sidebar', !shown.sidebar)}
          onPanel={() => showSide('panel', !shown.panel)}
          onPage={goToPage}
          onZoom={pdf.setZoom}
          onZoomIn={pdf.zoomIn}
          onZoomOut={pdf.zoomOut}
          onLayout={pdf.setLayout}
          onTool={chooseTool}
          onSearch={searchOpen ? closeSearch : openSearch}
          onPageToNote={() => void sendToNote(pageSnippet(page))}
          onPageToCard={() => void sendToDeck(pageSnippet(page))}
          onCopyPage={() => void copySnippet(pageSnippet(page))}
          onShortcuts={() => setShortcutsOpen(true)}
        />

        <div className={styles.body}>
          {shown.sidebar && doc && (
            <PdfSidebar
              doc={doc}
              page={page}
              sections={pdf.sections}
              tab={panels.sidebarTab}
              floating={room === 'narrow'}
              markedPages={markedPages}
              onTab={(sidebarTab) => patchPanels({ sidebarTab })}
              onPage={(next) => {
                goToPage(next)
                uncoverPage()
              }}
              onSection={(section) => {
                pdf.openSection(section)
                uncoverPage()
              }}
            />
          )}

          <div className={styles.stageWrap}>
            <div ref={hostRef} className={styles.stageHost} onPointerDown={watchPointer} />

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

            {pdf.pageHosts.map(({ page: pageNumber, host }) =>
              createPortal(
                <PdfPageMarks
                  page={pageNumber}
                  tool={tool}
                  annotations={marksByPage.get(pageNumber) ?? []}
                  selectedId={selectedId}
                  pulseId={pulseId}
                  onSelect={openAnnotation}
                  onCreate={(kind, rect, anchor) => {
                    setTool(null)
                    void run(async () => openAnnotation(await createAnnotation(pageNumber, kind, [rect], ''), anchor))
                  }}
                />,
                host,
                String(pageNumber)
              )
            )}

            {tool && doc && (
              <div className={styles.toolHint} role="status">
                {tool === 'region' ? 'Drag a box over the page' : 'Click the page to drop a pin'}
                <kbd>Esc</kbd>
              </div>
            )}

            {scanHint && !tool && (
              <div className={`${styles.toolHint} ${styles.scanHint}`} role="status">
                This page is a picture without text
                <Button size="xs" onClick={() => chooseTool('region')}>
                  Mark a region
                </Button>
              </div>
            )}

            {searchOpen && <PdfFindBar inputRef={searchInputRef} result={pdf.find} onFind={pdf.findText} onClose={closeSearch} />}

            {pdf.backPage !== null && (
              <div className={styles.backPill}>
                <Button size="sm" variant="ghost" onClick={pdf.goBack}>
                  <Undo2Icon /> Back to page {pdf.backPage}
                </Button>
                <Button size="icon-xs" variant="ghost" aria-label="Stay here" onClick={pdf.forgetPlaces}>
                  <XIcon />
                </Button>
              </div>
            )}

            {popoverPlace && popover?.kind === 'selection' && (
              <SelectionPopover
                key={popoverKey}
                {...popoverPlace}
                color={panels.color}
                noteLabel={noteLabel}
                onHighlight={highlightIn}
                onComment={commentOnSelection}
                onNote={selectionToNote}
                onCard={selectionToCard}
                onCopy={copySelection}
                onClose={() => setPopover(null)}
              />
            )}
            {popoverPlace && openedAnnotation && (
              <AnnotationPopover
                key={popoverKey}
                {...popoverPlace}
                ann={openedAnnotation}
                noteLabel={noteLabel}
                actions={actionsFor(openedAnnotation)}
                onClose={() => setPopover(null)}
              />
            )}
          </div>

          {shown.panel && (
            <aside
              className={`${styles.panel} ${noteShown ? styles.panelWithNote : ''} ${room === 'narrow' ? styles.floatingSide : ''}`}
              aria-label="Annotations and note"
            >
              <Tabs
                value={panels.panelTab}
                onValueChange={(v) => patchPanels({ panelTab: v === 'note' ? 'note' : 'annotations' })}
                className={styles.sideTabs}
              >
                <TabsList className={styles.sideTabsList}>
                  <TabsTrigger value="annotations">
                    Annotations {annotations.length > 0 && <span className={styles.countBadge}>{annotations.length}</span>}
                  </TabsTrigger>
                  <TabsTrigger value="note">Note</TabsTrigger>
                </TabsList>
                <TabsContent value="annotations">
                  <PdfAnnotationList
                    annotations={annotations}
                    page={page}
                    selectedId={selectedId}
                    noteLabel={noteLabel}
                    actionsFor={actionsFor}
                    onFocus={focusAnnotation}
                    onPage={goToPage}
                  />
                </TabsContent>
                <TabsContent value="note">
                  <PdfSplitNote
                    ref={splitNoteRef}
                    pdfPath={path}
                    notePath={pref.notePath ?? null}
                    onSelectNote={selectNote}
                    onOpenFullNote={onOpenNote}
                    notify={notify}
                  />
                </TabsContent>
              </Tabs>
            </aside>
          )}
        </div>

        {shortcutsOpen && <PdfShortcuts onClose={() => setShortcutsOpen(false)} />}
        {noteDialog && (
          <SendToNoteDialog
            payload={noteDialog}
            defaultNotePath={pref.notePath ?? null}
            onSelectedNote={selectNote}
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
              const unused = highlightsForCard.current
              highlightsForCard.current = []
              setDeckDialog(null)
              void run(async () => {
                for (const id of unused) await removeAnnotation(id)
              })
            }}
            onAdded={() => {
              highlightsForCard.current = []
              onCardsChanged()
            }}
            notify={notify}
          />
        )}
      </div>
    </TooltipProvider>
  )
}

function useRoom(ref: { current: HTMLElement | null }): PdfRoom {
  const [room, setRoom] = useState<PdfRoom>('wide')
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const measure = (): void => setRoom(roomFor(element.clientWidth))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return room
}

function useRevokedPreview(payload: PdfSnippetPayload | null): void {
  useEffect(() => {
    const url = payload?.image?.previewUrl
    return () => {
      if (url) URL.revokeObjectURL(url)
    }
  }, [payload])
}
