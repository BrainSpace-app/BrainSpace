import type { PDFDocumentProxy } from 'pdfjs-dist'

type OutlineItem = Awaited<ReturnType<PDFDocumentProxy['getOutline']>>[number]
type Destination = OutlineItem['dest']

export interface PdfSection {
  id: string
  title: string
  page: number | null
  dest: Destination
  url: string | null
  open: boolean
  items: PdfSection[]
}

async function destinationPage(doc: PDFDocumentProxy, dest: Destination): Promise<number | null> {
  const explicit: unknown = typeof dest === 'string' ? await doc.getDestination(dest) : dest
  const target: unknown = Array.isArray(explicit) ? explicit[0] : null
  if (typeof target === 'number') return target + 1
  if (!target || typeof target !== 'object') return null
  return (await doc.getPageIndex(target as Parameters<PDFDocumentProxy['getPageIndex']>[0])) + 1
}

const readSections = (doc: PDFDocumentProxy, items: OutlineItem[], parentId: string): Promise<PdfSection[]> =>
  Promise.all(
    items.map(async (item, index): Promise<PdfSection> => {
      const id = `${parentId}${index}`
      return {
        id,
        title: item.title.trim() || 'Untitled',
        page: await destinationPage(doc, item.dest).catch(() => null),
        dest: item.dest,
        url: item.url,
        open: (item.count ?? 0) > 0,
        items: await readSections(doc, item.items as OutlineItem[], `${id}.`)
      }
    })
  )

export async function loadSections(doc: PDFDocumentProxy): Promise<PdfSection[]> {
  const outline = (await doc.getOutline()) as OutlineItem[] | null
  return outline ? readSections(doc, outline, '') : []
}

export function currentSectionId(sections: PdfSection[], page: number): string | null {
  let current: { id: string; page: number } | null = null
  const beginsLater = (sectionPage: number): boolean => !current || sectionPage > current.page || (sectionPage === current.page && sectionPage < page)
  const visit = (section: PdfSection): void => {
    if (section.page !== null && section.page <= page && beginsLater(section.page)) current = { id: section.id, page: section.page }
    section.items.forEach(visit)
  }
  sections.forEach(visit)
  return (current as { id: string } | null)?.id ?? null
}

export const isInSection = (id: string | null, section: PdfSection): boolean => id === section.id || !!id?.startsWith(`${section.id}.`)
