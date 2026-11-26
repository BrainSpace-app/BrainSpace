import type { PdfReference } from '../../shared/pdfs'

const CHANGED = 'brainspace:pdfs-changed'
const OPEN_REF = 'brainspace:open-pdf-ref'

export const pdfsChanged = (): void => void window.dispatchEvent(new Event(CHANGED))

export function onPdfsChanged(listener: () => void): () => void {
  window.addEventListener(CHANGED, listener)
  return () => window.removeEventListener(CHANGED, listener)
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
