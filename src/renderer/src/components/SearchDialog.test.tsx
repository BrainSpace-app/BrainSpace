// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { CardRecord, DeckInfo } from '../../../shared/api'
import type { NoteEntry } from '../../../shared/notes'
import { SearchDialog } from './SearchDialog'

const deck = (id: number, name: string): DeckInfo => ({
  id,
  name,
  parentId: null,
  path: name,
  depth: 0,
  showQuestionWithAnswer: true,
  icon: null,
  cover: null,
  description: '',
  dashboard: null,
  progress: { new: 0, learning: 0, young: 0, mature: 0, suspended: 0 },
  counts: { new: 0, learning: 0, review: 0 },
  total: 0
})

const card = (id: number): CardRecord => ({
  id,
  front: `verb ${id}`,
  back: 'answer',
  variants: [],
  deckId: 1,
  deckName: 'Spanish',
  tags: '',
  suspended: false,
  bookmarked: false,
  kind: 'new',
  due: 0,
  reps: 0,
  lapses: 0
})

const notes: NoteEntry[] = [
  {
    kind: 'folder',
    path: 'Spanish',
    name: 'Spanish',
    children: [
      { kind: 'folder', path: 'Spanish/Verbs', name: 'Verbs', children: [] },
      { kind: 'folder', path: 'Spanish/Adverbs', name: 'Adverbs', children: [] }
    ]
  }
]

const opened = {
  onOpenDeck: vi.fn(),
  onOpenFolder: vi.fn(),
  onOpenNote: vi.fn(),
  onOpenPdf: vi.fn(),
  onOpenCard: vi.fn(),
  onSpaces: vi.fn(),
  onGraph: vi.fn(),
  onCalendar: vi.fn()
}
const notify = vi.fn()
const searchCards = vi.fn((_query: string) => Promise.resolve([] as CardRecord[]))
let root: Root
let host: HTMLElement
let opener: HTMLButtonElement

function Harness() {
  const [open, setOpen] = useState(true)
  return open ? (
    <SearchDialog
      decks={[deck(1, 'Biology'), deck(2, 'Chemistry')]}
      spaceFolders={new Set(['Spanish/Verbs'])}
      onClose={() => setOpen(false)}
      notify={notify}
      {...opened}
    />
  ) : null
}

const input = (): HTMLInputElement => document.querySelector<HTMLInputElement>('[data-slot="command-input"]')!
const headings = (): (string | null)[] => [...document.querySelectorAll('[cmdk-group-heading]')].map((el) => el.textContent)
const selected = (): string | null | undefined => document.querySelector('[cmdk-item][data-selected="true"]')?.textContent
const settle = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const press = async (key: string): Promise<void> => {
  act(() => void input().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))
  await settle(10)
}
const type = async (text: string, wait = 300): Promise<void> => {
  act(() => {
    Reflect.set(Object.getPrototypeOf(input()) as object, 'value', text, input())
    input().dispatchEvent(new Event('input', { bubbles: true }))
  })
  await settle(wait)
}

beforeEach(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  vi.clearAllMocks()
  searchCards.mockImplementation(() => Promise.resolve([]))
  ;(window as unknown as { api: object }).api = {
    recentDecks: () => Promise.resolve([2]),
    noteTree: () => Promise.resolve(notes),
    searchNotes: (query: string) => Promise.resolve(query === 'verb' ? [{ path: 'Spanish/Ser.md', name: 'Ser', line: 4, snippet: 'an **irregular** verb, see [[Estar]]' }] : []),
    searchPdfs: () => Promise.resolve([]),
    searchCards
  }
  host = document.createElement('div')
  opener = document.createElement('button')
  document.body.append(opener, host)
  opener.focus()
  root = createRoot(host)
  act(() => root.render(<Harness />))
  await settle(10)
})

afterEach(() => {
  act(() => root.unmount())
  vi.useRealTimers()
  host.remove()
  opener.remove()
})

it('starts with the decks studied last and the pages', () => {
  expect(headings()).toEqual(['Recent decks', 'Go to'])
  expect(selected()).toBe('Chemistry')
})

it('lists spaces apart from folders, and opens the selected one with Enter', async () => {
  await type('verbs')
  expect(headings()).toEqual(['Spaces', 'Folders'])
  await press('ArrowDown')
  await press('Enter')
  expect(opened.onOpenFolder).toHaveBeenCalledExactlyOnceWith('Spanish/Adverbs')
  expect(input()).toBeNull()
})

it('opens a note at the line that was found', async () => {
  await type('verb')
  expect(headings()).toContain('Notes')
  const note = [...document.querySelectorAll<HTMLElement>('[cmdk-item]')].find((el) => el.textContent?.startsWith('Ser'))!
  act(() => note.click())
  await settle(10)
  expect(opened.onOpenNote).toHaveBeenCalledExactlyOnceWith('Spanish/Ser.md', 4)
})

it('says when more cards match than it lists', async () => {
  searchCards.mockImplementation(() => Promise.resolve(Array.from({ length: 13 }, (_, i) => card(i + 1))))
  await type('verb')
  expect(document.body.textContent).toContain('verb 12')
  expect(document.body.textContent).not.toContain('verb 13')
  expect(document.body.textContent).toContain('More cards match')
})

it('says that nothing was found only once the search is done', async () => {
  await type('xyz', 50)
  expect(document.body.textContent).not.toContain('No results')
  await settle(300)
  expect(document.body.textContent).toContain('No results for “xyz”')
})

it('ignores the results of a search that was replaced', async () => {
  let answerFirst: (cards: CardRecord[]) => void = () => {}
  searchCards.mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)))
  await type('first')
  await type('second')
  answerFirst([card(1)])
  await settle(10)
  expect(headings()).not.toContain('Cards')
})

it('closes on Escape, opens nothing and gives the focus back', async () => {
  await press('Escape')
  expect(input()).toBeNull()
  expect(document.activeElement).toBe(opener)
  for (const open of Object.values(opened)) expect(open).not.toHaveBeenCalled()
})

it('shows the line found in a note without its Markdown', async () => {
  await type('verb')
  expect(document.querySelector('[data-value="note:Spanish/Ser.md"]')?.textContent).toContain('an irregular verb, see Estar')
})
