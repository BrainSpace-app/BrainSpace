// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setActiveCarried, writeCarried, type CarriedItem } from '../dragItem'
import type { OpenPane } from '../splitView'
import { SplitView } from './SplitView'

let root: Root
let host: HTMLElement
const onOpenMain = vi.fn()

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  localStorage.clear()
  onOpenMain.mockReset()
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 1000, height: 600, right: 1000, bottom: 600, x: 0, y: 0, toJSON: () => ({}) })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  setActiveCarried(null)
  vi.restoreAllMocks()
})

function Harness({ initial = null }: { initial?: OpenPane | null }) {
  const [pane, setPane] = useState<OpenPane | null>(initial)
  return (
    <SplitView pane={pane} onChange={setPane} onOpenMain={onOpenMain} renderPage={(p) => <p>showing {p.path}</p>}>
      <main>the open page</main>
    </SplitView>
  )
}

const layout = (): HTMLElement => host.firstElementChild as HTMLElement

const fakeTransfer = (): DataTransfer =>
  ({ dropEffect: 'none', effectAllowed: 'all', types: [], getData: () => '', setData: () => {} }) as unknown as DataTransfer

function dragEvent(type: string, clientX: number): MouseEvent {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX })
  Object.defineProperty(event, 'dataTransfer', { value: fakeTransfer() })
  return event
}

const fire = (type: string, clientX: number, at: Element = host.querySelector('main')!): MouseEvent => {
  const event = dragEvent(type, clientX)
  act(() => void at.dispatchEvent(event))
  return event
}

const fromSidebar = (item: CarriedItem): void => writeCarried(fakeTransfer(), item, 'label', 'sidebar')

const dragOver = (item: CarriedItem, clientX: number): MouseEvent => {
  fromSidebar(item)
  return fire('dragover', clientX)
}

const drop = (item: CarriedItem, clientX: number): void => {
  fromSidebar(item)
  fire('drop', clientX)
}

const slides: CarriedItem = { kind: 'file', path: 'Bio/Slides.pdf' }
const lecture: CarriedItem = { kind: 'note', path: 'Bio/Lecture 3.md' }
const paneSection = (): HTMLElement | null => host.querySelector('section')

it('previews the half a note or PDF is dragged over and opens it there', () => {
  act(() => root.render(<Harness />))
  expect(paneSection()).toBeNull()

  dragOver(slides, 800)
  expect(layout().textContent).toContain('Open on the right')
  dragOver(slides, 200)
  expect(layout().textContent).toContain('Open on the left')

  drop(slides, 200)
  expect(layout().querySelector('[data-drop-preview]')).toBeNull()
  expect(paneSection()!.textContent).toContain('showing Bio/Slides.pdf')
  expect(paneSection()!.className).toMatch(/left/)
  expect(host.textContent).toContain('the open page')
})

it('replaces the pane on its half and opens in the main area on the other', () => {
  act(() => root.render(<Harness initial={{ page: 'pdf', path: 'Bio/Slides.pdf' }} />))

  dragOver(lecture, 300)
  expect(layout().textContent).toContain('Open here')
  drop(lecture, 300)
  expect(onOpenMain).toHaveBeenCalledWith({ page: 'note', path: 'Bio/Lecture 3.md' })

  dragOver(lecture, 800)
  expect(layout().textContent).toContain('Replace')
  drop(lecture, 800)
  expect(paneSection()!.textContent).toContain('showing Bio/Lecture 3.md')
})

it('moves the pane to the other side when its title bar is dropped there, and remembers it', () => {
  act(() => root.render(<Harness initial={{ page: 'pdf', path: 'Bio/Slides.pdf' }} />))
  const titleBar = host.querySelector('header')!
  fire('dragstart', 800, titleBar)

  expect(fire('dragover', 800).defaultPrevented).toBe(false)
  expect(layout().querySelector('[data-drop-preview]')).toBeNull()

  const over = fire('dragover', 200)
  expect(over.defaultPrevented).toBe(true)
  expect((over as MouseEvent & { dataTransfer: DataTransfer }).dataTransfer.dropEffect).toBe('move')
  expect(layout().textContent).toContain('Move here')
  fire('drop', 200)
  expect(paneSection()!.className).toMatch(/left/)
  expect(JSON.parse(localStorage.getItem('brainspace.splitLayout')!)).toMatchObject({ side: 'left' })
})

it('leaves drags that did not start in the sidebar to the page, such as a module in a space', () => {
  act(() => root.render(<Harness />))
  setActiveCarried(lecture)
  expect(fire('dragover', 800).defaultPrevented).toBe(false)
  expect(layout().querySelector('[data-drop-preview]')).toBeNull()
})

it('leaves the drops of the sidebar to a page that takes them itself, such as a space', () => {
  act(() => root.render(<SplitView pane={null} onChange={vi.fn()} onOpenMain={onOpenMain} renderPage={() => null}><main><div data-takes-drops><p>space</p></div></main></SplitView>))
  const inSpace = host.querySelector('p')!
  fromSidebar(lecture)
  const over = fire('dragover', 800, inSpace)
  expect(over.defaultPrevented).toBe(false)
  expect(layout().querySelector('[data-drop-preview]')).toBeNull()
  const dropped = fire('drop', 800, inSpace)
  expect(dropped.defaultPrevented).toBe(false)
  expect(paneSection()).toBeNull()
  expect(onOpenMain).not.toHaveBeenCalled()
})

it('gives the keys to the pane pressed last', () => {
  act(() => root.render(<Harness initial={{ page: 'note', path: 'Bio/Lecture 3.md' }} />))
  expect(layout().dataset.activePane).toBe('main')
  act(() => void paneSection()!.querySelector('p')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })))
  expect(layout().dataset.activePane).toBe('split')
  act(() => void host.querySelector('main')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })))
  expect(layout().dataset.activePane).toBe('main')
})

it('ignores what a pane cannot show', () => {
  act(() => root.render(<Harness />))
  dragOver({ kind: 'file', path: 'Bio/Slides.pptx' }, 800)
  dragOver({ kind: 'deck', id: 1 }, 800)
  expect(layout().querySelector('[data-drop-preview]')).toBeNull()
})

it('closes', () => {
  act(() => root.render(<Harness initial={{ page: 'note', path: 'Bio/Lecture 3.md' }} />))
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="Close split view"]')!.click())
  expect(paneSection()).toBeNull()
  expect(host.textContent).toContain('the open page')
})

it('keeps the half it previews while the pointer trembles on the line, and drops there', () => {
  act(() => root.render(<Harness />))
  dragOver(slides, 480)
  dragOver(slides, 515)
  expect(layout().querySelector('[data-drop-preview]')!.textContent).toBe('Open on the left')
  dragOver(slides, 560)
  expect(layout().querySelector('[data-drop-preview]')!.textContent).toBe('Open on the right')
  drop(slides, 485)
  expect(paneSection()!.className).not.toMatch(/left/)
})

it('does not render the open note again while something is dragged over it or it is resized', () => {
  const renderPage = vi.fn(() => <p>note</p>)
  const pane: OpenPane = { page: 'note', path: 'Bio/Lecture 3.md' }
  act(() => root.render(<SplitView pane={pane} onChange={vi.fn()} onOpenMain={onOpenMain} renderPage={renderPage}><main>page</main></SplitView>))
  renderPage.mockClear()
  dragOver(slides, 800)
  dragOver(slides, 200)
  act(() => void host.querySelector('[role="separator"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })))
  expect(renderPage).not.toHaveBeenCalled()
})
