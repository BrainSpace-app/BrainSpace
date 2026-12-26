// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DeckInfo } from '../../../shared/api'
import type { NoteEntry } from '../../../shared/notes'
import { DEFAULT_SPACE_DEFAULTS, relocateSpaces, type Space, type SpaceModule } from '../../../shared/spaces'
import type { SyncRole } from '../../../shared/sync'
import { notesChanged } from '../noteSession'
import { SharedSpacesContext } from '../sharedSpaces'
import { clearUndo, undoLatest } from '../undo'
import type { Notify } from '../util'
import { FolderPage } from '../views/FolderPage'

const deckAt = (id: number, name: string, folderPath: string | null, parentId: number | null = null): DeckInfo => ({
  id,
  name,
  parentId,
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
const widget = (id: string, more: Partial<SpaceModule> = {}): SpaceModule => ({ id, kind: 'text', html: id, w: 1, collapsed: false, ...more }) as SpaceModule
const nameOf = (path: string): string => path.split('/').at(-1)!.replace(/\.md$/, '')
const parentOf = (path: string): string => path.split('/').slice(0, -1).join('/')

let folders: Set<string>
let notes: Set<string>
let files: Set<string>
let decks: DeckInfo[]
let stored: Space
let page: string
let isPlainFolder: boolean
let refresh: () => void
let root: Root
let host: HTMLElement
const notify = vi.fn<Notify>()

const entriesIn = (folder: string): NoteEntry[] => [
  ...[...folders].filter((path) => parentOf(path) === folder).map((path): NoteEntry => ({ kind: 'folder', path, name: nameOf(path), children: entriesIn(path) })),
  ...[...notes].filter((path) => parentOf(path) === folder).map((path): NoteEntry => ({ kind: 'note', path, name: nameOf(path) }))
]
const rename = (path: string, from: string, to: string): string => (path === from || path.startsWith(`${from}/`) ? to + path.slice(from.length) : path)
const moveNote = (from: string, into: string): Promise<string> => {
  if (![...folders, ...notes, ...files].includes(from)) return Promise.reject(new Error(`${from} is gone`))
  const to = `${into}/${from.split('/').at(-1)}`
  folders = new Set([...folders].map((path) => rename(path, from, to)))
  notes = new Set([...notes].map((path) => rename(path, from, to)))
  files = new Set([...files].map((path) => rename(path, from, to)))
  decks = decks.map((deck) => (!deck.folderPath ? deck : { ...deck, folderPath: rename(deck.folderPath ?? '', from, to) }))
  return Promise.resolve(to)
}

const settle = (): Promise<void> =>
  act(async () => {
    for (let i = 0; i < 30; i++) await Promise.resolve()
  })

function Page() {
  const [space, setSpace] = useState(stored)
  const [, setTick] = useState(0)
  stored = space
  refresh = () => setTick((n) => n + 1)
  return (
    <FolderPage
      decks={decks}
      path={page}
      onOpenDeck={vi.fn()}
      onOpenNote={vi.fn()}
      onOpenFolder={vi.fn()}
      notify={notify}
      space={isPlainFolder ? null : space}
      spaceDefaults={DEFAULT_SPACE_DEFAULTS}
      onReviseSpace={(update) => setSpace(update)}
      onMoved={(from, to) => setSpace((now) => relocateSpaces({ [page]: now }, from, to)[page])}
      reloadDecks={() => Promise.resolve(refresh())}
    />
  )
}

const open = async (role: SyncRole | null = 'write'): Promise<void> => {
  act(() =>
    root.render(
      <SharedSpacesContext.Provider
        value={{
          spaces: role ? [{ doc: 's-00000000', path: 'Algebra', role, owner: 'ada', members: [] }] : [],
          dialog: null,
          leaving: null,
          mayLeave: () => Promise.resolve(true),
          share: () => {},
          join: () => {},
          close: () => {},
          mayRemove: () => true,
          watch: () => () => {}
        }}
      >
        <Page />
      </SharedSpacesContext.Provider>
    )
  )
  await settle()
}
const reread = async (): Promise<void> => {
  act(() => {
    notesChanged()
    refresh()
  })
  await settle()
}
const module = (id: string): HTMLElement => host.querySelector<HTMLElement>(`[data-module="${id}"]`)!
const heading = (id: string): HTMLElement => host.querySelector<HTMLElement>(`[data-group="${id}"] h2`)!.parentElement!
const hasMark = (element: HTMLElement): boolean => element.querySelector('[aria-label="Only for you"]') !== null
const hasSharedMark = (element: HTMLElement): boolean => element.querySelector('[aria-label="Shared with everyone here"]') !== null
const items = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')]
const menuOf = async (element: HTMLElement): Promise<string[]> => {
  act(() => void element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 })))
  await settle()
  return items().map((item) => item.textContent ?? '')
}
const choose = async (element: HTMLElement, label: string): Promise<void> => {
  await menuOf(element)
  act(() => items().find((item) => item.textContent === label)!.click())
  await settle()
  await reread()
}
const undo = async (): Promise<void> => {
  await act(async () => void (await undoLatest(notify)))
  await settle()
  await reread()
}
const drop = async (onto: Element, item: object): Promise<void> => {
  const event = new Event('drop', { bubbles: true, cancelable: true })
  Object.assign(event, { dataTransfer: { types: ['application/x-brainspace-item'], getData: () => JSON.stringify(item), dropEffect: '' } })
  act(() => void onto.dispatchEvent(event))
  await settle()
  await reread()
}
const find = (id: string): SpaceModule => stored.groups.flatMap((g) => g.modules).find((m) => m.id === id)!

