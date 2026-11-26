import { formatPdfRef, formatPdfWikiLink, pdfRefLabel, pdfSnippetMarkdown } from '../../shared/pdfs'

export interface PdfClipboardSnippet {
  pdfPath: string
  page: number
  annotationId: string | null
  label: string
  ref: string
  wikiLink: string
  quote: string
  comment: string
  plainText: string
  image: { bytes: Uint8Array; base64: string } | null
}

let current: PdfClipboardSnippet | null = null

export const formatSnippetPlainText = (quote: string, comment: string, wikiLink: string): string =>
  pdfSnippetMarkdown({ image: null, quote, comment, link: wikiLink })

export async function copyPdfSnippet(input: {
  pdfPath: string
  page: number
  annotationId: string | null
  quote: string
  comment: string
  image?: { bytes: Uint8Array; base64: string } | null
}): Promise<PdfClipboardSnippet> {
  const label = pdfRefLabel(input.pdfPath, input.page)
  const ref = formatPdfRef(input.pdfPath, input.page, input.annotationId)
  const wikiLink = formatPdfWikiLink(input.pdfPath, input.page, input.annotationId, label)
  const plainText = formatSnippetPlainText(input.quote, input.comment, wikiLink)

  const snippet: PdfClipboardSnippet = {
    pdfPath: input.pdfPath,
    page: input.page,
    annotationId: input.annotationId,
    label,
    ref,
    wikiLink,
    quote: input.quote,
    comment: input.comment,
    plainText,
    image: input.image ?? null
  }
  current = snippet

  await window.api.copyText(plainText)

  // Also offer PNG + text to the browser clipboard when supported (useful when pasting into other apps)
  if (snippet.image && typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      const pngBlob = new Blob([new Uint8Array(snippet.image.bytes)], { type: 'image/png' })
      const textBlob = new Blob([plainText], { type: 'text/plain' })
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob, 'text/plain': textBlob })])
    } catch {
      // Electrobun webview may restrict navigator.clipboard; window.api.copyText + in-app match still work
    }
  }

  return snippet
}

export function matchPdfClipboard(pastedText: string): PdfClipboardSnippet | null {
  if (!current) return null
  const trimmed = pastedText.trim()
  if (!trimmed) return null
  if (trimmed === current.plainText.trim() || trimmed === current.wikiLink) return current
  return null
}

export function clearPdfClipboard(): void {
  current = null
}
