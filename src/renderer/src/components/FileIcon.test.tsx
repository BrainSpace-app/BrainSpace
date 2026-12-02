// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FileIcon } from './FileIcon'

let root: Root
let host: HTMLElement
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

it('asks once for the icon of each kind of file, and draws its own where the system gives none', async () => {
  const noteFileIcons = vi.fn((paths: string[]) => Promise.resolve(Object.fromEntries(paths.filter((p) => p.endsWith('.pdf')).map((p) => [p, 'data:image/png;base64,AAAA']))))
  ;(window as unknown as { api: object }).api = { noteFileIcons }
  act(() =>
    root.render(
      <>
        <FileIcon path="Course/a.pdf" />
        <FileIcon path="Course/b.PDF" />
        <FileIcon path="Course/Makefile" />
      </>
    )
  )
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)))
  expect(noteFileIcons).toHaveBeenCalledTimes(1)
  expect(noteFileIcons.mock.calls[0][0]).toEqual(['Course/a.pdf', 'Course/Makefile'])
  expect([...host.querySelectorAll('img')].map((img) => img.getAttribute('src'))).toEqual(['data:image/png;base64,AAAA', 'data:image/png;base64,AAAA'])
  expect(host.querySelectorAll('svg')).toHaveLength(1)

  act(() => root.render(<FileIcon path="Other/c.pdf" />))
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)))
  expect(noteFileIcons).toHaveBeenCalledTimes(1)
  expect(host.querySelector('img')).not.toBeNull()
})