const createNote = vi.fn((folder: string, name: string) => {
  notes.add(`${folder}/${name}.md`)
  return Promise.resolve(`${folder}/${name}.md`)
})

beforeEach(() => {
  clearUndo()
  vi.clearAllMocks()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  page = 'Algebra'
  isPlainFolder = false
  folders = new Set(['Algebra', 'Algebra/Week 1', 'Algebra/Private'])
  notes = new Set(['Algebra/Rings.md', 'Algebra/Week 1/Sums.md', 'Algebra/Private/Diary.md'])
  files = new Set()
  decks = [deckAt(1, 'Groups', 'Algebra'), deckAt(2, 'Fields', 'Algebra/Week 1'), deckAt(3, 'Subgroups', null, 1)]
  stored = {
    color: 'sky',
    pattern: 'dots',
    groups: [
      { id: 'ours', title: 'Ours', collapsed: false, modules: [widget('plan'), widget('rings', { kind: 'note', path: 'Algebra/Rings.md' }), widget('sub', { kind: 'deck', deckId: 3 })] },
      {
        id: 'week',
        title: 'Week',
        collapsed: false,
        modules: [
          widget('todo'),
          widget('folder', { kind: 'folder', path: 'Algebra/Week 1' }),
          widget('sums', { kind: 'note', path: 'Algebra/Week 1/Sums.md' }),
          widget('fields', { kind: 'deck', deckId: 2 }),
          widget('diary', { kind: 'note', path: 'Algebra/Private/Diary.md' })
        ]
      }
    ]
  }
  ;(window as unknown as { api: object }).api = {
    pdfList: () => Promise.resolve([]),
    getFolderOptions: () => Promise.resolve({ newPerDay: null, reviewsPerDay: null }),
    noteTree: () => Promise.resolve(entriesIn('')),
    readNote: () => Promise.resolve('Text'),
    noteFiles: () => Promise.resolve([...files].map((path) => ({ path, name: nameOf(path), bytes: 1 }))),
    setSetting: () => Promise.resolve(),
    sharedSpaceHere: () => Promise.resolve(),
    createNote,
    createNoteFolder: (parent: string, name: string) => {
      folders.add(`${parent}/${name}`)
      return Promise.resolve(`${parent}/${name}`)
    },
    moveNote,
    moveDeckToFolder: (id: number, folderPath: string | null) => {
      decks = decks.map((deck) => (deck.id === id ? { ...deck, folderPath, parentId: null } : deck))
      return Promise.resolve()
    }
  }
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ''
})

