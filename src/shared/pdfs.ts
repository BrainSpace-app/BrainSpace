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

const PDF_WIKI_LINK = /\[\[pdf:([^[\]|#\n]+)((?:#[^[\]|\n]*)?(?:\|[^[\]\n]*)?)\]\]/gi

export function relinkPdfRefs(text: string, before: PdfFile[], moved: (path: string) => string): string {
  return text.replace(PDF_WIKI_LINK, (link, target: string, rest: string) => {
    const wanted = target.trim().toLowerCase()
    const file = before.find((f) => f.path.toLowerCase() === wanted || pdfName(f.path).toLowerCase() === wanted)
    if (!file) return link
    const to = moved(file.path)
    if (to === file.path) return link
    return `[[pdf:${to}${rest}]]`
  })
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

const markdownImage = (address: string): string => `![](${/\s/.test(address) ? `<${address}>` : address})`

/** A PDF snippet as Markdown: the page's crop with its link right below it as one block, then the quote and the comment. */
export function pdfSnippetMarkdown({ image, quote, comment, link }: { image: string | null; quote: string; comment: string; link: string }): string {
  const quoted = quote.trim() ? quote.trim().split('\n').map((line) => `> ${line}`).join('\n') : ''
  const parts = image ? [`${markdownImage(image)}\n${link}`, quoted, comment.trim()] : [quoted, comment.trim(), link]
  return parts.filter(Boolean).join('\n\n')
}
