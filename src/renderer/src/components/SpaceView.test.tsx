// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DeckInfo } from '../../../shared/api'
import type { NoteEntry } from '../../../shared/notes'
import { DEFAULT_SPACE_DEFAULTS, type Space } from '../../../shared/spaces'
import { setCarriedTogether, type CarriedItem } from '../dragItem'
import { SharedSpacesContext, type Leaving } from '../sharedSpaces'
import { FolderPage } from '../views/FolderPage'

const deck = (id: number, name: string, folderPath: string): DeckInfo => ({
  id,
  name,
  parentId: null,
  folderPath,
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
const folder = (path: string, children: NoteEntry[] = []): NoteEntry => ({ kind: 'folder', path, name: path.split('/').at(-1)!, children })
const note = (path: string): NoteEntry => ({ kind: 'note', path, name: path.split('/').at(-1)!.replace('.md', '') })

const PRIVATE = 'Algebra/Private'
const join = vi.fn()
const tree = [
  folder('Algebra', [
    folder(PRIVATE, [folder(`${PRIVATE}/Exam`), note(`${PRIVATE}/Diary.md`)]),
    folder('Algebra/Week 1', [folder('Algebra/Week 1/Extra'), note('Algebra/Week 1/Sums.md')]),
    note('Algebra/Rings.md')
  ])
]
const decks = [deck(1, 'Groups', 'Algebra'), deck(2, 'Fields', 'Algebra/Week 1'), deck(3, 'Hints', PRIVATE)]
const space: Space = {
  color: 'sky',
  pattern: 'dots',
  groups: [
    {
      id: 'g',
      title: 'Things',
      collapsed: false,
      modules: [
        { id: 'note', kind: 'note', path: 'Algebra/Rings.md', w: 1, collapsed: false },
        { id: 'file', kind: 'file', path: 'Algebra/Plan.zip', w: 1, collapsed: false },
        { id: 'deck', kind: 'deck', deckId: 1, w: 1, collapsed: false },
        { id: 'week', kind: 'folder', path: 'Algebra/Week 1', w: 2, collapsed: false },
        { id: 'private', kind: 'folder', path: PRIVATE, w: 2, collapsed: false }
      ]
    }
  ]
}

const moveNote = vi.fn((path: string, into: string) => Promise.resolve(`${into}/${path.split('/').at(-1)}`))
const moveDeckToFolder = vi.fn(() => Promise.resolve())
const mayLeave = vi.fn((_move: Leaving) => Promise.resolve(true))
let root: Root
let host: HTMLElement

const settle = (): Promise<void> =>
  act(async () => {
    for (let i = 0; i < 12; i++) await Promise.resolve()
  })
const module = (id: string): HTMLElement => host.querySelector<HTMLElement>(`[data-module="${id}"]`)!
const shown = (id: string): HTMLElement => [...module(id).querySelectorAll<HTMLElement>('*')].filter((el) => !el.closest('header') && !el.children.length).at(-1)!
const inside = (id: string, name: string): HTMLElement =>
  [...module(id).querySelectorAll<HTMLElement>('[draggable="true"]')].find((el) => el !== module(id) && el.textContent?.includes(name) && !el.querySelector('[draggable="true"]'))!
const heading = (id: string): HTMLElement => module(id).querySelector<HTMLElement>('header') ?? module(id)
const menuOf = async (element: HTMLElement): Promise<string[]> => {
  act(() => void element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 })))
  await settle()
  return items().map((item) => item.textContent ?? '')
}
const items = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')]
const pick = async (label: string): Promise<void> => {
  act(() => items().find((item) => item.textContent === label)!.click())
  await settle()
}
const drop = async (onto: Element, item: object): Promise<void> => {
  const event = new Event('drop', { bubbles: true, cancelable: true })
  Object.assign(event, { dataTransfer: { types: ['application/x-brainspace-item'], getData: () => JSON.stringify(item), dropEffect: '' } })
  act(() => void onto.dispatchEvent(event))
  await settle()
}

beforeEach(async () => {
  join.mockClear()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.clearAllMocks()
  mayLeave.mockResolvedValue(true)
  ;(window as unknown as { api: object }).api = {
    pdfList: () => Promise.resolve([]),
    getFolderOptions: () => Promise.resolve({ newPerDay: null, reviewsPerDay: null }),
    noteTree: () => Promise.resolve(tree),
    readNote: () => Promise.resolve('Text'),
    noteFiles: () => Promise.resolve([{ path: 'Algebra/Plan.zip', name: 'Plan.zip', bytes: 1 }]),
    setSetting: () => Promise.resolve(),
    sharedSpaceHere: () => Promise.resolve(),
    moveNote,
    moveDeckToFolder
  }
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() =>
    root.render(
      <SharedSpacesContext.Provider
        value={{
          spaces: [{ doc: 's-00000000', path: 'Algebra', role: 'write', owner: 'ada', members: [] }],
          dialog: null,
          watch: () => () => {}, leaving: null,
          mayLeave,
          share: () => {},
          join,
          close: () => {},
          mayRemove: () => true
        }}
      >
        <FolderPage decks={decks} path="Algebra" onOpenDeck={vi.fn()} onOpenNote={vi.fn()} onOpenFolder={vi.fn()} space={space} spaceDefaults={DEFAULT_SPACE_DEFAULTS} onReviseSpace={vi.fn()} />
      </SharedSpacesContext.Provider>
    )
  )
  await settle()
})

afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ''
})

