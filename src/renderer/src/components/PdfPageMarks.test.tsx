// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PdfPageMarks, type PdfTool } from './PdfPageMarks'

let host: HTMLElement
let root: Root
const onCreate = vi.fn()

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 100))
  Element.prototype.setPointerCapture = vi.fn()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  onCreate.mockClear()
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const show = (tool: PdfTool | null): void =>
  act(() => root.render(<PdfPageMarks page={1} tool={tool} annotations={[]} selectedId={null} pulseId={null} onSelect={() => {}} onCreate={onCreate} />))

const point = (type: string, at: number): void =>
  act(() => void host.firstElementChild!.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: at, clientY: at, button: 0 })))

it('makes a region from a drag', () => {
  show('region')
  point('pointerdown', 10)
  point('pointermove', 50)
  point('pointerup', 50)
  expect(onCreate).toHaveBeenCalledWith('region', { x: 0.1, y: 0.1, w: 0.4, h: 0.4 }, expect.anything())
})

it('makes nothing when the tool is put away during the drag', () => {
  show('region')
  point('pointerdown', 10)
  point('pointermove', 50)
  show(null)
  point('pointerup', 50)
  expect(onCreate).not.toHaveBeenCalled()
})
