// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PdfAnnotation } from '../../../shared/pdfs'
import { pdfsChanged } from '../pdfSession'
import { loadSettings } from '../settings'
import { PdfViewer } from './PdfViewer'

const { pageHost } = vi.hoisted(() => ({ pageHost: { current: null as HTMLElement | null } }))
vi.mock('../pdfDocumentViewer', () => ({
  readPdfZoom: () => 'auto',
  usePdfDocumentViewer: () => ({
    load: { kind: 'loading' },
    page: 1,
    numPages: 0,
    zoom: 'auto',
    layout: 'continuous',
    scale: 1,
    sections: [],
    pageHosts: [{ page: 1, host: pageHost.current! }],
    backPage: null,
    find: null,
    goToPage: () => {},
    rememberPlace: () => {}
  })
}))

const PATH = 'Course/Slides.pdf'
const pin = (id: string, comment: string): PdfAnnotation => ({ id, page: 1, kind: 'note', color: 'yellow', rects: [{ x: 0.2, y: 0.2, w: 0, h: 0 }], quote: '', comment, createdAt: 1, updatedAt: 1 })

const notify = vi.fn()
let disk: PdfAnnotation[]
let root: Root
let host: HTMLElement
const settle = (ms = 20): Promise<void> => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)))
const pins = (): Element[] => [...pageHost.current!.querySelectorAll('[data-ann-id]')]
const editor = (): HTMLTextAreaElement | null => document.querySelector('[aria-label="Annotation"] textarea')
const arrive = async (list: PdfAnnotation[]): Promise<void> => {
  disk = list
  pdfsChanged([PATH])
  await settle()
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  disk = [pin('a', 'one')]
  const known: Record<string, unknown> = {
    settings: () => Promise.resolve({}),
    pdfAnnotations: () => Promise.resolve(structuredClone(disk)),
    updatePdfAnnotation: (_path: string, id: string, patch: object) => {
      disk = disk.map((a) => (a.id === id ? { ...a, ...patch } : a))
      return Promise.resolve()
    }
  }
  window.api = new Proxy(known, {
    get: (target, name: string) => target[name] ?? (name.startsWith('on') ? () => () => {} : () => Promise.resolve(null))
  }) as unknown as typeof window.api
  await loadSettings()
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 100))
  pageHost.current = document.body.appendChild(document.createElement('div'))
  pageHost.current.dataset.pdfOverlay = ''
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  act(() => root.render(<PdfViewer path={PATH} decks={[]} onOpenNote={() => {}} onCardsChanged={() => {}} notify={notify} />))
  await settle()
})
afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('shows marks of others while the PDF is open, and leaves the comment being typed alone', async () => {
  expect(pins()).toHaveLength(1)
  await arrive([pin('a', 'one'), pin('b', 'Test')])
  expect(pins()).toHaveLength(2)

  act(() => (pins()[0] as HTMLElement).click())
  await settle()
  const field = editor()!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'one and more')
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await arrive([pin('b', 'Test 2'), pin('a', 'one'), pin('c', 'new')])
  expect(editor()).toBe(field)
  expect(field.value).toBe('one and more')
  expect(pins().map((one) => one.getAttribute('title')).sort()).toEqual(['Test 2', 'new', 'one and more'])
  await settle(450)
  expect(disk.map(({ comment }) => comment)).toEqual(['Test 2', 'one and more', 'new'])
  await arrive([])
  expect(editor()).toBe(field)
  expect(pins()).toHaveLength(1)
  expect(notify).not.toHaveBeenCalled()
})
