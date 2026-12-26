import type { PdfReference } from '../../shared/pdfs'

const CHANGED = 'brainspace:pdfs-changed'
const OPEN_REF = 'brainspace:open-pdf-ref'

export const pdfsChanged = (paths: readonly string[] | null = null): void => void window.dispatchEvent(new CustomEvent(CHANGED, { detail: paths }))

export function onPdfsChanged(listener: (paths: readonly string[] | null) => void): () => void {
  const heard = (event: Event): void => listener((event as CustomEvent<readonly string[] | null>).detail)
  window.addEventListener(CHANGED, heard)
  return () => window.removeEventListener(CHANGED, heard)
}

export function openPdfReference(ref: PdfReference): void {
  window.dispatchEvent(new CustomEvent<PdfReference>(OPEN_REF, { detail: ref }))
}

export function onOpenPdfReference(listener: (ref: PdfReference) => void): () => void {
  const handler = (event: Event): void => {
    const detail = (event as CustomEvent<PdfReference>).detail
    if (detail) listener(detail)
  }
  window.addEventListener(OPEN_REF, handler)
  return () => window.removeEventListener(OPEN_REF, handler)
}