it.each([
  ['a note', () => module('note'), 'Algebra/Rings.md'],
  ['a file', () => module('file'), 'Algebra/Plan.zip'],
  ['the text of a note', () => shown('note'), 'Algebra/Rings.md'],
  ['the picture of a file', () => shown('file'), 'Algebra/Plan.zip'],
  ['a folder', () => heading('week'), 'Algebra/Week 1'],
  ['a note in a folder', () => inside('week', 'Sums'), 'Algebra/Week 1/Sums.md'],
  ['a folder in a folder', () => inside('week', 'Extra'), 'Algebra/Week 1/Extra']
])('moves %s to “Only for me” from its menu', async (_what, element, path) => {
  await menuOf(element())
  await pick('Move to “Only for me”')
  expect(moveNote).toHaveBeenCalledWith(path, PRIVATE)
  expect(mayLeave).not.toHaveBeenCalled()
})

it.each([
  ['a deck', () => module('deck'), 1],
  ['the tile of a deck', () => shown('deck'), 1],
  ['a deck in a folder', () => inside('week', 'Fields'), 2]
])('moves %s to “Only for me” from its menu', async (_what, element, id) => {
  await menuOf(element())
  await pick('Move to “Only for me”')
  expect(moveDeckToFolder).toHaveBeenCalledWith(id, PRIVATE)
})

it('shares a note, a folder and a deck again from their menus, without asking', async () => {
  for (const name of ['Diary', 'Exam', 'Hints']) {
    await menuOf(inside('private', name))
    await pick('Share with this space')
  }
  expect(moveNote.mock.calls).toEqual([[`${PRIVATE}/Diary.md`, 'Algebra'], [`${PRIVATE}/Exam`, 'Algebra']])
  expect(moveDeckToFolder).toHaveBeenCalledWith(3, 'Algebra')
  expect(mayLeave).not.toHaveBeenCalled()
})

it('offers neither for “Only for me” itself', async () => {
  const labels = await menuOf(heading('private'))
  expect(labels.length).toBeGreaterThan(0)
  expect(labels.filter((label) => label.includes('Only for me”') && label.startsWith('Move'))).toEqual([])
  expect(labels).not.toContain('Share with this space')
})

it.each([
  ['a folder', () => heading('week'), 'Algebra/Week 1'],
  ['a folder in a folder', () => inside('week', 'Extra'), 'Algebra/Week 1/Extra'],
  ['a note', () => module('note'), 'Algebra'],
  ['the space', () => host.querySelector('[data-group="g"]')!, 'Algebra']
])('asks before a drag from “Only for me” onto %s, and moves nothing when refused', async (_what, onto, to) => {
  const createNoteFolder = vi.fn(() => Promise.resolve('Algebra/New folder'))
  Object.assign((window as unknown as { api: object }).api, { createNoteFolder })
  mayLeave.mockResolvedValue(false)
  await drop(onto(), { kind: 'note', path: `${PRIVATE}/Diary.md` })
  expect(mayLeave).toHaveBeenCalledWith({ name: 'Diary', from: `${PRIVATE}/Diary.md`, to })
  expect(moveNote).not.toHaveBeenCalled()
  expect(createNoteFolder).not.toHaveBeenCalled()
})

it('moves everything that was selected in the sidebar onto a folder', async () => {
  const note: CarriedItem = { kind: 'note', path: `${PRIVATE}/Diary.md` }
  setCarriedTogether([note, { kind: 'deck', id: 3 }])
  mayLeave.mockResolvedValue(true)
  await drop(heading('week'), note)
  setCarriedTogether([])
  expect(mayLeave).toHaveBeenCalledExactlyOnceWith({ name: 'Diary', count: 2, from: `${PRIVATE}/Diary.md`, to: 'Algebra/Week 1' })
  expect(moveNote).toHaveBeenCalledWith(`${PRIVATE}/Diary.md`, 'Algebra/Week 1')
  expect(moveDeckToFolder).toHaveBeenCalledWith(3, 'Algebra/Week 1')
})

it('moves everything that was selected in the sidebar into the space, with one question', async () => {
  const note: CarriedItem = { kind: 'note', path: `${PRIVATE}/Diary.md` }
  setCarriedTogether([note, { kind: 'deck', id: 3 }])
  await drop(host.querySelector('[data-group]')!, note)
  setCarriedTogether([])
  expect(mayLeave).toHaveBeenCalledExactlyOnceWith({ name: 'Diary', count: 2, from: `${PRIVATE}/Diary.md`, to: 'Algebra' })
  expect(moveNote).toHaveBeenCalledWith(`${PRIVATE}/Diary.md`, 'Algebra')
  expect(moveDeckToFolder).toHaveBeenCalledWith(3, 'Algebra')
})

it('opens the join window for a pasted join link instead of adding it to the page', async () => {
  const link = `https://sync.example.org/join/${'1f'.repeat(16)}#${'k3Y'.repeat(14)}A`
  const data = new DataTransfer()
  data.setData('text/plain', `Join my space.\n${link}\n1. Install`)
  act(() => void document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true })))
  await settle()
  expect(join).toHaveBeenCalledExactlyOnceWith(link)
  expect(document.querySelector('[role=dialog]')).toBeNull()
})

it('moves what was dragged out once that is confirmed', async () => {
  await drop(heading('week'), { kind: 'deck', id: 3 })
  expect(mayLeave).toHaveBeenCalledWith({ name: 'Hints', from: PRIVATE, to: 'Algebra/Week 1' })
  expect(moveDeckToFolder).toHaveBeenCalledWith(3, 'Algebra/Week 1')
})
