import { decodeEntities, escapeAttr } from './cardHtml'

export interface PdfFile {
  kind: 'pdf'
  path: string
  name: string
}

/** Normalized coordinates (0..1) relative to a page's width and height. */
export interface PdfRect {
  x: number
  y: number
  w: number
  h: number
}

export type PdfAnnotationColor = 'yellow' | 'green' | 'blue' | 'pink' | 'purple'

export type PdfAnnotationKind = 'highlight' | 'region' | 'note'

export interface PdfAnnotation {
  id: string
  /** 1-based page number. */
  page: number
  kind: PdfAnnotationKind
  color: PdfAnnotationColor
  rects: PdfRect[]
  quote: string
  comment: string
  createdAt: number
  updatedAt: number
}

const isText = (value: unknown): value is string => typeof value === 'string'
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** The annotations in a list from a file made elsewhere; those this version cannot show are left out. */
export function readPdfAnnotations(raw: unknown): PdfAnnotation[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((item: unknown): PdfAnnotation[] => {
    const { id, page, kind, color, rects, quote, comment, createdAt, updatedAt } = (item ?? {}) as Partial<PdfAnnotation>
    const known = (kind === 'highlight' || kind === 'region' || kind === 'note') && PDF_COLORS.some((c) => c.id === color)
    const whole = isText(id) && id !== '' && isText(quote) && isText(comment) && [page, createdAt, updatedAt].every(isNumber) && Array.isArray(rects)
    if (!known || !whole || !rects.every((r: Partial<PdfRect> | null) => [r?.x, r?.y, r?.w, r?.h].every(isNumber))) return []
    return [{ id, page: Math.max(1, Math.floor(page!)), kind, color: color!, rects: rects.map(({ x, y, w, h }) => ({ x, y, w, h })), quote, comment, createdAt: createdAt!, updatedAt: updatedAt! }]
  })
}

export interface PdfAnnotationInput {
  page: number
  kind: PdfAnnotationKind
  color: PdfAnnotationColor
  rects: PdfRect[]
  quote: string
  comment: string
}

export interface PdfAnnotationPatch {
  color?: PdfAnnotationColor
  quote?: string
  comment?: string
  rects?: PdfRect[]
}

export interface PdfMatch {
  path: string
  name: string
  page: number | null
  annotationId: string | null
  snippet: string
}

export interface PdfReference {
  path: string
  page: number
  annotationId: string | null
}

export const PDF_EXTENSION = '.pdf'

export const PDF_COLORS: { id: PdfAnnotationColor; label: string }[] = [
  { id: 'yellow', label: 'Yellow' },
  { id: 'green', label: 'Green' },
  { id: 'blue', label: 'Blue' },
  { id: 'pink', label: 'Pink' },
  { id: 'purple', label: 'Purple' }
]

export const isPdfPath = (path: string): boolean => path.toLowerCase().endsWith(PDF_EXTENSION)

export const pdfName = (fileName: string): string =>
  fileName.toLowerCase().endsWith(PDF_EXTENSION) ? fileName.slice(0, -PDF_EXTENSION.length) : fileName

export function formatPdfRef(path: string, page: number, annotationId?: string | null): string {
  const safePage = Math.max(1, Math.floor(page))
  const suffix = annotationId ? `#page=${safePage}&ann=${encodeURIComponent(annotationId)}` : `#page=${safePage}`
  return `pdf:${path}${suffix}`
}

export function parsePdfRef(raw: string): PdfReference | null {
  const trimmed = raw.trim()
  if (!trimmed.toLowerCase().startsWith('pdf:')) return null
  const body = trimmed.slice(4)
  const hashIndex = body.indexOf('#')
  const path = (hashIndex < 0 ? body : body.slice(0, hashIndex)).trim()
  if (!path) return null
  let page = 1
  let annotationId: string | null = null
  if (hashIndex >= 0) {
    const fragment = body.slice(hashIndex + 1)
    for (const part of fragment.split('&')) {
      const [key, value = ''] = part.split('=')
      if (key === 'page') {
        const parsed = Number.parseInt(value, 10)
        if (Number.isFinite(parsed) && parsed >= 1) page = parsed
      } else if (key === 'ann' && value) {
        try {
          annotationId = decodeURIComponent(value)
        } catch {
          annotationId = value
        }
      }
    }
  }
  return { path, page, annotationId }
}

export function pdfRefLabel(path: string, page: number): string {
  const name = pdfName(path.split('/').at(-1) ?? path)
  return `${name} · p. ${Math.max(1, Math.floor(page))}`
}

export function formatPdfWikiLink(path: string, page: number, annotationId?: string | null, label?: string): string {
  const ref = formatPdfRef(path, page, annotationId)
  const shown = (label?.trim() || pdfRefLabel(path, page)).replace(/[|\]]/g, '')
  return `[[${ref}|${shown}]]`
}

const PDF_WIKI_LINK = /(\[\[pdf:)([^[\]|#\n]+)((?:#[^[\]|\n]*)?(?:\|[^[\]\n]*)?\]\])/gi
// a Markdown link to a page, such as a crop that links to it: [![…](crop.png)](<pdf:Week 1.pdf#page=2>)
const PDF_MARKDOWN_LINK = /(\]\(<pdf:)([^#>\n]+)((?:#[^>\n]*)?>\))/gi

export function relinkPdfRefs(text: string, before: PdfFile[], moved: (path: string) => string): string {
  const relink = (link: string, start: string, target: string, rest: string): string => {
    const wanted = target.trim().toLowerCase()
    const file = before.find((f) => f.path.toLowerCase() === wanted || pdfName(f.path).toLowerCase() === wanted)
    if (!file) return link
    const to = moved(file.path)
    return to === file.path ? link : `${start}${to}${rest}`
  }
  return text.replace(PDF_WIKI_LINK, relink).replace(PDF_MARKDOWN_LINK, relink)
}

const PDF_REF_ATTR = /(\bdata-pdf-ref\s*=\s*)"([^"]*)"/gi

/** Points the `data-pdf-ref` chips in a card's HTML at where their PDFs are now. */
export function relinkPdfCardRefs(html: string, moved: (path: string) => string): string {
  return html.replace(PDF_REF_ATTR, (attr, prefix: string, value: string) => {
    const ref = parsePdfRef(decodeEntities(value))
    if (!ref) return attr
    const to = moved(ref.path)
    return to === ref.path ? attr : `${prefix}"${escapeAttr(formatPdfRef(to, ref.page, ref.annotationId))}"`
  })
}

const markdownImage = (address: string): string => (/\s/.test(address) ? `<${address}>` : address)

export interface PdfSnippet {
  path: string
  page: number
  annotationId: string | null
  /** Where the crop of the page was saved, or null without one. */
  image: string | null
  quote: string
  comment: string
}

/** A PDF snippet as Markdown: the crop itself links to its page, else a link follows the quote and the comment. */
export function pdfSnippetMarkdown({ path, page, annotationId, image, quote, comment }: PdfSnippet): string {
  const quoted = quote.trim() ? quote.trim().split('\n').map((line) => `> ${line}`).join('\n') : ''
  if (!image) return [quoted, comment.trim(), formatPdfWikiLink(path, page, annotationId)].filter(Boolean).join('\n\n')
  const alt = pdfRefLabel(path, page).replace(/[[\]]/g, '')
  return [`[![${alt}](${markdownImage(image)})](<${formatPdfRef(path, page, annotationId)}>)`, quoted, comment.trim()].filter(Boolean).join('\n\n')
}