describe('a widget', () => {
  it('is only for me and shared again from its menu, says so, and can be taken back', async () => {
    await open()
    expect(hasMark(module('plan'))).toBe(false)
    await choose(module('plan'), 'Only for me')
    expect(find('plan').private).toBe(true)
    expect(hasMark(module('plan'))).toBe(true)
    expect(notify).toHaveBeenLastCalledWith('“Text” is only for you now. The others no longer have it.')
    await undo()
    expect(find('plan').private).toBeUndefined()
    expect(hasMark(module('plan'))).toBe(false)
    await choose(module('plan'), 'Only for me')
    await choose(module('plan'), 'Share with everyone here')
    expect(find('plan').private).toBeUndefined()
    expect(notify).toHaveBeenLastCalledWith('“Text” is shared with everyone here')
  })

  it('of a note keeps its place on the page while the note moves', async () => {
    await open()
    const layout = stored.groups[0].modules.map((m) => m.id)
    await choose(module('rings'), 'Only for me')
    expect(find('rings')).toMatchObject({ path: 'Algebra/Private/Rings.md' })
    expect(notes.has('Algebra/Private/Rings.md')).toBe(true)
    expect(stored.groups[0].modules.map((m) => m.id)).toEqual(layout)
    expect(hasMark(module('rings'))).toBe(true)
    await undo()
    expect(find('rings')).toMatchObject({ path: 'Algebra/Rings.md' })
    expect(notes.has('Algebra/Rings.md')).toBe(true)
    await choose(module('rings'), 'Only for me')
    await choose(module('rings'), 'Share with everyone here')
    expect(find('rings')).toMatchObject({ path: 'Algebra/Rings.md' })
    expect(hasMark(module('rings'))).toBe(false)
  })

  it('of a subdeck offers nothing, as the deck above it decides', async () => {
    await open()
    const labels = await menuOf(module('sub'))
    expect(labels).toContain('Open')
    expect(labels).not.toContain('Only for me')
  })

  it('of a note stays on the page of a space inside the shared one', async () => {
    page = 'Algebra/Week 1'
    stored = { ...stored, groups: [{ id: 'g', title: 'G', collapsed: false, modules: [widget('sums', { kind: 'note', path: 'Algebra/Week 1/Sums.md' })] }] }
    await open()
    await choose(module('sums'), 'Only for me')
    expect(find('sums')).toMatchObject({ path: 'Algebra/Private/Sums.md' })
    expect(hasMark(module('sums'))).toBe(true)
    await choose(module('sums'), 'Share with everyone here')
    expect(find('sums')).toMatchObject({ path: 'Algebra/Week 1/Sums.md' })
  })
})

