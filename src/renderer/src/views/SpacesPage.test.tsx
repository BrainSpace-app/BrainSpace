// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { NoteEntry } from '../../../shared/notes'
import { SpacesPage } from './SpacesPage'

const notes: NoteEntry[] = [
  { kind: 'folder', path: 'Art', name: 'Art', children: [{ kind: 'note', path: 'Art/Colors.md', name: 'Colors' }] },
  { kind: 'folder', path: 'Spanish', name: 'Spanish', children: [] }
]

let root: Root
let host: HTMLElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ;(window as unknown as { api: object }).api = { noteTree: () => Promise.resolve(notes) }
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

it('lists the spaces with the favorites first, opens one and stars one', async () => {
  const onOpen = vi.fn()
  const onFavorite = vi.fn()
  act(() => root.render(<SpacesPage spaces={['Art', 'Spanish']} decks={[]} favorites={['Spanish']} onOpen={onOpen} onFavorite={onFavorite} />))
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
  const titles = [...host.querySelectorAll('[role="button"]')].map((t) => t.textContent)
  expect(titles[0]).toContain('Spanish')
  expect(titles[1]).toContain('Art')
  expect(titles[1]).toContain('1 note')
  act(() => host.querySelector<HTMLElement>('[role="button"]')!.click())
  expect(onOpen).toHaveBeenCalledWith('Spanish')
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="Add Art to the favorites"]')!.click())
  expect(onFavorite).toHaveBeenCalledWith('Art', true)
  expect(onOpen).toHaveBeenCalledTimes(1)
})
