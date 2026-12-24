import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { PdfRect } from '../../shared/pdfs'
import { clamp01 } from './pdfSelection'

const CROP_WIDTH = 1600
const CROP_PADDING = 0.015

export function cropAround(rects: PdfRect[]): PdfRect | null {
  if (rects.length === 0) return null
  const x = clamp01(Math.min(...rects.map((r) => r.x)) - CROP_PADDING)
  const y = clamp01(Math.min(...rects.map((r) => r.y)) - CROP_PADDING)
  const w = clamp01(Math.max(...rects.map((r) => r.x + r.w)) + CROP_PADDING) - x
  const h = clamp01(Math.max(...rects.map((r) => r.y + r.h)) + CROP_PADDING) - y
  return w > 0.01 && h > 0.01 ? { x, y, w, h } : null
}

export async function renderPageImage(
  doc: PDFDocumentProxy,
  pageNumber: number,
  rect: PdfRect | null
): Promise<{ base64: string; bytes: Uint8Array; previewUrl: string } | null> {
  const pdfPage = await doc.getPage(pageNumber)
  const base = pdfPage.getViewport({ scale: 1 })
  const viewport = pdfPage.getViewport({ scale: Math.min(4, CROP_WIDTH / base.width) })
  const page = document.createElement('canvas')
  page.width = Math.floor(viewport.width)
  page.height = Math.floor(viewport.height)
  await pdfPage.render({ canvas: page, viewport }).promise

  const sx = rect ? Math.floor(rect.x * page.width) : 0
  const sy = rect ? Math.floor(rect.y * page.height) : 0
  const cw = Math.max(1, rect ? Math.ceil(rect.w * page.width) : page.width)
  const ch = Math.max(1, rect ? Math.ceil(rect.h * page.height) : page.height)
  const out = document.createElement('canvas')
  out.width = cw
  out.height = ch
  const ctx = out.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(page, sx, sy, cw, ch, 0, 0, cw, ch)

  const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, 'image/png'))
  if (!blob) return null
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return { base64: btoa(binary), bytes, previewUrl: URL.createObjectURL(blob) }
}