describe('a group', () => {
  it('takes everything in it along, and gives it back with one undo', async () => {
    await open()
    const before = stored
    await choose(heading('week'), 'Only for me')
    expect(stored.groups[1].private).toBe(true)
    expect(notes).toEqual(new Set(['Algebra/Rings.md', 'Algebra/Private/Week 1/Sums.md', 'Algebra/Private/Diary.md']))
    expect(decks.find((deck) => deck.id === 2)?.folderPath).toBe('Algebra/Private/Week 1')
    for (const element of [heading('week'), module('todo'), module('folder'), module('sums'), module('diary')]) expect(hasMark(element)).toBe(true)
    expect(notify).toHaveBeenCalledExactlyOnceWith('“Week” is only for you now. The others no longer have it.')
    expect(await menuOf(module('todo'))).not.toContain('Share with everyone here')
    await undo()
    expect(stored.groups).toEqual(before.groups)
    expect(notes.has('Algebra/Week 1/Sums.md')).toBe(true)
  })

  it('leaves out what was only for me before when it is shared again', async () => {
    await open()
    await choose(heading('week'), 'Only for me')
    await choose(heading('week'), 'Share with everyone here')
    expect(stored.groups[1].private).toBeUndefined()
    expect(notes).toEqual(new Set(['Algebra/Rings.md', 'Algebra/Week 1/Sums.md', 'Algebra/Private/Diary.md']))
    expect(hasMark(heading('week'))).toBe(false)
    expect(hasMark(module('todo'))).toBe(false)
    expect(hasMark(module('diary'))).toBe(true)
  })

  it('takes the note of a widget that is moved into it, and what is dropped into it', async () => {
    stored = { ...stored, groups: [stored.groups[0], { id: 'mine', title: 'Mine', collapsed: false, private: true, modules: [] }] }
    await open()
    await drop(host.querySelector('[data-group="mine"]')!, { kind: 'note', path: 'Algebra/Rings.md' })
    expect(stored.groups[1].modules.map((m) => m.id)).toEqual(['rings'])
    expect(find('rings')).toMatchObject({ path: 'Algebra/Private/Rings.md' })
    expect(notify).toHaveBeenLastCalledWith('“Rings” is only for you now. The others no longer have it.')
    await drop(host.querySelector('[data-group="mine"]')!, { kind: 'note', path: 'Algebra/Week 1/Sums.md' })
    expect(stored.groups[1].modules[1]).toMatchObject({ path: 'Algebra/Private/Sums.md' })
    expect(notify).toHaveBeenLastCalledWith('“Sums” is only for you now. The others no longer have it.')
  })

  it('refuses a subdeck, as the deck above it decides', async () => {
    stored = { ...stored, groups: [stored.groups[0], { id: 'mine', title: 'Mine', collapsed: false, private: true, modules: [] }] }
    await open()
    const before = stored
    await drop(host.querySelector('[data-group="mine"]')!, { kind: 'deck', id: 3 })
    expect(stored).toEqual(before)
    expect(notify).toHaveBeenCalledExactlyOnceWith('“Subgroups” goes with the deck above it. Make “Groups” only for you first.', 'error')
    notify.mockClear()
    await choose(heading('ours'), 'Only for me')
    expect(stored).toEqual(before)
    expect(notes.has('Algebra/Rings.md')).toBe(true)
    expect(notify).toHaveBeenCalledExactlyOnceWith('“Subgroups” goes with the deck above it. Make “Groups” only for you first.', 'error')
  })

  it('takes a subdeck along with the deck above it', async () => {
    stored = { ...stored, groups: [{ ...stored.groups[0], modules: [widget('top', { kind: 'deck', deckId: 1 }), widget('sub', { kind: 'deck', deckId: 3 })] }] }
    await open()
    await choose(heading('ours'), 'Only for me')
    expect(stored.groups[0].private).toBe(true)
    expect(decks[0].folderPath).toBe('Algebra/Private')
    expect(hasMark(module('sub'))).toBe(true)
  })

  it('stays shared, with everything where it was, when one of its contents cannot be moved', async () => {
    stored = { ...stored, groups: [stored.groups[0], { ...stored.groups[1], modules: [widget('rings2', { kind: 'note', path: 'Algebra/Rings.md' }), widget('fields', { kind: 'deck', deckId: 2 })] }] }
    ;(window as unknown as { api: { moveDeckToFolder: unknown } }).api.moveDeckToFolder = () => Promise.reject(new Error('The disk is full'))
    await open()
    const before = stored
    await choose(heading('week'), 'Only for me')
    expect(stored.groups).toEqual(before.groups)
    expect(notes.has('Algebra/Rings.md')).toBe(true)
    expect(hasMark(heading('week'))).toBe(false)
    expect(notify).toHaveBeenCalledExactlyOnceWith('The disk is full', 'error')
  })

  it('marks what is still shared in it, and lets it be kept', async () => {
    stored = { ...stored, groups: [{ id: 'mine', title: 'Mine', collapsed: false, private: true, modules: stored.groups[0].modules }] }
    await open()
    expect(hasMark(module('plan'))).toBe(true)
    for (const id of ['rings', 'sub']) {
      expect(hasMark(module(id))).toBe(false)
      expect(hasSharedMark(module(id))).toBe(true)
    }
    await choose(module('rings'), 'Only for me')
    expect(find('rings')).toMatchObject({ path: 'Algebra/Private/Rings.md' })
    expect(hasMark(module('rings'))).toBe(true)
    expect(hasSharedMark(module('rings'))).toBe(false)
  })

  it('keeps a new note private, and never puts one meant for the space into a private group', async () => {
    stored = { ...stored, groups: [{ id: 'mine', title: 'Mine', collapsed: false, private: true, modules: [] }, stored.groups[0]] }
    await open()
    act(() => host.querySelector<HTMLElement>('[aria-label="Add to Mine"]')!.click())
    await settle()
    const byText = (text: string): HTMLElement => [...document.querySelectorAll<HTMLElement>('[role=dialog] button')].find((button) => button.textContent?.includes(text))!
    act(() => byText('New note').click())
    await settle()
    await reread()
    expect(createNote).toHaveBeenCalledExactlyOnceWith('Algebra/Private', 'New note')
    expect(stored.groups[0].modules).toMatchObject([{ kind: 'note', path: 'Algebra/Private/New note.md' }])
  })
})

