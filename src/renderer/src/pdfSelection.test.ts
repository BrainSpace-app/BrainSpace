// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isImageOnly, mergeLineRects, readTextSelection } from './pdfSelection'

describe('mergeLineRects', () => {
  it('joins the words of a line and keeps lines and columns apart', () => {
    const merged = mergeLineRects([
      { x: 0.1, y: 0.1, w: 0.2, h: 0.02 },
      { x: 0.31, y: 0.101, w: 0.1, h: 0.02 },
      { x: 0.1, y: 0.13, w: 0.3, h: 0.02 },
      { x: 0.6, y: 0.13, w: 0.3, h: 0.02 }
    ])
    expect(merged).toHaveLength(3)
    expect(merged[0].x).toBeCloseTo(0.1)
    expect(merged[0].w).toBeCloseTo(0.31)
  })
})

describe('readTextSelection', () => {
  let host: HTMLElement

  beforeEach(() => {
    host = document.createElement('div')
    host.innerHTML = [1, 2]
      .map((n) => `<div class="page" data-page-number="${n}"><div class="textLayer"><span>first ${n}</span><br><span>second ${n}</span></div><div data-pdf-overlay></div></div>`)
      .join('')
    document.body.append(host)
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 200))
    vi.spyOn(Range.prototype, 'getClientRects').mockReturnValue([new DOMRect(10, 20, 30, 10)] as unknown as DOMRectList)
  })

  afterEach(() => {
    host.remove()
    vi.restoreAllMocks()
  })

  const textOf = (page: number, line: number): Node => host.querySelectorAll('.page')[page - 1].querySelectorAll('span')[line].firstChild!

  it('gives every page of the selection its own text', () => {
    const selection = window.getSelection()!
    selection.setBaseAndExtent(textOf(1, 1), 0, textOf(2, 0), 5)
    const read = readTextSelection(selection, host)
    expect(read?.parts.map((p) => [p.page, p.quote])).toEqual([[1, 'second 1'], [2, 'first']])
    expect(read?.anchor).toMatchObject({ page: 2, side: 'bottom' })
  })

  it('joins the lines of a page', () => {
    const selection = window.getSelection()!
    selection.setBaseAndExtent(textOf(1, 0), 0, textOf(1, 1), 6)
    expect(readTextSelection(selection, host)?.parts[0].quote).toBe('first 1 second')
  })

  it('keeps the lines of sideways text apart', () => {
    vi.spyOn(Range.prototype, 'getClientRects')
      .mockReturnValueOnce([new DOMRect(20, 60, 1, 100)] as unknown as DOMRectList)
      .mockReturnValueOnce([new DOMRect(22, 20, 1, 140)] as unknown as DOMRectList)
    const selection = window.getSelection()!
    selection.setBaseAndExtent(textOf(1, 0), 2, textOf(1, 1), 6)
    expect(readTextSelection(selection, host)?.parts[0].rects).toEqual([
      { x: 0.2, y: 0.3, w: 0.01, h: 0.5 },
      { x: 0.22, y: 0.1, w: 0.01, h: 0.7 }
    ])
  })

  it('tells a scanned page from one with text and one still loading', () => {
    const [text, scan] = host.querySelectorAll('.page')
    expect(isImageOnly(text)).toBe(false)
    scan.querySelector('.textLayer')!.replaceChildren()
    expect(isImageOnly(scan)).toBe(true)
    scan.querySelector('.textLayer')!.remove()
    expect(isImageOnly(scan)).toBe(false)
  })

  it('has nothing to offer without a selection', () => {
    window.getSelection()!.removeAllRanges()
    expect(readTextSelection(window.getSelection(), host)).toBeNull()
  })
})
