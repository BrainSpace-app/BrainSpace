// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { SplitPane } from '../splitView'
import { SplitView } from './SplitView'

let root: Root
let host: HTMLElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ;(window as unknown as { api: object }).api = {
    noteTree: () => Promise.resolve([{ kind: 'folder', path: 'Biology', name: 'Biology', children: [{ kind: 'note', path: 'Biology/Lecture 3.md', name: 'Lecture 3' }] }]),
    pdfList: () => Promise.resolve([{ kind: 'pdf', path: 'Biology/Cells.pdf', name: 'Cells.pdf' }])
  }
  localStorage.clear()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

function Harness() {
  const [pane, setPane] = useState<SplitPane | null>({ page: 'choose' })
  return (
    <SplitView pane={pane} onChange={setPane} onClose={() => setPane(null)} renderPage={(p) => <p>showing {p.page} {p.path}</p>}>
      <main>the open page</main>
    </SplitView>
  )
}

const settle = async (change: () => void): Promise<void> => {
  await act(async () => {
    change()
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

const renderHarness = (): Promise<void> => settle(() => root.render(<Harness />))

const button = (name: string): HTMLButtonElement =>
  [...host.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === name || b.textContent?.includes(name))!

it('lists the notes and PDFs and opens the one picked beside the page', async () => {
  await renderHarness()
  expect(host.textContent).toContain('the open page')
  expect(host.textContent).toContain('Cells')
  expect(host.textContent).toContain('Lecture 3')

  act(() => button('Cells').click())
  expect(host.textContent).toContain('showing pdf Biology/Cells.pdf')
  expect(host.textContent).toContain('the open page')

  await settle(() => button('Open something else').click())
  act(() => button('Lecture 3').click())
  expect(host.textContent).toContain('showing note Biology/Lecture 3.md')
})

it('filters the list by what is typed', async () => {
  await renderHarness()
  const input = host.querySelector('input')!
  act(() => {
    Reflect.set(Object.getPrototypeOf(input) as object, 'value', 'lecture', input)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(host.textContent).toContain('Lecture 3')
  expect(host.textContent).not.toContain('Cells')
})

it('swaps sides, remembers it, and closes', async () => {
  await renderHarness()
  act(() => button('Swap sides').click())
  expect(JSON.parse(localStorage.getItem('brainspace.splitLayout')!)).toMatchObject({ side: 'left' })

  act(() => button('Close split view').click())
  expect(host.querySelector('[aria-label="Split view"]')).toBeNull()
  expect(host.textContent).toContain('the open page')
})
