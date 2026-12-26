import { useEffect, useMemo, useRef, useState } from 'react'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import { ChevronRightIcon, ExternalLinkIcon } from 'lucide-react'
import { currentSectionId, isInSection, type PdfSection } from '../pdfOutline'
import type { PdfSidebarTab } from '../pdfPanels'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './shadcn/tabs'
import styles from '../css/PdfViewer.module.css'

export function PdfSidebar({
  doc,
  page,
  sections,
  tab,
  floating,
  markedPages,
  onTab,
  onPage,
  onSection
}: {
  doc: PDFDocumentProxy
  page: number
  sections: PdfSection[]
  tab: PdfSidebarTab
  floating: boolean
  markedPages: ReadonlySet<number>
  onTab: (tab: PdfSidebarTab) => void
  onPage: (page: number) => void
  onSection: (section: PdfSection) => void
}) {
  const pages = (
    <div className={styles.thumbs}>
      {Array.from({ length: doc.numPages }, (_, i) => i + 1).map((n) => (
        <PageThumb key={n} doc={doc} pageNumber={n} active={n === page} hasAnnotations={markedPages.has(n)} onClick={() => onPage(n)} />
      ))}
    </div>
  )
  return (
    <aside
      className={`${styles.sidebar} ${sections.length > 0 ? styles.sidebarWithContents : ''} ${floating ? styles.floatingSide : ''}`}
      aria-label="Pages and contents"
    >
      {sections.length === 0 ? (
        pages
      ) : (
        <Tabs value={tab} onValueChange={(v) => onTab(v === 'contents' ? 'contents' : 'pages')} className={styles.sideTabs}>
          <TabsList className={styles.sideTabsList}>
            <TabsTrigger value="pages">Pages</TabsTrigger>
            <TabsTrigger value="contents">Contents</TabsTrigger>
          </TabsList>
          <TabsContent value="pages">{pages}</TabsContent>
          <TabsContent value="contents">
            <Contents sections={sections} page={page} onSection={onSection} />
          </TabsContent>
        </Tabs>
      )}
    </aside>
  )
}

function Contents({ sections, page, onSection }: { sections: PdfSection[]; page: number; onSection: (section: PdfSection) => void }) {
  const currentId = useMemo(() => currentSectionId(sections, page), [sections, page])
  return (
    <ul className={styles.contents}>
      {sections.map((section) => (
        <ContentsItem key={section.id} section={section} currentId={currentId} onSection={onSection} />
      ))}
    </ul>
  )
}

function ContentsItem({ section, currentId, onSection }: { section: PdfSection; currentId: string | null; onSection: (section: PdfSection) => void }) {
  const [open, setOpen] = useState(section.open)
  const rowRef = useRef<HTMLDivElement>(null)
  const hasItems = section.items.length > 0
  const current = section.id === currentId || (!open && isInSection(currentId, section))

  useEffect(() => {
    if (current) rowRef.current?.scrollIntoView({ block: 'nearest' })
  }, [current])

  return (
    <li>
      <div ref={rowRef} className={`${styles.contentsRow} ${current ? styles.contentsCurrent : ''}`}>
        {hasItems ? (
          <button
            type="button"
            data-slot="contents-toggle"
            aria-expanded={open}
            aria-label={`${open ? 'Collapse' : 'Expand'} ${section.title}`}
            className={styles.contentsToggle}
            onClick={() => setOpen((v) => !v)}
          >
            <ChevronRightIcon />
          </button>
        ) : (
          <span className={styles.contentsIndent} />
        )}
        <button
          type="button"
          data-slot="contents-link"
          aria-current={current ? 'location' : undefined}
          title={section.title}
          disabled={!section.dest && !section.url}
          className={styles.contentsLink}
          onClick={() => onSection(section)}
        >
          <span className={styles.contentsTitle}>{section.title}</span>
          {section.url ? <ExternalLinkIcon className={styles.contentsExternal} /> : <span className={styles.contentsPage}>{section.page}</span>}
        </button>
      </div>
      {hasItems && open && (
        <ul className={styles.contentsChildren}>
          {section.items.map((item) => (
            <ContentsItem key={item.id} section={item} currentId={currentId} onSection={onSection} />
          ))}
        </ul>
      )}
    </li>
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
