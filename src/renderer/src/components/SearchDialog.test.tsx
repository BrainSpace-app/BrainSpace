// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { CardRecord, DeckInfo } from '../../../shared/api'
import type { NoteEntry } from '../../../shared/notes'
import { SharedSpacesContext, type SharedSpacesState } from '../sharedSpaces'
import { SearchDialog } from './SearchDialog'

const deck = (id: number, name: string, folderPath: string | null = null, parentId: number | null = null): DeckInfo => ({
  id,
  name,
  folderPath,
  parentId,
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
const decks = [deck(1, 'Biology'), deck(2, 'Chemistry'), deck(3, 'Tenses', 'Spanish/Verbs'), deck(4, 'Past', null, 3), deck(5, 'Past simple', 'Spanish/Verbs 2')]
const notify = vi.fn()
const searchCards = vi.fn((_query: string, _deckIds: readonly number[] | null) => Promise.resolve([] as CardRecord[]))
const searchNotes = vi.fn()
const searchPdfs = vi.fn()
let root: Root
let host: HTMLElement
let opener: HTMLButtonElement

function Harness({ openSpace, startInSpace }: { openSpace?: string; startInSpace?: boolean }) {
  const [open, setOpen] = useState(true)
  return open ? (
    <SearchDialog
      decks={decks}
      spaceFolders={new Set(['Spanish/Verbs'])}
      openSpace={openSpace}
      startInSpace={startInSpace}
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
  searchNotes.mockImplementation((query: string) =>
    Promise.resolve(query === 'verb' ? [{ path: 'Spanish/Ser.md', name: 'Ser', line: 4, snippet: 'an **irregular** verb, see [[Estar]]' }] : [])
  )
  searchPdfs.mockResolvedValue([])
  ;(window as unknown as { api: object }).api = {
    recentDecks: () => Promise.resolve([2]),
    noteTree: () => Promise.resolve(notes),
    searchNotes,
    searchPdfs,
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

const button = (text: string): HTMLButtonElement | undefined => [...document.querySelectorAll('button')].find((el) => el.textContent === text)
const reopen = async (props: { openSpace?: string; startInSpace?: boolean }): Promise<void> => {
  act(() => root.unmount())
  await settle(10)
  root = createRoot(host)
  act(() => root.render(<Harness {...props} />))
  await settle(10)
}

it('searches only the space it was opened from, with its subdecks', async () => {
  await reopen({ openSpace: 'Spanish/Verbs', startInSpace: true })
  expect(document.activeElement).toBe(input())
  expect(document.body.textContent).toContain('Type to search in “Verbs”')
  await type('past')
  expect(searchCards).toHaveBeenLastCalledWith('past', [3], 13)
  expect(searchNotes).toHaveBeenLastCalledWith('past', 'Spanish/Verbs')
  expect(searchPdfs).toHaveBeenLastCalledWith('past', 'Spanish/Verbs')
  expect([...document.querySelectorAll('[cmdk-item]')].map((el) => el.getAttribute('data-value'))).toEqual(['deck:4'])
  await type('home')
  expect(document.body.textContent).toContain('No results for “home” in “Verbs”')
})

it('lists folders inside the space by their name in it, not by the name of the space', async () => {
  await reopen({ openSpace: 'Spanish', startInSpace: true })
  await type('spanish')
  expect(headings()).toEqual([])
  await type('verbs')
  expect(headings()).toEqual(['Spaces', 'Folders'])
})

it('searches everything once the chip is clicked, and keeps the text and the focus', async () => {
  await reopen({ openSpace: 'Spanish/Verbs', startInSpace: true })
  await type('past')
  act(() => button('Verbs')!.click())
  await settle(300)
  expect(input().value).toBe('past')
  expect(document.activeElement).toBe(input())
  expect(searchCards).toHaveBeenLastCalledWith('past', null, 13)
  expect(document.querySelector('[data-value="deck:5"]')).not.toBeNull()
})

it('leaves the space with Backspace only in the empty field, and not while the key is held', async () => {
  await reopen({ openSpace: 'Spanish/Verbs', startInSpace: true })
  await type('past')
  await press('Backspace')
  expect(button('Verbs')).toBeDefined()
  await type('')
  act(() => void input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', repeat: true, bubbles: true })))
  expect(button('Verbs')).toBeDefined()
  await press('Backspace')
  expect(button('Verbs')).toBeUndefined()
  expect(headings()).toContain('Go to')
})

it('starts with everything while a space is open, and offers to search only the space', async () => {
  await reopen({ openSpace: 'Spanish/Verbs' })
  await type('past')
  expect(searchCards).toHaveBeenLastCalledWith('past', null, 13)
  act(() => button('Only in Verbs')!.click())
  await settle(300)
  expect(searchCards).toHaveBeenLastCalledWith('past', [3], 13)
  expect(button('Verbs')).toBeDefined()
})

it('does not open a result with Enter on the chip', async () => {
  await reopen({ openSpace: 'Spanish/Verbs', startInSpace: true })
  await type('past')
  act(() => void button('Verbs')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })))
  await settle(10)
  expect(opened.onOpenDeck).not.toHaveBeenCalled()
  expect(input()).not.toBeNull()
})

it('hides hits from elsewhere at once when it is limited to the space', async () => {
  await reopen({ openSpace: 'Spanish/Verbs' })
  searchCards.mockImplementationOnce(() => Promise.resolve([card(1)]))
  await type('verb')
  expect(headings()).toContain('Cards')
  act(() => button('Only in Verbs')!.click())
  expect(headings()).not.toContain('Cards')
  expect(document.body.textContent).not.toContain('No results')
})

it('finds “Only for me” of a shared space by that name, and by the name on disk', async () => {
  const shared = { spaces: [{ doc: 's-00000000', path: 'Spanish', role: 'write', owner: 'ada', members: [] }] } as unknown as SharedSpacesState
  Object.assign((window as unknown as { api: object }).api, {
    noteTree: () =>
      Promise.resolve([{ kind: 'folder', path: 'Spanish', name: 'Spanish', children: [{ kind: 'folder', path: 'Spanish/Private', name: 'Private', children: [{ kind: 'folder', path: 'Spanish/Private/Exam', name: 'Exam', children: [] }] }] }])
  })
  act(() => root.unmount())
  root = createRoot(host)
  act(() =>
    root.render(
      <SharedSpacesContext.Provider value={shared}>
        <Harness />
      </SharedSpacesContext.Provider>
    )
  )
  await settle(10)
  const results = (): (string | null)[] => [...document.querySelectorAll('[cmdk-item]')].map((el) => el.textContent)
  await type('only for me')
  expect(results()).toEqual(['Only for meSpanish', 'ExamSpanish/Only for me'])
  await type('private')
  expect(results()).toEqual(['Only for meSpanish', 'ExamSpanish/Only for me'])
})
