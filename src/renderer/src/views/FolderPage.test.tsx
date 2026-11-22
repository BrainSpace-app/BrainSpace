// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DeckInfo } from '../../../shared/api'
import type { NoteEntry } from '../../../shared/notes'
import { FolderPage } from './FolderPage'

const deck = (id: number, name: string, parentId: number | null, folderPath: string | null): DeckInfo => ({
  id,
  name,
  parentId,
  folderPath,
  path: name,
  depth: parentId === null ? 0 : 1,
  showQuestionWithAnswer: true,
  icon: null,
  cover: null,
  description: '',
  dashboard: null,
  progress: { new: 0, learning: 0, young: 0, mature: 0, suspended: 0 },
  counts: { new: 3, learning: 0, review: 1 },
  total: 0
})

const notes: NoteEntry[] = [
  {
    kind: 'folder',
    path: 'Spanish',
    name: 'Spanish',
    children: [
      { kind: 'folder', path: 'Spanish/Week 1', name: 'Week 1', children: [{ kind: 'note', path: 'Spanish/Week 1/Verbs.md', name: 'Verbs' }] },
      { kind: 'note', path: 'Spanish/Nouns.md', name: 'Nouns' }
    ]
  }
]
const decks = [deck(1, 'Grammar', null, 'Spanish'), deck(2, 'Tenses', 1, null)]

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

const show = async (path: string, handlers = { onOpenDeck: vi.fn(), onOpenNote: vi.fn(), onOpenFolder: vi.fn() }) => {
  act(() => root.render(<FolderPage decks={decks} path={path} {...handlers} />))
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
  return handlers
}

const lines = (): string[] => [...host.querySelectorAll('[role="treeitem"]')].map((el) => el.querySelector('[class*="name"]')?.textContent ?? '')

it('lists everything in the folder as one tree, and says how much there is', async () => {
  await show('Spanish')
  expect(host.querySelector('h1')?.textContent).toContain('Spanish')
  expect(host.textContent).toContain('2 decks · 2 notes · 1 folder')
  expect(lines()).toEqual(['Grammar', 'Tenses', 'Week 1', 'Verbs', 'Nouns'])
})

it('opens a deck, a note or a folder from its line', async () => {
  const handlers = await show('Spanish')
  const line = (name: string): HTMLElement => [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((el) => el.textContent?.includes(name))!
  act(() => line('Tenses').click())
  act(() => line('Nouns').click())
  act(() => line('Week 1').click())
  expect(handlers.onOpenDeck).toHaveBeenCalledWith(2)
  expect(handlers.onOpenNote).toHaveBeenCalledWith('Spanish/Nouns.md')
  expect(handlers.onOpenFolder).toHaveBeenCalledWith('Spanish/Week 1')
})

it('says so when the folder is gone', async () => {
  await show('Gone')
  expect(host.textContent).toContain('This folder does not exist any more.')
})

it('shows the numbers of all the decks in it', async () => {
  await show('Spanish')
  const stats = host.querySelector('[aria-label="Statistics"]')!
  const tiles = [...stats.querySelectorAll('.tile')].map((t) => [t.querySelector('.tile-label')?.textContent, t.querySelector('.tile-value')?.textContent])
  expect(tiles).toEqual([
    ['Decks', '2'],
    ['Cards', '0'],
    ['Due today', '4'],
    ['Known', '0%']
  ])
})

it('shows no statistics for a folder without decks', async () => {
  await show('Spanish/Week 1')
  expect(host.querySelector('[aria-label="Statistics"]')).toBeNull()
})