it('shows and offers nothing of it in a space that is not shared', async () => {
  stored = { ...stored, groups: [{ ...stored.groups[0], private: true, modules: [{ ...stored.groups[0].modules[0], private: true }] }, stored.groups[1]] }
  await open(null)
  expect(hasMark(host)).toBe(false)
  for (const element of [module('plan'), module('sums'), heading('week')]) {
    const labels = await menuOf(element)
    expect(labels.length).toBeGreaterThan(0)
    expect(labels.filter((label) => /Only for me|everyone/.test(label))).toEqual([])
  }
})

it('shows a reader what is only for them, without a choice for widgets and groups', async () => {
  stored = { ...stored, groups: [{ ...stored.groups[0], modules: [{ ...stored.groups[0].modules[0], private: true }] }, stored.groups[1]] }
  await open('read')
  expect(hasMark(module('plan'))).toBe(true)
  for (const element of [module('plan'), module('todo'), heading('week')]) expect((await menuOf(element)).filter((label) => /Only for me|everyone/.test(label))).toEqual([])
})

it('offers it for every line of a folder page, marks what is private, and takes it back from the message', async () => {
  isPlainFolder = true
  await open()
  const line = (name: string): HTMLElement => [...host.querySelectorAll<HTMLElement>('[role=treeitem]')].find((row) => row.textContent?.includes(name))!
  expect(hasMark(line('Diary'))).toBe(true)
  for (const [name, isThere] of [['Rings', () => notes.has('Algebra/Private/Rings.md')], ['Week 1', () => folders.has('Algebra/Private/Week 1')], ['Groups', () => decks[0].folderPath === 'Algebra/Private']] as const) {
    expect(hasMark(line(name))).toBe(false)
    await choose(line(name), 'Only for me')
    expect(isThere()).toBe(true)
    expect(hasMark(line(name))).toBe(true)
    const [message, , takeBack] = notify.mock.calls.at(-1)!
    expect(message).toBe(`“${name}” is only for you now. The others no longer have it.`)
    await act(async () => void (await takeBack!()))
    await reread()
    expect(isThere()).toBe(false)
  }
  expect(await menuOf(line('Only for me'))).toEqual([])
})
