import type { PdfRect } from '../../shared/pdfs'
import { flowingText } from './pdfQuote'

export interface PdfAnchor {
  page: number
  rect: PdfRect
  side: 'top' | 'bottom'
}

export interface SelectedPart {
  page: number
  quote: string
  rects: PdfRect[]
}

export interface PdfTextSelection {
  parts: SelectedPart[]
  anchor: PdfAnchor
}

export const clamp01 = (n: number): number => Math.min(1, Math.max(0, n))

function relativeRect(r: DOMRect, box: DOMRect): PdfRect {
  return {
    x: clamp01((r.left - box.left) / box.width),
    y: clamp01((r.top - box.top) / box.height),
    w: clamp01(r.width / box.width),
    h: clamp01(r.height / box.height)
  }
}

export function boundsOf(rects: PdfRect[]): PdfRect {
  const x = Math.min(...rects.map((r) => r.x))
  const y = Math.min(...rects.map((r) => r.y))
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y }
}

const WORD_GAP = 0.02
const SAME_LINE = 0.6

function joinedOnLine(a: PdfRect, b: PdfRect): PdfRect | null {
  const overlap = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  const gap = Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w)
  if (overlap < SAME_LINE * Math.min(a.h, b.h) || gap > WORD_GAP) return null
  return boundsOf([a, b])
}

export function mergeLineRects(rects: PdfRect[]): PdfRect[] {
  const lines: PdfRect[] = []
  for (const rect of rects) {
    const last = lines.at(-1)
    const joined = last && joinedOnLine(last, rect)
    if (joined) lines[lines.length - 1] = joined
    else lines.push(rect)
  }
  return lines
}

function selectedPart(range: Range, page: Element): SelectedPart | null {
  const textLayer = page.querySelector('.textLayer')
  const box = page.querySelector('[data-pdf-overlay]')?.getBoundingClientRect()
  if (!textLayer || !box?.width || !box.height) return null
  const lines: PdfRect[][] = [[]]
  let quote = ''
  const walker = document.createTreeWalker(textLayer, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) continue
    if (node.nodeName === 'BR') {
      quote += '\n'
      lines.push([])
    }
    if (node.nodeType !== Node.TEXT_NODE) continue
    const part = document.createRange()
    part.selectNodeContents(node)
    if (node === range.startContainer) part.setStart(node, range.startOffset)
    if (node === range.endContainer) part.setEnd(node, range.endOffset)
    quote += part.toString()
    for (const r of part.getClientRects()) {
      if (r.width >= 1 && r.height >= 1) lines.at(-1)?.push(relativeRect(r, box))
    }
  }
  const text = flowingText(quote)
  const rects = lines.flatMap(mergeLineRects)
  return rects.length > 0 && text ? { page: Number(page.getAttribute('data-page-number')), quote: text, rects } : null
}

export const isImageOnly = (page: Element): boolean => page.querySelector('.textLayer')?.textContent?.trim() === ''

export function readTextSelection(selection: Selection | null, host: Element): PdfTextSelection | null {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0)
  const parts = [...host.querySelectorAll('.page[data-page-number]')].flatMap((page) => (range.intersectsNode(page) ? (selectedPart(range, page) ?? []) : []))
  const [first] = parts
  const last = parts.at(-1)
  if (!first || !last) return null
  const backward = selection.focusNode === range.startContainer && selection.focusOffset === range.startOffset
  return {
    parts,
    anchor: backward ? { page: first.page, rect: first.rects[0], side: 'top' } : { page: last.page, rect: last.rects.at(-1)!, side: 'bottom' }
  }
}
