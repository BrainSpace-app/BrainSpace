// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { NoteEntry } from '../../../shared/notes'
import { DEFAULT_SPACE_DEFAULTS, generateSpace } from '../../../shared/spaces'
import { SpacesPage } from './SpacesPage'

const notes: NoteEntry[] = [
  { kind: 'folder', path: 'Art', name: 'Art', children: [{ kind: 'note', path: 'Art/Colors.md', name: 'Colors' }] },
  { kind: 'folder', path: 'Spanish', name: 'Spanish', children: [] }
]

const space = generateSpace([], DEFAULT_SPACE_DEFAULTS)

let root: Root
let host: HTMLElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ;(window as unknown as { api: object }).api = {
    noteTree: () => Promise.resolve(notes),
    pdfList: () => Promise.resolve([{ path: 'Art/Guide.pdf', name: 'Guide.pdf' }]),
    noteFiles: () => Promise.resolve([{ path: 'Art/Text.txt', name: 'Text.txt' }, { path: 'Art/attachments/photo.png', name: 'photo.png' }])
  }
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
  act(() => root.render(<SpacesPage onStudy={vi.fn()} spaces={{ Art: space, Spanish: space }} onCreate={vi.fn()} decks={[]} favorites={['Spanish']} onOpen={onOpen} onFavorite={onFavorite} />))
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
  const links = [...host.querySelectorAll<HTMLButtonElement>('[aria-label^="Open space "]')]
  expect(links.map((link) => link.getAttribute('aria-label'))).toEqual(['Open space Spanish', 'Open space Art'])
  expect(host.textContent).toContain('1 note · 1 PDF · 1 file')
  act(() => links[0].click())
  expect(onOpen).toHaveBeenCalledWith('Spanish')
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="Star Art"]')!.click())
  expect(onFavorite).toHaveBeenCalledWith('Art', true)
  expect(onOpen).toHaveBeenCalledTimes(1)
})

it('combines the starred and folder filters with a search', async () => {
  const spaces = { 'Areas/Art': space, 'Areas/Spanish': space, 'Projects/Art': space }
  await act(async () => {
    root.render(
      <SpacesPage onStudy={vi.fn()} spaces={spaces} decks={[]} favorites={['Projects/Art']} onOpen={vi.fn()} onFavorite={vi.fn()} onCreate={vi.fn()} />
    )
    await Promise.resolve()
  })
  const filter = (text: string) => act(() => [...host.querySelectorAll('button')].find((button) => button.textContent === text)!.click())
  const results = () => [...host.querySelectorAll('[aria-label^="Open space "]')].map((link) => link.getAttribute('aria-label'))
  filter('Areas')
  expect(results()).toEqual(['Open space Areas/Art', 'Open space Areas/Spanish'])
  const input = host.querySelector('input')!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'ART')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(results()).toEqual(['Open space Areas/Art'])
  filter('Starred (1)')
  expect(results()).toEqual(['Open space Projects/Art'])
})

it('creates a first space by name', async () => {
  const onCreate = vi.fn().mockResolvedValue(undefined)
  act(() => root.render(<SpacesPage onStudy={vi.fn()} spaces={{}} decks={[]} favorites={[]} onOpen={vi.fn()} onFavorite={vi.fn()} onCreate={onCreate} />))
  act(() => [...host.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'New space')!.click())
  const input = document.querySelector<HTMLInputElement>('[aria-label="Space name"]')!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, ' Music ')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => {
    input.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await Promise.resolve()
  })
  expect(onCreate).toHaveBeenCalledWith('', 'Music')
})

it('creates a space in the filtered folder and keeps the dialog open after an error', async () => {
  const onCreate = vi.fn().mockRejectedValueOnce(new Error('A folder of that name exists')).mockResolvedValue(undefined)
  await act(async () => {
    root.render(<SpacesPage onStudy={vi.fn()} spaces={{ 'Areas/Art': space }} decks={[]} favorites={[]} onOpen={vi.fn()} onFavorite={vi.fn()} onCreate={onCreate} />)
    await Promise.resolve()
  })
  const button = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!
  act(() => button('Areas').click())
  act(() => button('New space').click())
  const input = document.querySelector<HTMLInputElement>('[aria-label="Space name"]')!
  const submit = async () => {
    await act(async () => {
      input.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      await Promise.resolve()
    })
  }
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Music')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await submit()
  expect(onCreate).toHaveBeenLastCalledWith('Areas', 'Music')
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('A folder of that name exists')
  await submit()
  expect(onCreate).toHaveBeenCalledTimes(2)
  expect(document.querySelector('[aria-label="Space name"]')).toBeNull()
})
