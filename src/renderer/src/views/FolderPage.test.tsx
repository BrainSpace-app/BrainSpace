// @vitest-environment happy-dom
import { FILE_MANAGER_TITLE } from '../openWith'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SPACE_DEFAULTS, STARTER_GROUP_ID, type Space } from '../../../shared/spaces'
import type { DeckInfo } from '../../../shared/api'
import type { NoteEntry } from '../../../shared/notes'
import type { PluginInfo } from '../../../shared/plugins'
import { setPluginInfos } from '../plugins/info'
import { registrationsFor, registry } from '../plugins/registry'
import { FolderPage } from './FolderPage'
import { FolderRoomsContext } from '../folderRooms'
import { clearUndo, pushUndo } from '../undo'
import { onNotesChanged } from '../noteSession'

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
  clearUndo()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ;(window as unknown as { api: object }).api = {
    pdfList: () => Promise.resolve([]),
    getFolderOptions: () => Promise.resolve({ newPerDay: null, reviewsPerDay: null }),
    noteTree: () => Promise.resolve(notes),
    readNote: () => Promise.resolve('# Nouns'),
    createNote: (folder: string, name: string) => Promise.resolve(`${folder}/${name}.md`),
    noteFiles: () => Promise.resolve([{ path: 'Spanish/Slides 1.pdf', name: 'Slides 1.pdf', bytes: 10 }]),
    addNoteFiles: () => Promise.resolve(['Spanish/Week 2.pptx']),
    setSetting: () => Promise.resolve()
  }
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  registry.clear()
  setPluginInfos([])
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

it('folds a deck open below its line to show its cards, without opening the deck', async () => {
  const searchCards = vi.fn(() =>
    Promise.resolve([{ id: 1, deckId: 1, deckName: 'Grammar', front: 'essere', back: 'to be', tags: '', variants: [], suspended: false, kind: 'new', due: 0, reps: 0, lapses: 0 }])
  )
  Object.assign((window as unknown as { api: object }).api, { searchCards })
  const handlers = await show('Spanish')
  const toggle = (): HTMLButtonElement => host.querySelector<HTMLButtonElement>('button[aria-label$="the cards of Grammar"]')!
  expect(toggle().getAttribute('aria-expanded')).toBe('false')
  expect(host.querySelector('button[aria-label$="the cards of Week 1"]')).toBeNull()

  act(() => toggle().click())
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400))
  })
  expect(handlers.onOpenDeck).not.toHaveBeenCalled()
  expect(toggle().getAttribute('aria-expanded')).toBe('true')
  expect(searchCards).toHaveBeenCalledWith('', 1, expect.any(Number))
  expect(host.textContent).toContain('essere')
  expect(button('Only bookmarked cards')).toBeDefined()

  act(() => toggle().click())
  expect(host.textContent).not.toContain('essere')
})

it('starts with the folders below the first level folded, and unfolds one or all of them without opening a page', async () => {
  const deep: NoteEntry[] = [
    {
      kind: 'folder',
      path: 'Uni',
      name: 'Uni',
      children: [
        {
          kind: 'folder',
          path: 'Uni/Semester 1',
          name: 'Semester 1',
          children: [{ kind: 'folder', path: 'Uni/Semester 1/Vision', name: 'Vision', children: [{ kind: 'note', path: 'Uni/Semester 1/Vision/Kernels.md', name: 'Kernels' }] }]
        }
      ]
    }
  ]
  Object.assign((window as unknown as { api: object }).api, { noteTree: () => Promise.resolve(deep) })
  const { onOpenFolder } = await show('Uni')
  const item = (name: string): HTMLElement => [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((el) => el.textContent?.includes(name))!
  expect(lines()).toEqual(['Semester 1', 'Vision'])
  expect(item('Vision').textContent).toContain('1 note')

  act(() => button('Expand Vision').click())
  expect(lines()).toEqual(['Semester 1', 'Vision', 'Kernels'])
  act(() => button('Collapse all').click())
  expect(lines()).toEqual(['Semester 1'])
  act(() => button('Expand all').click())
  expect(lines()).toEqual(['Semester 1', 'Vision', 'Kernels'])

  const press = (key: string): void => act(() => void item('Vision').dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))
  press('ArrowLeft')
  expect(lines()).toEqual(['Semester 1', 'Vision'])
  press('ArrowRight')
  expect(lines()).toEqual(['Semester 1', 'Vision', 'Kernels'])
  expect(onOpenFolder).not.toHaveBeenCalled()
  press('Enter')
  expect(onOpenFolder).toHaveBeenCalledExactlyOnceWith('Uni/Semester 1/Vision')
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
    ['Well known', '0%']
  ])
})

it('says due only for everything left today, and reviews for the review cards', async () => {
  await show('Spanish')
  const stats = host.querySelector('[aria-label="Statistics"]')!
  const chips = [...stats.querySelectorAll('.count')].map((c) => [c.querySelector('span')?.textContent, c.querySelector('b')?.textContent])
  expect(chips).toEqual([['New', '3'], ['Learning', '0'], ['Reviews', '1']])
})

it('shows no statistics for a folder without decks', async () => {
  await show('Spanish/Week 1')
  expect(host.querySelector('[aria-label="Statistics"]')).toBeNull()
})

const settle = (): Promise<void> =>
  act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })

/** Shows the folder page with its space kept in a variable, as App keeps it in the settings. */
async function withSpace(start: Space | null, all = decks, extra: Partial<Parameters<typeof FolderPage>[0]> = {}) {
  let space = start
  const render = (): void =>
    act(() =>
      root.render(
        <FolderPage
          decks={all}
          path="Spanish"
          onOpenDeck={vi.fn()}
          onOpenNote={vi.fn()}
          onOpenFolder={vi.fn()}
          space={space}
          spaceDefaults={DEFAULT_SPACE_DEFAULTS}
          onReviseSpace={(update) => {
            if (!space) return
            space = update(space)
            render()
          }}
          {...extra}
        />
      )
    )
  render()
  await settle()
  return { get: () => space }
}

const button = (label: string): HTMLButtonElement =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === label || b.getAttribute('aria-label') === label)!

async function spaceAction(label: string) {
  act(() => {
    button('More space actions').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
  })
  await settle()
  act(() => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent?.trim() === label)!.click())
  await settle()
}

it('marks a space as taking dropped items itself, which the split view leaves to it', async () => {
  await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Notes', collapsed: false, modules: [] }] })
  expect(host.querySelector('[data-takes-drops]')).not.toBeNull()
})

it('asks for the design when the folder is made a space', async () => {
  const onMakeSpace = vi.fn()
  await withSpace(null, decks, { onMakeSpace })
  act(() => button('Make it a space').click())
  expect(onMakeSpace).toHaveBeenCalledOnce()
})

it('opens the search of the space from its header', async () => {
  const onSearch = vi.fn()
  const space: Space = { color: 'sky', pattern: 'dots', groups: [] }
  act(() =>
    root.render(
      <FolderPage decks={decks} path="Spanish" onOpenDeck={vi.fn()} onOpenNote={vi.fn()} onOpenFolder={vi.fn()} space={space} spaceDefaults={DEFAULT_SPACE_DEFAULTS} onSearch={onSearch} />
    )
  )
  await settle()
  act(() => button('Search').click())
  expect(onSearch).toHaveBeenCalledOnce()
})

it('adds a to-do list, ticks it off and folds a group', async () => {
  const space = await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Week 1', collapsed: false, modules: [] }] })
  const addButtons = () => [...host.querySelectorAll('button')].filter((b) => b.textContent?.includes('Add widget') || b.getAttribute('aria-label') === 'Add to Week 1')
  expect(addButtons()).toHaveLength(2)
  act(() => button('Add to Week 1').click())
  await settle()
  act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent?.startsWith('To-do list'))!.click())
  act(() => button('Add 1 widget').click())
  await settle()
  const todo = space.get()!.groups[0].modules[0]
  expect(todo.kind).toBe('todo')
  const input = host.querySelector<HTMLInputElement>('input[aria-label="New to-do"]')!
  act(() => {
    Reflect.set(Object.getPrototypeOf(input) as object, 'value', 'Read chapter 1', input)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  act(() => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  expect(space.get()!.groups[0].modules[0]).toMatchObject({ items: [{ text: 'Read chapter 1', done: false }] })
  act(() => host.querySelector<HTMLButtonElement>('[role="checkbox"]')!.click())
  expect(space.get()!.groups[0].modules[0]).toMatchObject({ items: [{ done: true }] })
  act(() => button('Collapse Week 1').click())
  expect(space.get()!.groups[0].collapsed).toBe(true)
})

it('shows what is in the folder but in no group, to sort it in', async () => {
  const space = await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Week 1', collapsed: false, modules: [] }] })
  expect(host.textContent).toContain('New in this space')
  const sort = button('Sort into…')
  act(() => {
    sort.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
  })
  await settle()
  act(() => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent === 'Week 1')!.click())
  expect(space.get()!.groups[0].modules.map((m) => m.kind)).toEqual(['deck'])
})

it('folds what is new in the space and a group, but not single widgets', async () => {
  await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Week 1', collapsed: false, modules: [] }] })
  const slides = (): Element | undefined => [...host.querySelectorAll('section')].find((s) => s.textContent?.includes('Slides 1.pdf'))
  expect(host.querySelector('.section-toggle')).toBeNull()
  act(() => button('Collapse New in this space').click())
  expect(slides()).toBeUndefined()
  act(() => button('Expand New in this space').click())
  expect(slides()).toBeDefined()

  act(() => button('Collapse Week 1').click())
  expect(button('Expand Week 1')).toBeDefined()
})

it('shows the files of the folder to sort in, and copies new slides into the folder', async () => {
  const space = await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Slides', collapsed: false, modules: [] }] })
  expect(host.textContent).toContain('Slides 1.pdf')
  act(() => button('Add widget').click())
  await settle()
  act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent?.startsWith('Slides and files'))!.click())
  await settle()
  expect(space.get()!.groups[0].modules).toMatchObject([{ kind: 'file', path: 'Spanish/Week 2.pptx' }])
})

it('tells the sidebar about files added to the space', async () => {
  await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Slides', collapsed: false, modules: [] }] })
  const changed = vi.fn()
  const stop = onNotesChanged(changed)
  act(() => button('Add widget').click())
  await settle()
  act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent?.startsWith('Slides and files'))!.click())
  await settle()
  stop()
  expect(changed).toHaveBeenCalled()
})

it('folds a deck of a folder module open to search and scroll through its cards', async () => {
  const searchCards = vi.fn((query: string) =>
    Promise.resolve(
      [
        { id: 1, deckId: 3, deckName: 'Verbs', front: 'essere', back: 'to be', tags: '', variants: [], suspended: false, kind: 'new', due: 0, reps: 0, lapses: 0 },
        { id: 2, deckId: 3, deckName: 'Verbs', front: 'avere', back: 'to have', tags: '', variants: [], suspended: false, kind: 'new', due: 0, reps: 0, lapses: 0 }
      ].filter((c) => c.front.includes(query))
    )
  )
  Object.assign((window as unknown as { api: object }).api, { searchCards })
  const verbs = { ...decks[0], id: 3, name: 'Verbs', folderPath: 'Spanish/Week 1', total: 2 }
  await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Weeks', collapsed: false, modules: [{ id: 'f', kind: 'folder', path: 'Spanish/Week 1', w: 2, collapsed: false }] }] }, [...decks, verbs])
  act(() => button('Show the cards of Verbs').click())
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400))
  })
  expect(searchCards).toHaveBeenCalledWith('', 3, expect.any(Number))
  expect(host.textContent).toContain('essere')
  const search = host.querySelector<HTMLInputElement>('input[aria-label="Search the cards of Verbs"]')!
  act(() => {
    Reflect.set(Object.getPrototypeOf(search) as object, 'value', 'av', search)
    search.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400))
  })
  expect(searchCards).toHaveBeenLastCalledWith('av', 3, expect.any(Number))
})

it('keeps the decks folded open when a space becomes a folder again', async () => {
  const setSetting = vi.fn(() => Promise.resolve())
  Object.assign((window as unknown as { api: object }).api, { searchCards: () => Promise.resolve([]), setSetting })
  const all = [...decks, deck(71, 'Verbs', null, 'Spanish/Week 1'), deck(72, 'Idioms', null, 'Spanish/Week 1')]
  await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Weeks', collapsed: false, modules: [{ id: 'f', kind: 'folder', path: 'Spanish/Week 1', w: 2, collapsed: false }] }] }, all)
  act(() => button('Show the cards of Verbs').click())
  await withSpace(null, all)
  expect(button('Hide the cards of Verbs')).toBeDefined()
  act(() => button('Show the cards of Idioms').click())
  expect(setSetting).toHaveBeenLastCalledWith('spaceOpenDecks', expect.arrayContaining([71, 72]))
})

it('makes a new folder from Add, and a new deck inside a folder module', async () => {
  const createNoteFolder = vi.fn((parent: string, name: string) => Promise.resolve(`${parent}/${name}`))
  const createDeck = vi.fn(() => Promise.resolve({ ...decks[0], id: 9, name: 'Tenses', folderPath: null }))
  const moveDeckToFolder = vi.fn(() => Promise.resolve())
  Object.assign((window as unknown as { api: object }).api, { createNoteFolder, createDeck, moveDeckToFolder })
  const space = await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Weeks', collapsed: false, modules: [{ id: 'f', kind: 'folder', path: 'Spanish/Week 1', w: 2, collapsed: false }] }] })
  act(() => button('Add widget').click())
  await settle()
  act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent?.startsWith('New folder'))!.click())
  const name = document.querySelector<HTMLInputElement>('[role="dialog"] input[aria-label="New folder"]')!
  act(() => {
    Reflect.set(Object.getPrototypeOf(name) as object, 'value', 'Week 2', name)
    name.dispatchEvent(new Event('input', { bubbles: true }))
  })
  act(() => {
    name.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  await settle()
  expect(createNoteFolder).toHaveBeenCalledWith('Spanish', 'Week 2')
  expect(space.get()!.groups[0].modules.map((m) => ('path' in m ? m.path : m.kind))).toEqual(['Spanish/Week 1', 'Spanish/Week 2'])

  const newIn = button('New in Week 1')
  act(() => {
    newIn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
  })
  await settle()
  act(() => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.includes('New deck'))!.click())
  await settle()
  const deckName = document.querySelector<HTMLInputElement>('input[aria-label="Name of the new deck"]')!
  act(() => {
    Reflect.set(Object.getPrototypeOf(deckName) as object, 'value', 'Tenses', deckName)
    deckName.dispatchEvent(new Event('input', { bubbles: true }))
  })
  act(() => {
    deckName.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  await settle()
  expect(createDeck).toHaveBeenCalledWith('Tenses', null)
  expect(moveDeckToFolder).toHaveBeenCalledWith(9, 'Spanish/Week 1')
})

it('puts a dragged note into a folder, and a note dropped on a deck into a new folder with it', async () => {
  const notesWithWeek: NoteEntry[] = [
    {
      kind: 'folder',
      path: 'Spanish',
      name: 'Spanish',
      children: [
        { kind: 'folder', path: 'Spanish/Week 1', name: 'Week 1', children: [{ kind: 'folder', path: 'Spanish/Week 1/Extra', name: 'Extra', children: [] }] },
        { kind: 'note', path: 'Spanish/Nouns.md', name: 'Nouns' }
      ]
    }
  ]
  const moveNote = vi.fn((path: string, folder: string) => Promise.resolve(`${folder}/${path.split('/').at(-1)}`))
  const moveDeckToFolder = vi.fn(() => Promise.resolve())
  const createNoteFolder = vi.fn((parent: string, name: string) => Promise.resolve(`${parent}/${name}`))
  Object.assign((window as unknown as { api: object }).api, { noteTree: () => Promise.resolve(notesWithWeek), moveNote, moveDeckToFolder, createNoteFolder })
  const verbs = { ...decks[0], id: 3, name: 'Verbs', folderPath: 'Spanish/Week 1', total: 2 }
  await withSpace(
    {
      color: 'sky',
      pattern: 'dots',
      groups: [{ id: 'g', title: 'Weeks', collapsed: false, modules: [{ id: 'f', kind: 'folder', path: 'Spanish/Week 1', w: 2, collapsed: false }] }]
    },
    [...decks, verbs]
  )
  const carried = JSON.stringify({ kind: 'note', path: 'Spanish/Nouns.md' })
  const drop = async (target: Element): Promise<void> => {
    for (const type of ['dragover', 'drop']) {
      const event = new Event(type, { bubbles: true, cancelable: true })
      Object.assign(event, { dataTransfer: { types: ['application/x-brainspace-item'], getData: () => carried, dropEffect: '' } })
      act(() => {
        target.dispatchEvent(event)
      })
    }
    await settle()
  }
  // the innermost draggable with the name: its row, not the module around it
  const rowOf = (name: string): Element => [...host.querySelectorAll('[draggable="true"]')].filter((el) => el.textContent?.includes(name)).at(-1)!

  await drop(rowOf('Extra'))
  expect(moveNote).toHaveBeenLastCalledWith('Spanish/Nouns.md', 'Spanish/Week 1/Extra')

  await drop(rowOf('Verbs'))
  expect(createNoteFolder).toHaveBeenCalledWith('Spanish/Week 1', 'New folder')
  expect(moveDeckToFolder).toHaveBeenCalledWith(3, 'Spanish/Week 1/New folder')
  expect(moveNote).toHaveBeenLastCalledWith('Spanish/Nouns.md', 'Spanish/Week 1/New folder')
})

it('folds the folders inside a folder module open in place, and shut again', async () => {
  const notesDeep: NoteEntry[] = [
    {
      kind: 'folder',
      path: 'Spanish',
      name: 'Spanish',
      children: [
        {
          kind: 'folder',
          path: 'Spanish/Week 1',
          name: 'Week 1',
          children: [{ kind: 'folder', path: 'Spanish/Week 1/Extra', name: 'Extra', children: [{ kind: 'note', path: 'Spanish/Week 1/Extra/Hidden.md', name: 'Hidden' }] }]
        }
      ]
    }
  ]
  Object.assign((window as unknown as { api: object }).api, { noteTree: () => Promise.resolve(notesDeep) })
  await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Weeks', collapsed: false, modules: [{ id: 'f', kind: 'folder', path: 'Spanish/Week 1', w: 2, collapsed: false }] }] })
  expect(host.textContent).not.toContain('Hidden')
  act(() => button('Unfold Extra').click())
  expect(host.textContent).toContain('Hidden')
  expect(host.textContent).toContain('Extra')
  act(() => button('Fold Extra').click())
  expect(host.textContent).not.toContain('Hidden')
})

it('deletes a file only after asking, and takes it out of the space', async () => {
  const deleteNote = vi.fn(() => Promise.resolve())
  Object.assign((window as unknown as { api: object }).api, { deleteNote })
  const space = await withSpace({
    color: 'sky',
    pattern: 'dots',
    groups: [{ id: 'g', title: 'Slides', collapsed: false, modules: [{ id: 'x', kind: 'file', path: 'Spanish/Slides 1.pdf', w: 1, collapsed: false }] }]
  })
  const tile = host.querySelector<HTMLElement>('[title^="Slides 1.pdf"]')!
  act(() => {
    tile.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }))
  })
  act(() => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].find((b) => b.textContent === 'Delete file…')!.click())
  expect(deleteNote).not.toHaveBeenCalled()
  act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === 'Delete')!.click())
  await settle()
  expect(deleteNote).toHaveBeenCalledWith('Spanish/Slides 1.pdf')
  expect(space.get()!.groups[0].modules).toEqual([])
})

it('opens a file with the app picked for its type, from then on also with a double-click, and back with the default', async () => {
  const openNoteWith = vi.fn(() => Promise.resolve())
  const openNoteFile = vi.fn(() => Promise.resolve())
  const noteApps = vi.fn(() =>
    Promise.resolve([
      { path: '/Applications/Preview.app', name: 'Preview' },
      { path: '/Applications/PDF Expert.app', name: 'PDF Expert' }
    ])
  )
  Object.assign((window as unknown as { api: object }).api, { openNoteWith, openNoteFile, noteApps })
  await withSpace({
    color: 'sky',
    pattern: 'dots',
    groups: [{ id: 'g', title: 'Slides', collapsed: false, modules: [{ id: 'x', kind: 'file', path: 'Spanish/Slides 1.pdf', w: 1, collapsed: false }] }]
  })
  const tile = host.querySelector<HTMLElement>('[title^="Slides 1.pdf"]')!
  const menuItem = (text: string): HTMLElement | undefined =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.trim() === text)
  const openWithMenu = async (): Promise<void> => {
    act(() => {
      tile.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }))
    })
    act(() => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].find((b) => b.textContent === 'Open with…')!.click())
    await settle()
  }
  await openWithMenu()
  expect(noteApps).toHaveBeenCalledWith('Spanish/Slides 1.pdf')
  expect(menuItem('The system’s app for it')).toBeDefined()
  act(() => menuItem('PDF Expert')!.click())
  expect(openNoteWith).toHaveBeenCalledWith('Spanish/Slides 1.pdf', '/Applications/PDF Expert.app')

  act(() => {
    tile.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  })
  expect(openNoteWith).toHaveBeenCalledTimes(2)
  expect(openNoteFile).not.toHaveBeenCalled()

  await openWithMenu()
  expect(document.body.textContent).toContain('.pdf files open with PDF Expert')
  act(() => menuItem('The system’s app for it')!.click())
  expect(openNoteFile).toHaveBeenCalledTimes(1)
  act(() => {
    tile.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  })
  expect(openNoteFile).toHaveBeenCalledTimes(2)
})

it('lists in a folder module its own folders, notes, decks and files, not what is deeper down', async () => {
  const nested: NoteEntry[] = [
    {
      kind: 'folder',
      path: 'Spanish',
      name: 'Spanish',
      children: [
        {
          kind: 'folder',
          path: 'Spanish/Exercise',
          name: 'Exercise',
          children: [{ kind: 'folder', path: 'Spanish/Exercise/libs', name: 'libs', children: [{ kind: 'folder', path: 'Spanish/Exercise/libs/a', name: 'a', children: [] }] }]
        }
      ]
    }
  ]
  Object.assign((window as unknown as { api: object }).api, {
    noteTree: () => Promise.resolve(nested),
    noteFiles: () => Promise.resolve(['Makefile', 'Sensor.h', 'libs/a/deep.h'].map((name) => ({ path: `Spanish/Exercise/${name}`, name, bytes: 1 })))
  })
  await withSpace({
    color: 'sky',
    pattern: 'dots',
    groups: [{ id: 'g', title: 'Exercises', collapsed: false, modules: [{ id: 'e', kind: 'folder', path: 'Spanish/Exercise', w: 2, collapsed: false }] }]
  })
  const listed = host.querySelector('[data-module="e"]')?.textContent ?? ''
  expect(listed).toContain('libs')
  expect(listed).toContain('Makefile')
  expect(listed).toContain('Sensor.h')
  expect(listed).not.toContain('deep.h')
})

it('saves a copy of a file out of the app from its right-click menu', async () => {
  const saveNoteCopy = vi.fn(() => Promise.resolve('/Users/me/Desktop/Slides 1.pdf'))
  Object.assign((window as unknown as { api: object }).api, { saveNoteCopy })
  await withSpace({
    color: 'sky',
    pattern: 'dots',
    groups: [{ id: 'g', title: 'Slides', collapsed: false, modules: [{ id: 'x', kind: 'file', path: 'Spanish/Slides 1.pdf', w: 1, collapsed: false }] }]
  })
  act(() => {
    host.querySelector<HTMLElement>('[title^="Slides 1.pdf"]')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }))
  })
  act(() => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].find((b) => b.textContent === 'Save a copy…')!.click())
  expect(saveNoteCopy).toHaveBeenCalledWith('Spanish/Slides 1.pdf')
})

it('drops a file deleted in Finder from its folder module and its count when the window comes back', async () => {
  let names = ['Makefile', 'Sensor.h']
  Object.assign((window as unknown as { api: object }).api, {
    noteFiles: () => Promise.resolve(names.map((name) => ({ path: `Spanish/Week 1/${name}`, name, bytes: 1 })))
  })
  await withSpace({
    color: 'sky',
    pattern: 'dots',
    groups: [{ id: 'g', title: 'Weeks', collapsed: false, modules: [{ id: 'w', kind: 'folder', path: 'Spanish/Week 1', w: 2, collapsed: false }] }]
  })
  const module = (): string => host.querySelector('[data-module="w"]')?.textContent ?? ''
  expect(module()).toContain('Verbs')
  expect(module()).toContain('Makefile')
  expect(module()).toContain('Sensor.h')
  names = ['Makefile']
  act(() => {
    window.dispatchEvent(new Event('focus'))
  })
  await settle()
  expect(module()).toContain('Makefile')
  expect(module()).not.toContain('Sensor.h')
})

it('takes a file out of its folder module at once when it is deleted, and puts it back when that fails', async () => {
  let names = ['Makefile', 'Sensor.h']
  let finish: (ok: boolean) => void = () => {}
  const deleteNote = vi.fn(
    () =>
      new Promise<void>((resolve, reject) => {
        finish = (ok) => (ok ? resolve() : reject(new Error('Could not move it to the Trash')))
      })
  )
  Object.assign((window as unknown as { api: object }).api, {
    deleteNote,
    noteFiles: () => Promise.resolve(names.map((name) => ({ path: `Spanish/Week 1/${name}`, name, bytes: 1 })))
  })
  await withSpace({
    color: 'sky',
    pattern: 'dots',
    groups: [{ id: 'g', title: 'Weeks', collapsed: false, modules: [{ id: 'w', kind: 'folder', path: 'Spanish/Week 1', w: 2, collapsed: false }] }]
  })
  const module = (): string => host.querySelector('[data-module="w"]')?.textContent ?? ''
  const remove = (name: string): void => {
    const row = [...host.querySelectorAll<HTMLElement>('[data-module="w"] [draggable="true"]')].find((el) => el.textContent?.includes(name))!
    act(() => {
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }))
    })
    act(() => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].find((b) => b.textContent === 'Delete file…')!.click())
    act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === 'Delete')!.click())
  }

  remove('Sensor.h')
  expect(deleteNote).toHaveBeenCalledWith('Spanish/Week 1/Sensor.h')
  expect(module()).not.toContain('Sensor.h')
  expect(module()).toContain('Makefile')
  act(() => finish(false))
  await settle()
  expect(module()).toContain('Sensor.h')

  remove('Sensor.h')
  names = ['Makefile']
  act(() => finish(true))
  await settle()
  await settle()
  expect(module()).not.toContain('Sensor.h')
  expect(module()).toContain('Makefile')
})

it('opens a folder module in the file manager or another app from its Open with button', async () => {
  const openNoteFile = vi.fn(() => Promise.resolve())
  Object.assign((window as unknown as { api: object }).api, { openNoteFile, noteApps: () => Promise.resolve([]) })
  await withSpace({
    color: 'sky',
    pattern: 'dots',
    groups: [{ id: 'g', title: 'Weeks', collapsed: false, modules: [{ id: 'w', kind: 'folder', path: 'Spanish/Week 1', w: 2, collapsed: false }] }]
  })
  act(() => {
    button('Open Week 1 with').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
  })
  await settle()
  act(() => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.trim() === FILE_MANAGER_TITLE)!.click())
  expect(openNoteFile).toHaveBeenCalledWith('Spanish/Week 1')
})

it('takes a text out of the space from its right-click menu, asked first', async () => {
  const space = await withSpace({
    color: 'sky',
    pattern: 'dots',
    groups: [{ id: 'g', title: 'Notes', collapsed: false, modules: [{ id: 't', kind: 'text', html: '<p>Hello</p>', w: 2, collapsed: false }] }]
  })
  const text = [...host.querySelectorAll<HTMLElement>('.block-text')].find((el) => el.textContent?.includes('Hello'))!
  act(() => {
    text.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }))
  })
  act(() => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].find((b) => b.textContent?.startsWith('Remove “Text”'))!.click())
  expect(space.get()!.groups[0].modules).toHaveLength(1)
  act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === 'Remove')!.click())
  expect(space.get()!.groups[0].modules).toEqual([])
})

it('leaves out modules of what is gone, and shows the files inside a folder module', async () => {
  Object.assign((window as unknown as { api: object }).api, {
    noteFiles: () => Promise.resolve([{ path: 'Spanish/Week 1/Slides 2.pdf', name: 'Slides 2.pdf', bytes: 1 }])
  })
  await withSpace({
    color: 'sky',
    pattern: 'dots',
    groups: [
      {
        id: 'g',
        title: 'Things',
        collapsed: false,
        modules: [
          { id: 'gone', kind: 'file', path: 'Spanish/Old.pdf', w: 1, collapsed: false },
          { id: 'deck', kind: 'deck', deckId: 99, w: 1, collapsed: false },
          { id: 'f', kind: 'folder', path: 'Spanish/Week 1', w: 2, collapsed: false }
        ]
      }
    ]
  })
  expect(host.textContent).not.toContain('Old.pdf')
  expect(host.textContent).not.toMatch(/deleted|gone/)
  expect(host.textContent).toContain('Slides 2.pdf')
})

it('offers to delete a note from the right-click menu on its heading', async () => {
  await withSpace({
    color: 'sky',
    pattern: 'dots',
    groups: [{ id: 'g', title: 'Notes', collapsed: false, modules: [{ id: 'n', kind: 'note', path: 'Spanish/Nouns.md', w: 2, collapsed: false }] }]
  })
  const heading = [...host.querySelectorAll<HTMLElement>('h2')].find((h) => h.textContent === 'Nouns')!
  act(() => {
    heading.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }))
  })
  const items = [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].map((b) => b.textContent)
  expect(items).toContain('Delete note…')
  expect(items).not.toContain('New deck')
})

describe('dropping into a space where the pointer is', () => {
  const placed = (el: Element, left: number): void => {
    Object.assign(el, { getBoundingClientRect: () => ({ left, right: left + 100, top: 0, bottom: 100, width: 100, height: 100, x: left, y: 0 }) })
  }
  const dropAt = async (target: Element, x: number, dataTransfer: object): Promise<void> => {
    for (const type of ['dragover', 'drop']) {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 50 })
      Object.assign(event, { dataTransfer })
      act(() => {
        target.dispatchEvent(event)
      })
    }
    await settle()
    await settle()
  }
  const twoTexts = (): Space => ({
    color: 'sky',
    pattern: 'dots',
    groups: [
      {
        id: 'g',
        title: 'Things',
        collapsed: false,
        modules: [
          { id: 'a', kind: 'text', html: '<p>A</p>', w: 1, collapsed: false },
          { id: 'b', kind: 'text', html: '<p>B</p>', w: 1, collapsed: false }
        ]
      }
    ]
  })

  it('moves a widget through a gap and into an empty group without losing the drop on drag cleanup', async () => {
    const initial = twoTexts()
    initial.groups.push({ id: 'empty', title: 'Review', collapsed: false, modules: [] })
    const space = await withSpace(initial)
      const transfer = { types: [], setData: vi.fn(), setDragImage: vi.fn() }
    const start = () => {
      const handle = host.querySelector('[data-module="b"] [draggable="true"]')!
      const event = Object.assign(new Event('dragstart', { bubbles: true }), { dataTransfer: transfer })
      act(() => { handle.dispatchEvent(event) })
    }
    const a = host.querySelector('[data-module="a"]')!
    const b = host.querySelector('[data-module="b"]')!
    placed(a, 20)
    placed(b, 150)
    Object.assign(a.parentElement!, { getBoundingClientRect: () => ({ width: 300 }) })
    start()
    await dropAt(a.parentElement!, 5, transfer)
    expect(space.get()!.groups[0].modules.map((m) => m.id)).toEqual(['b', 'a'])
    start()
    await dropAt(host.querySelector('[data-group="empty"] p')!, 40, transfer)
    expect(space.get()!.groups.map((g) => g.modules.map((m) => m.id))).toEqual([['a'], ['b']])
    act(() => button('Undo').click())
    await settle()
    expect(space.get()!.groups[0].modules.map((m) => m.id)).toEqual(['b', 'a'])
  })

  it('sorts something new in the space into a group by dragging it', async () => {
    const initial = twoTexts()
    const space = await withSpace(initial)
      const transfer = { types: [], setData: vi.fn(), setDragImage: vi.fn() }
    const [a, b] = [host.querySelector('[data-module="a"]')!, host.querySelector('[data-module="b"]')!]
    placed(a, 0)
    placed(b, 200)
    Object.assign(a.parentElement!, { getBoundingClientRect: () => ({ width: 300 }) })
    const handle = host.querySelector('[data-module^="unsorted:"] [draggable="true"]')!
    act(() => { handle.dispatchEvent(Object.assign(new Event('dragstart', { bubbles: true }), { dataTransfer: transfer })) })
    await dropAt(a.parentElement!, 150, transfer)
    const modules = space.get()!.groups[0].modules
    expect(modules.map((m) => m.id).filter((id) => id === 'a' || id === 'b')).toEqual(['a', 'b'])
    expect(modules).toHaveLength(3)
    expect(modules[1].id).not.toMatch(/^unsorted/)
    expect(modules[1].kind).toBe('deck')
  })

  it('puts a dropped file in between the modules it lands between', async () => {
    Object.assign((window as unknown as { api: object }).api, { saveNoteFile: (_f: string, name: string) => Promise.resolve(`Spanish/${name}`) })
    const space = await withSpace(twoTexts())
    const [a, b] = [...host.querySelectorAll('[data-module]')]
    placed(a, 0)
    placed(b, 200)
    const file = new File(['x'], 'Week 3.pdf', { type: 'application/pdf' })
    await dropAt(host.querySelector('[data-group="g"]')!, 150, { types: ['Files'], items: [], files: [file], dropEffect: '' })
    await vi.waitFor(() => expect(space.get()!.groups[0].modules.map((m) => ('path' in m ? m.path : m.id))).toEqual(['a', 'Spanish/Week 3.pdf', 'b']))
  })

  it('shows a bar while dropped files are copied, and keeps what was changed in the space meanwhile', async () => {
    let finish = (): void => {}
    const saveNoteFile = vi.fn((_f: string, name: string) => new Promise<string>((resolve) => (finish = () => resolve(`Spanish/${name}`))))
    Object.assign((window as unknown as { api: object }).api, { saveNoteFile })
    const space = await withSpace(twoTexts())
    const file = new File(['x'], 'Week 3.pdf', { type: 'application/pdf' })
    await dropAt(host.querySelector('[data-group="g"]')!, 500, { types: ['Files'], items: [], files: [file], dropEffect: '' })
    await vi.waitFor(() => expect(saveNoteFile).toHaveBeenCalled())
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Copying “Week 3.pdf” into the space')
    expect(host.querySelector('[role="progressbar"]')).not.toBeNull()
    act(() => { host.querySelector('[data-group="g"] h2')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })) })
    const heading = host.querySelector<HTMLInputElement>('input[aria-label="Group heading"]')!
    act(() => {
      Reflect.set(Object.getPrototypeOf(heading) as object, 'value', 'Week 3', heading)
      heading.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => finish())
    await vi.waitFor(() => expect(space.get()!.groups[0].modules.map((m) => ('path' in m ? m.path : m.id))).toEqual(['a', 'b', 'Spanish/Week 3.pdf']))
    expect(space.get()!.groups[0].title).toBe('Week 3')
    await vi.waitFor(() => expect(host.querySelector('[role="progressbar"]')).toBeNull())
  })

  it('takes something out of a folder onto the space, where it is dropped', async () => {
    const moveNote = vi.fn((path: string, folder: string) => Promise.resolve(`${folder}/${path.split('/').at(-1)}`))
    Object.assign((window as unknown as { api: object }).api, { moveNote })
    const space = await withSpace(twoTexts())
    const [a, b] = [...host.querySelectorAll('[data-module]')]
    placed(a, 0)
    placed(b, 200)
    await dropAt(host.querySelector('[data-group="g"]')!, 20, {
      types: ['application/x-brainspace-item'],
      getData: () => JSON.stringify({ kind: 'note', path: 'Spanish/Week 1/Verbs.md' }),
      dropEffect: ''
    })
    expect(moveNote).toHaveBeenCalledWith('Spanish/Week 1/Verbs.md', 'Spanish')
    expect(space.get()!.groups[0].modules.map((m) => ('path' in m ? m.path : m.id))).toEqual(['Spanish/Verbs.md', 'a', 'b'])
  })
})

it('shows a picture large when it is clicked, and a picture file too', async () => {
  Object.assign((window as unknown as { api: object }).api, {
    noteFiles: () => Promise.resolve([{ path: 'Spanish/Photo.jpg', name: 'Photo.jpg', bytes: 1 }])
  })
  await withSpace({
    color: 'sky',
    pattern: 'dots',
    groups: [
      {
        id: 'g',
        title: 'Pictures',
        collapsed: false,
        modules: [
          { id: 'i', kind: 'image', image: 'board.png', size: 'medium', w: 2, collapsed: false },
          { id: 'p', kind: 'file', path: 'Spanish/Photo.jpg', w: 1, collapsed: false }
        ]
      }
    ]
  })
  act(() => host.querySelector<HTMLImageElement>('img[src*="board.png"]')!.click())
  expect(document.querySelector('[role="dialog"] img')?.getAttribute('src')).toContain('board.png')
  act(() => document.querySelector<HTMLButtonElement>('[role="dialog"] button[aria-label="Close"]')!.click())
  await settle()
  act(() => host.querySelector<HTMLElement>('[title^="Photo.jpg"]')!.click())
  expect(document.querySelector('[role="dialog"] img')?.getAttribute('src')).toContain('Photo.jpg')
})

it('keeps which folders of a folder module are open in the settings', async () => {
  const setSetting = vi.fn(() => Promise.resolve())
  const notesDeep: NoteEntry[] = [
    { kind: 'folder', path: 'Spanish', name: 'Spanish', children: [{ kind: 'folder', path: 'Spanish/Week 1', name: 'Week 1', children: [{ kind: 'folder', path: 'Spanish/Week 1/Kept', name: 'Kept', children: [] }] }] }
  ]
  Object.assign((window as unknown as { api: object }).api, { noteTree: () => Promise.resolve(notesDeep), setSetting })
  await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Weeks', collapsed: false, modules: [{ id: 'f', kind: 'folder', path: 'Spanish/Week 1', w: 2, collapsed: false }] }] })
  act(() => button('Unfold Kept').click())
  expect(setSetting).toHaveBeenCalledWith('spaceOpenFolders', expect.arrayContaining(['Spanish/Week 1/Kept']))
})

it('changes the look of a space in its settings overlay', async () => {
  const space = await withSpace({ color: 'sky', pattern: 'dots', groups: [] })
  await spaceAction('Space settings')
  await settle()
  const dialog = document.querySelector('[role="dialog"]')!
  expect([...dialog.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).toEqual(['Look', 'Studying', 'Space'])
  act(() => dialog.querySelector<HTMLButtonElement>('[aria-label="Mint"]')!.click())
  expect(space.get()?.color).toBe('mint')
})

it('opens the look of the space from the icon in its header, whatever section was open before', async () => {
  await withSpace({ color: 'sky', pattern: 'dots', groups: [] })
  const icon = (): HTMLButtonElement => document.querySelector('[aria-label="Change the icon and look"]')!
  const tab = (name: string): HTMLElement => [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent === name)!
  act(() => icon().click())
  await settle()
  expect(tab('Look').getAttribute('aria-selected')).toBe('true')
  act(() => tab('Studying').click())
  act(() => document.querySelector<HTMLButtonElement>('[aria-label="Close space settings"]')!.click())
  await settle()
  act(() => icon().click())
  await settle()
  expect(tab('Look').getAttribute('aria-selected')).toBe('true')
})

it('gives a space an icon from Lucide in its settings, found by a word, and takes it back to the default', async () => {
  const space = await withSpace({ color: 'sky', pattern: 'dots', groups: [] })
  await spaceAction('Space settings')
  await vi.waitFor(() => expect(document.querySelector('[aria-label="FlaskConical"]')).not.toBeNull())
  const search = document.querySelector<HTMLInputElement>('input[aria-label="Search the icons"]')!
  act(() => {
    Reflect.set(Object.getPrototypeOf(search) as object, 'value', 'telescope', search)
    search.dispatchEvent(new Event('input', { bubbles: true }))
  })
  act(() => document.querySelector<HTMLButtonElement>('[aria-label="Telescope"]')!.click())
  expect(space.get()!.icon).toBe('Telescope')
  act(() => button('Default').click())
  expect(space.get()).not.toHaveProperty('icon')
})

it('keeps widget selections across search and categories and adds them in one undo step', async () => {
  const space = await withSpace({ color: 'plain', pattern: 'none', groups: [{ id: 'g', title: 'Overview', collapsed: false, modules: [] }] })
  act(() => button('Add widget').click())
  await settle()
  const widget = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent?.startsWith(label))
  act(() => button('Insights').click())
  act(() => widget('Progress')!.click())
  act(() => widget('Statistics')!.click())
  act(() => button('Notes & files').click())
  act(() => button('Deselect Progress').click())
  const search = document.querySelector<HTMLInputElement>('[aria-label="Search widgets"]')!
  act(() => {
    Reflect.set(Object.getPrototypeOf(search) as object, 'value', 'to-do', search)
    search.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(widget('Image')).toBeUndefined()
  act(() => widget('To-do list')!.click())
  expect(space.get()?.groups[0].modules).toHaveLength(0)
  act(() => button('Add 2 widgets').click())
  await settle()
  expect(space.get()?.groups[0].modules.map((m) => m.kind)).toEqual(['stats', 'todo'])
  act(() => button('Undo').click())
  await settle()
  expect(space.get()?.groups[0].modules).toHaveLength(0)
})

it('lets a new space take its first deck without editing the layout', async () => {
  const moveDeckToFolder = vi.fn().mockResolvedValue(undefined)
  Object.assign(window.api, {
    noteTree: () => Promise.resolve([{ kind: 'folder', name: 'Spanish', path: 'Spanish', children: [] }]),
    noteFiles: () => Promise.resolve([]),
    createDeck: () => Promise.resolve({ id: 8 }),
    moveDeckToFolder
  })
  const space = await withSpace({ color: 'plain', pattern: 'none', groups: [
    { id: 'g', title: 'Overview', collapsed: false, modules: [{ id: 's', kind: 'stats', w: 4, collapsed: false }] }
  ] }, [])
  act(() => button('New deck').click())
  await settle()
  const input = document.querySelector<HTMLInputElement>('[aria-label="Name of the new deck"]')!
  act(() => {
    Reflect.set(Object.getPrototypeOf(input) as object, 'value', 'Tenses', input)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  act(() => input.form!.requestSubmit())
  await settle()
  expect(moveDeckToFolder).toHaveBeenCalledWith(8, 'Spanish')
  expect(space.get()?.groups[0].modules[1]).toMatchObject({ kind: 'deck', deckId: 8 })
})

it('adds a widget without a separate edit mode', async () => {
  await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Things', collapsed: false, modules: [] }] })
  act(() => button('Add widget').click())
  await settle()
  act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent?.startsWith('Text'))!.click())
  act(() => button('Add 1 widget').click())
  await settle()
  expect(host.querySelector('[data-kind="text"]')).not.toBeNull()
  expect(host.textContent).not.toContain('Edit layout')
})

it('moves a note module into a folder row it is dragged onto, and makes a new folder from two modules', async () => {
  const notesTwo: NoteEntry[] = [
    {
      kind: 'folder',
      path: 'Spanish',
      name: 'Spanish',
      children: [
        { kind: 'folder', path: 'Spanish/Week 1', name: 'Week 1', children: [{ kind: 'folder', path: 'Spanish/Week 1/Inner', name: 'Inner', children: [] }] },
        { kind: 'note', path: 'Spanish/Nouns.md', name: 'Nouns' },
        { kind: 'note', path: 'Spanish/Verbs.md', name: 'Verbs' }
      ]
    }
  ]
  const moveNote = vi.fn((path: string, folder: string) => Promise.resolve(`${folder}/${path.split('/').at(-1)}`))
  const createNoteFolder = vi.fn((parent: string, name: string) => Promise.resolve(`${parent}/${name}`))
  Object.assign((window as unknown as { api: object }).api, { noteTree: () => Promise.resolve(notesTwo), moveNote, createNoteFolder })
  const space = await withSpace({
    color: 'sky',
    pattern: 'dots',
    groups: [
      {
        id: 'g',
        title: 'Things',
        collapsed: false,
        modules: [
          { id: 'week', kind: 'folder', path: 'Spanish/Week 1', w: 2, collapsed: false },
          { id: 'nouns', kind: 'note', path: 'Spanish/Nouns.md', w: 1, collapsed: false },
          { id: 'verbs', kind: 'note', path: 'Spanish/Verbs.md', w: 1, collapsed: false }
        ]
      }
    ]
  })
  const drop = async (target: Element, item: object): Promise<void> => {
    for (const type of ['dragover', 'drop']) {
      const event = new Event(type, { bubbles: true, cancelable: true })
      Object.assign(event, { dataTransfer: { types: ['application/x-brainspace-item'], getData: () => JSON.stringify(item), dropEffect: '' } })
      act(() => {
        target.dispatchEvent(event)
      })
    }
    await settle()
    await settle()
  }
  const row = [...host.querySelectorAll('[data-folder="Spanish/Week 1/Inner"]')][0]
  await drop(row, { kind: 'note', path: 'Spanish/Nouns.md' })
  expect(moveNote).toHaveBeenCalledWith('Spanish/Nouns.md', 'Spanish/Week 1/Inner')
  expect(space.get()!.groups[0].modules.map((m) => m.id)).toEqual(['week', 'verbs'])

  // two modules on each other: a folder called New folder takes the place of the one dropped on
  await drop(host.querySelector('[data-module="verbs"]')!, { kind: 'note', path: 'Spanish/Nouns.md' })
  expect(createNoteFolder).toHaveBeenCalledWith('Spanish', 'New folder')
})

it('takes the insert mark away when a drag ends, however it ends', async () => {
  await withSpace({
    color: 'sky',
    pattern: 'dots',
    groups: [{ id: 'g', title: 'Things', collapsed: false, modules: [{ id: 'a', kind: 'text', html: '<p>A</p>', w: 1, collapsed: false }] }]
  })
  const module = host.querySelector('[data-module="a"]')!
  Object.assign(module, { getBoundingClientRect: () => ({ left: 0, right: 100, top: 0, bottom: 100, width: 100, height: 100, x: 0, y: 0 }) })
  const over = new MouseEvent('dragover', { bubbles: true, cancelable: true, clientX: 10, clientY: 50 })
  Object.assign(over, { dataTransfer: { types: ['Files'], items: [], files: [], dropEffect: '' } })
  act(() => {
    module.dispatchEvent(over)
  })
  expect(host.querySelector('[class*="drop-before"]')).not.toBeNull()
  act(() => {
    window.dispatchEvent(new Event('dragend'))
  })
  expect(host.querySelector('[class*="drop-before"]')).toBeNull()
})

it('drags a picture of the space into a folder, where it becomes a file', async () => {
  const saveNoteFile = vi.fn((folder: string, name: string) => Promise.resolve(`${folder}/${name}`))
  Object.assign((window as unknown as { api: object }).api, { saveNoteFile })
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ arrayBuffer: () => Promise.resolve(new Uint8Array([1, 2, 3]).buffer) })))
  const space = await withSpace({
    color: 'sky',
    pattern: 'dots',
    groups: [
      {
        id: 'g',
        title: 'Things',
        collapsed: false,
        modules: [
          { id: 'week', kind: 'folder', path: 'Spanish/Week 1', w: 2, collapsed: false },
          { id: 'pic', kind: 'image', image: 'board.png', size: 'medium', w: 2, collapsed: false }
        ]
      }
    ]
  })
  const picture = host.querySelector<HTMLElement>('[data-module="pic"]')!
  expect(picture.getAttribute('draggable')).toBe('true')
  let carried = ''
  const start = new Event('dragstart', { bubbles: true, cancelable: true })
  Object.assign(start, { clientX: 0, clientY: 0, dataTransfer: { setData: (_t: string, v: string) => (carried = v), setDragImage: () => {}, types: [] } })
  act(() => {
    picture.dispatchEvent(start)
  })
  expect(JSON.parse(carried)).toMatchObject({ kind: 'image', id: 'pic', image: 'board.png' })
  const week = host.querySelector('[data-module="week"]')!
  for (const type of ['dragover', 'drop']) {
    const event = new Event(type, { bubbles: true, cancelable: true })
    Object.assign(event, { dataTransfer: { types: ['application/x-brainspace-item'], getData: () => carried, dropEffect: '' } })
    act(() => {
      week.dispatchEvent(event)
    })
  }
  await vi.waitFor(() => expect(saveNoteFile).toHaveBeenCalledWith('Spanish/Week 1', 'board.png', expect.any(Blob)))
  await settle()
  expect(space.get()!.groups[0].modules.map((m) => m.id)).toEqual(['week'])
  vi.unstubAllGlobals()
})

describe('undo', () => {
  const undoButton = (): HTMLButtonElement => button('Undo')
  const undo = async (): Promise<void> => {
    act(() => undoButton().click())
    await settle()
    await settle()
  }

  it('takes back changes of the layout one by one, the newest first, typing in one heading as one', async () => {
    const space = await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Week 1', collapsed: false, modules: [] }] })
    expect(undoButton().disabled).toBe(true)
      act(() => button('Add to Week 1').click())
    await settle()
    act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent?.startsWith('Statistics'))!.click())
    act(() => button('Add 1 widget').click())
    await settle()
    act(() => { host.querySelector('[data-group="g"] h2')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })) })
    const heading = host.querySelector<HTMLInputElement>('input[aria-label="Group heading"]')!
    for (const title of ['Week 1!', 'Week 1!!']) {
      act(() => {
        Reflect.set(Object.getPrototypeOf(heading) as object, 'value', title, heading)
        heading.dispatchEvent(new Event('input', { bubbles: true }))
      })
    }
    act(() => button('Collapse Week 1!!').click())
    expect(space.get()!.groups[0]).toMatchObject({ title: 'Week 1!!', collapsed: true })
    expect(undoButton().title).toContain('Renamed the group “Week 1”')

    await undo()
    expect(space.get()!.groups[0]).toMatchObject({ title: 'Week 1', collapsed: true })
    expect(space.get()!.groups[0].modules.map((m) => m.kind)).toEqual(['stats'])
    await undo()
    expect(space.get()!.groups[0].modules).toEqual([])
    expect(undoButton().disabled).toBe(true)
  })

  it('undoes here only what was changed here or offered by a toast', async () => {
    pushUndo({ label: 'Added “Text”', space: 'Physics', undo: () => {} })
    await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Week 1', collapsed: false, modules: [] }] })
    expect(undoButton().disabled).toBe(true)
    act(() => {
      pushUndo({ label: 'Deleted “Verbs”', undo: () => {} })
    })
    expect(undoButton().disabled).toBe(false)
    expect(undoButton().title).toContain('Deleted “Verbs”')
  })

  it('unfolds a folded group when something is added to it', async () => {
    const space = await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Week 1', collapsed: true, modules: [] }] })
      act(() => button('Add widget').click())
    await settle()
    act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent?.startsWith('Statistics'))!.click())
    act(() => button('Add 1 widget').click())
    await settle()
    expect(space.get()!.groups[0]).toMatchObject({ collapsed: false, modules: [{ kind: 'stats' }] })
    expect(button('Collapse Week 1')).toBeDefined()
  })

  it('puts a deleted file back out of the Trash, with its module', async () => {
    const deleteNote = vi.fn(() => Promise.resolve(7))
    const restoreNote = vi.fn(() => Promise.resolve('Spanish/Slides 1.pdf'))
    Object.assign((window as unknown as { api: object }).api, { deleteNote, restoreNote })
    const space = await withSpace({
      color: 'sky',
      pattern: 'dots',
      groups: [{ id: 'g', title: 'Slides', collapsed: false, modules: [{ id: 'x', kind: 'file', path: 'Spanish/Slides 1.pdf', w: 1, collapsed: false }] }]
    })
    act(() => {
      host.querySelector<HTMLElement>('[title^="Slides 1.pdf"]')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }))
    })
    act(() => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].find((b) => b.textContent === 'Delete file…')!.click())
    act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === 'Delete')!.click())
    await settle()
    expect(space.get()!.groups[0].modules).toEqual([])
    expect(undoButton().title).toContain('Moved “Slides 1.pdf” to the Trash')
    await undo()
    expect(restoreNote).toHaveBeenCalledWith(7)
    expect(space.get()!.groups[0].modules.map((m) => m.id)).toEqual(['x'])
  })

  it('moves a note back out of the folder it was dragged into, and its module comes back', async () => {
    const moveNote = vi.fn((path: string, folder: string) => Promise.resolve(`${folder}/${path.split('/').at(-1)}`))
    Object.assign((window as unknown as { api: object }).api, { moveNote })
    const space = await withSpace({
      color: 'sky',
      pattern: 'dots',
      groups: [
        {
          id: 'g',
          title: 'Things',
          collapsed: false,
          modules: [
            { id: 'week', kind: 'folder', path: 'Spanish/Week 1', w: 2, collapsed: false },
            { id: 'nouns', kind: 'note', path: 'Spanish/Nouns.md', w: 2, collapsed: false }
          ]
        }
      ]
    })
    const carried = JSON.stringify({ kind: 'note', path: 'Spanish/Nouns.md' })
    for (const type of ['dragover', 'drop']) {
      const event = new Event(type, { bubbles: true, cancelable: true })
      Object.assign(event, { dataTransfer: { types: ['application/x-brainspace-item'], getData: () => carried, dropEffect: '' } })
      act(() => {
        host.querySelector('[data-module="week"]')!.dispatchEvent(event)
      })
    }
    await settle()
    await settle()
    expect(space.get()!.groups[0].modules.map((m) => m.id)).toEqual(['week'])
    expect(undoButton().title).toContain('Moved “Nouns” into “Week 1”')

    await undo()
    expect(moveNote).toHaveBeenLastCalledWith('Spanish/Week 1/Nouns.md', 'Spanish')
    expect(space.get()!.groups[0].modules.map((m) => m.id)).toEqual(['week', 'nouns'])
  })

  it('takes a new deck away again only while it has no cards', async () => {
    let cards = 0
    const deleteDeck = vi.fn(() => Promise.resolve(1))
    Object.assign((window as unknown as { api: object }).api, {
      createDeck: (name: string) => Promise.resolve({ ...decks[0], id: 9, name }),
      moveDeckToFolder: () => Promise.resolve(),
      decks: () => Promise.resolve([{ ...decks[0], id: 9, name: 'Irregular', total: cards }]),
      deleteDeck
    })
    const space = await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Decks', collapsed: false, modules: [] }] })
      const makeDeck = async (): Promise<void> => {
      act(() => button('Add widget').click())
      await settle()
      act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent?.startsWith('New deck'))!.click())
      const name = document.querySelector<HTMLInputElement>('[role="dialog"] input')!
      act(() => {
        Reflect.set(Object.getPrototypeOf(name) as object, 'value', 'Irregular', name)
        name.dispatchEvent(new Event('input', { bubbles: true }))
      })
      act(() => name.form!.requestSubmit())
      await settle()
      await settle()
    }
    await makeDeck()
    expect(space.get()!.groups[0].modules).toMatchObject([{ kind: 'deck', deckId: 9 }])
    expect(undoButton().title).toContain('Made the deck “Irregular”')
    await undo()
    expect(deleteDeck).toHaveBeenCalledWith(9)
    expect(space.get()!.groups[0].modules).toEqual([])

    await makeDeck()
    cards = 3
    await undo()
    expect(deleteDeck).toHaveBeenCalledTimes(1)
  })
})

describe('a folder as a whole', () => {
  it('studies all its decks together, with what is due', async () => {
    const onStudyAll = vi.fn()
    act(() => root.render(<FolderPage decks={decks} path="Spanish" onOpenDeck={vi.fn()} onOpenNote={vi.fn()} onOpenFolder={vi.fn()} onStudyAll={onStudyAll} />))
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(host.textContent).toContain('Study (4)')
    act(() => button('Study (4)').click())
    expect(onStudyAll).toHaveBeenCalledWith([1])
  })

})

it('studies the decks of a folder module from a small button at its top', async () => {
  const onStudyFolder = vi.fn()
  const verbs = { ...decks[0], id: 3, name: 'Verbs', folderPath: 'Spanish/Week 1', total: 2 }
  await withSpace(
    { color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Weeks', collapsed: false, modules: [{ id: 'f', kind: 'folder', path: 'Spanish/Week 1', w: 2, collapsed: false }] }] },
    [...decks, verbs],
    { onStudyFolder }
  )
  act(() => button('Study Week 1 (4)').click())
  expect(onStudyFolder).toHaveBeenCalledWith('Spanish/Week 1', [3])
})

describe('stat and action modules', () => {
  const group = (modules: { id: string; kind: string; [key: string]: unknown }[]): Space =>
    ({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Weeks', collapsed: false, modules: modules.map((m) => ({ w: 1, collapsed: false, ...m })) }] }) as Space

  it('shows the parts of the statistics on their own', async () => {
    await withSpace(group([{ id: 't', kind: 'tiles', w: 4 }, { id: 'c', kind: 'counts', w: 2 }, { id: 'p', kind: 'progress', w: 4 }]))
    expect(host.querySelector('[data-module="t"]')?.textContent).toContain('Due today')
    expect(host.querySelector('[data-module="c"]')?.textContent).toContain('New')
    expect(host.querySelector('[data-module="p"]')?.textContent).toContain('Well known')
  })

  it('names the parts of what is due above the statistics', async () => {
    await withSpace(group([{ id: 's', kind: 'stats', w: 4 }]))
    const text = host.querySelector('[data-module="s"]')?.textContent
    expect(text).toContain('3 new · 0 learning · 1 review')
    expect(text).toContain('4Due today')
  })

  it('makes the decks of the space new again from the menu of the statistics, without a button for it', async () => {
    const onForgetAll = vi.fn()
    const started = decks.map((d) => ({ ...d, total: 5, progress: { ...d.progress, young: 5 } }))
    await withSpace(group([{ id: 's', kind: 'stats', w: 4 }]), started, { onForgetAll })
    expect(button('Forget & relearn…')).toBeUndefined()
    act(() => void button('Options for Statistics').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })))
    await settle()
    act(() => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent.trim() === 'Forget & relearn…')!.click())
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(document.body.textContent).toContain('Forget & relearn “Spanish”?')
    act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === 'Forget & relearn')!.click())
    expect(onForgetAll).toHaveBeenCalledWith([started[0]])
  })

  it('studies the decks of its group from a button in the group', async () => {
    const onStudyAll = vi.fn()
    await withSpace(group([{ id: 'd', kind: 'deck', deckId: 1 }, { id: 's', kind: 'study' }]), decks, { onStudyAll })
    act(() => button('Study (4)').click())
    expect(onStudyAll).toHaveBeenCalledWith([1])
  })

  it('makes the decks of its group new again, after asking', async () => {
    const onForgetAll = vi.fn()
    const started = decks.map((d) => ({ ...d, total: 5, progress: { ...d.progress, young: 5 } }))
    await withSpace(group([{ id: 'd', kind: 'deck', deckId: 1 }, { id: 'f', kind: 'forget' }]), started, { onForgetAll })
    act(() => button('Forget & relearn…').click())
    expect(document.body.textContent).toContain('Forget & relearn “Weeks”?')
    expect(onForgetAll).not.toHaveBeenCalled()
    act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === 'Forget & relearn')!.click())
    expect(onForgetAll).toHaveBeenCalledWith([started[0]])
  })
})


describe('importing and exporting a folder or a space', () => {
  const result = { kind: 'deck', name: 'Nouns', into: 'Spanish', folder: null, isSpace: false, deckIds: [9], cards: 2, stayed: 0, undoToken: 4, skipped: [] }
  const spaceWithFolder = (): Space => ({
    color: 'sky',
    pattern: 'dots',
    groups: [{ id: 'g', title: 'Weeks', collapsed: false, modules: [{ id: 'w', kind: 'folder', path: 'Spanish/Week 1', w: 2, collapsed: false }] }]
  })

  it('has Import and Export on the page of a plain folder', async () => {
    const importIntoFolder = vi.fn(() => Promise.resolve(result))
    const exportFolder = vi.fn(() => Promise.resolve({ path: '/tmp/Spanish.bsspace', decks: 2, notes: 3, files: 1 }))
    Object.assign((window as unknown as { api: object }).api, { importIntoFolder, exportFolder })
    const onImported = vi.fn()
    const notify = vi.fn()
    act(() => root.render(<FolderPage decks={decks} path="Spanish" onOpenDeck={vi.fn()} onOpenNote={vi.fn()} onOpenFolder={vi.fn()} onImported={onImported} notify={notify} />))
    await settle()
    act(() => button('Import').click())
    await settle()
    expect(importIntoFolder).toHaveBeenCalledWith('Spanish')
    expect(onImported).toHaveBeenCalledWith(result)
    act(() => button('Export').click())
    await settle()
    expect(exportFolder).toHaveBeenCalledWith('Spanish')
    expect(notify).toHaveBeenCalledWith('Exported “Spanish” (2 decks, 3 notes, 1 file)')
  })

  it('has Import and Export at the top right of a space', async () => {
    const importIntoFolder = vi.fn(() => Promise.resolve(null))
    const exportFolder = vi.fn(() => Promise.resolve(null))
    Object.assign((window as unknown as { api: object }).api, { importIntoFolder, exportFolder })
    await withSpace(spaceWithFolder())
    await spaceAction('Import')
    await spaceAction('Export')
    expect(importIntoFolder).toHaveBeenCalledWith('Spanish')
    expect(exportFolder).toHaveBeenCalledWith('Spanish')
  })

  it('offers export on a deck and on a folder in a folder module, with a right-click', async () => {
    const exportFolder = vi.fn(() => Promise.resolve(null))
    Object.assign((window as unknown as { api: object }).api, { exportFolder, importIntoFolder: vi.fn(() => Promise.resolve(null)) })
    const verbs = { ...decks[0], id: 3, name: 'Verbs', folderPath: 'Spanish/Week 1', total: 2 }
    await withSpace(spaceWithFolder(), [...decks, verbs])
    const row = [...host.querySelectorAll<HTMLElement>('[data-module="w"] [draggable="true"]')].find((el) => el.textContent?.includes('Verbs'))!
    act(() => {
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }))
    })
    expect([...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].map((b) => b.textContent)).toContain('Export deck file (.bsdeck)…')
    act(() => document.body.click())
    const module = host.querySelector<HTMLElement>('[data-module="w"]')!
    act(() => {
      module.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }))
    })
    const items = [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')]
    expect(items.map((b) => b.textContent)).toContain('Export folder (.bsspace)…')
    act(() => items.find((b) => b.textContent === 'Export folder (.bsspace)…')!.click())
    expect(exportFolder).toHaveBeenCalledWith('Spanish/Week 1')
  })

  it('imports a dropped deck file, space file or Anki package instead of copying it, and copies the rest', async () => {
    const importFileInto = vi.fn(() => Promise.resolve(result))
    const saveNoteFile = vi.fn((_f: string, name: string) => Promise.resolve(`Spanish/${name}`))
    Object.assign((window as unknown as { api: object }).api, { importFileInto, saveNoteFile })
    const onImported = vi.fn()
    const space = twoTextsSpace()
    act(() =>
      root.render(
        <FolderPage decks={decks} path="Spanish" onOpenDeck={vi.fn()} onOpenNote={vi.fn()} onOpenFolder={vi.fn()} space={space} spaceDefaults={DEFAULT_SPACE_DEFAULTS} onImported={onImported} />
      )
    )
    await settle()
    const deckFile = new File(['d'], 'Nouns.bsdeck')
    const slides = new File(['p'], 'Week 3.pdf', { type: 'application/pdf' })
    const event = (type: string): MouseEvent => Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 150, clientY: 50 }), { dataTransfer: { types: ['Files'], items: [], files: [deckFile, slides], dropEffect: '' } })
    const group = host.querySelector('[data-group="g"]')!
    for (const type of ['dragover', 'drop']) act(() => void group.dispatchEvent(event(type)))
    await settle()
    await settle()
    expect(importFileInto).toHaveBeenCalledWith(deckFile, 'Nouns.bsdeck', 'Spanish')
    expect(onImported).toHaveBeenCalledWith(result)
    expect(saveNoteFile).toHaveBeenCalledTimes(1)
    expect(saveNoteFile.mock.calls[0][1]).toBe('Week 3.pdf')
  })
})

const twoTextsSpace = (): Space => ({
  color: 'sky',
  pattern: 'dots',
  groups: [{ id: 'g', title: 'Things', collapsed: false, modules: [{ id: 'a', kind: 'text', html: '<p>A</p>', w: 1, collapsed: false }] }]
})

it('shows the activity of the decks of the space only', async () => {
  const heatmap = vi.fn(() => Promise.resolve({ days: [], today: { cards: 0, ms: 0 }, dailyAverage: 0, daysLearned: 0, longestStreak: 0, currentStreak: 0 }))
  Object.assign((window as unknown as { api: object }).api, { heatmap })
  await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Activity', collapsed: false, modules: [{ id: 'h', kind: 'heatmap', w: 4, collapsed: false }] }] })
  await settle()
  expect(heatmap).toHaveBeenCalledWith([1])
})

it('lists the bookmarked cards of the decks of the space in a module, and says so when there are none', async () => {
  const card = { id: 1, deckId: 1, deckName: 'Grammar', front: 'essere', back: 'to be', tags: '', variants: [], suspended: false, kind: 'new', due: 0, reps: 0, lapses: 0, bookmarked: true }
  const searchCards = vi.fn(() => Promise.resolve([card]))
  Object.assign((window as unknown as { api: object }).api, { searchCards })
  const space = { color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Marked', collapsed: false, modules: [{ id: 'b', kind: 'bookmarks', w: 4, collapsed: false }] }] } as const
  await withSpace(space as never)
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400))
  })
  expect(searchCards).toHaveBeenCalledWith('is:bookmarked', [1], expect.any(Number))
  expect(host.textContent).toContain('essere')
  expect(host.textContent).toContain('1 bookmarked card')
  expect(host.textContent).not.toContain('No card is bookmarked here')

  searchCards.mockImplementation(() => Promise.resolve([]))
  await withSpace(space as never)
  // before the list has answered, it says nothing yet
  expect(host.textContent).not.toContain('No card is bookmarked here')
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400))
  })
  expect(host.textContent).toContain('No card is bookmarked here')
  expect(host.textContent).toContain('0 bookmarked cards')
  expect(host.textContent).not.toContain('No cards match')
})

it('gives a plug-in block the decks of the space and of its group, within the space', async () => {
  setPluginInfos([{ id: 'a', name: 'Study time', icon: null } as PluginInfo])
  registry.markLoaded('a', Date.now() - 60_000)
  const seen = vi.fn()
  registrationsFor('a', ['dashboard.block'], registry).dashboardBlock({
    id: 'time',
    title: 'Time',
    render: ({ deckIds, groupDeckIds }) => {
      seen(deckIds, groupDeckIds)
      return <p>plug-in block</p>
    }
  })
  const modules = [
    { id: 'p', kind: 'plugin', pluginId: 'a', blockId: 'time', w: 2, collapsed: false },
    { id: 'd', kind: 'deck', deckId: 1, w: 1, collapsed: false },
    { id: 'o', kind: 'deck', deckId: 2, w: 1, collapsed: false }
  ]
  await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Time', collapsed: false, modules }] } as never)
  expect(host.textContent).toContain('plug-in block')
  expect(seen).toHaveBeenLastCalledWith([1], [1])
  act(() => void host.querySelector('button[aria-label="Options for Time"]')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })))
  expect(document.querySelector('[role="menu"]')?.textContent).toContain('Plug-in: Study time')
})

it('says in Add widget what a plug-in widget shows and which plug-in it is from', async () => {
  const register = registrationsFor('a', ['dashboard.block'], registry)
  register.dashboardBlock({ id: 'time', title: 'Time', description: 'How long you studied.', preview: 'data:image/webp;base64,AAAA', render: () => null })
  register.dashboardBlock({ id: 'plain', title: 'Plain', render: () => null })
  await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Time', collapsed: false, modules: [] }] } as never)
  act(() => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Add widget')!.click())
  await act(async () => {
    await Promise.resolve()
  })
  act(() => setPluginInfos([{ id: 'a', name: 'Study time', icon: 'data:image/svg+xml,icon' } as PluginInfo]))
  const tile = (title: string) => [...document.querySelectorAll('button')].find((b) => b.querySelector('strong')?.textContent === title)!
  expect(tile('Time').textContent).toContain('Plug-in: Study time')
  expect(tile('Time').textContent).toContain('How long you studied.')
  expect(tile('Time').querySelector('img')?.getAttribute('src')).toBe('data:image/svg+xml,icon')
  expect(tile('Plain').textContent).toContain('Its plug-in gives no description.')
  vi.useFakeTimers()
  try {
    act(() => tile('Time').focus())
    act(() => void vi.advanceTimersByTime(400))
  } finally {
    vi.useRealTimers()
  }
  const preview = document.querySelector<HTMLImageElement>('img[alt="Preview of Time"]')
  expect(preview?.getAttribute('src')).toBe('data:image/webp;base64,AAAA')
  const focused = tile('Time')
  expect(document.activeElement).toBe(focused)
  act(() => void preview!.dispatchEvent(new Event('error')))
  expect(document.querySelector('img[alt="Preview of Time"]')).toBeNull()
  expect(tile('Time')).toBe(focused)
  expect(document.activeElement).toBe(focused)
  expect(tile('Time').textContent).toContain('How long you studied.')
})

describe('daily limits of a folder', () => {
  const settle = () =>
    act(async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve()
    })
  const button = (text: string): HTMLButtonElement => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!

  it('shows the limits that are set, and nothing for a folder without', async () => {
    await show('Spanish')
    expect(host.querySelector('.dash-title')?.textContent).not.toContain('limit')
    Object.assign((window as unknown as { api: object }).api, { getFolderOptions: () => Promise.resolve({ newPerDay: 10, reviewsPerDay: null }) })
    await show('Spanish/Week 1')
    await settle()
    expect(host.querySelector('.dash-title')?.textContent).toContain('limit 10 new a day')
  })

  it('shows the counts studying the folder has, within the room the limits leave', async () => {
    act(() =>
      root.render(
        <FolderRoomsContext.Provider value={{ Spanish: { new: 0, review: 0 } }}>
          <FolderPage decks={decks.map((d) => ({ ...d, folderPath: 'Spanish', counts: { new: 5, learning: 0, review: 2 } }))} path="Spanish" onOpenDeck={vi.fn()} onOpenNote={vi.fn()} onOpenFolder={vi.fn()} />
        </FolderRoomsContext.Provider>
      )
    )
    await settle()
    expect(button('Daily limits')).toBeDefined()
    expect([...document.querySelectorAll('button')].some((b) => b.textContent?.trim().startsWith('Study ('))).toBe(false)
    act(() =>
      root.render(
        <FolderRoomsContext.Provider value={{ Spanish: { new: 1, review: null } }}>
          <FolderPage decks={decks.map((d) => ({ ...d, folderPath: 'Spanish', counts: { new: 5, learning: 0, review: 2 } }))} path="Spanish" onOpenDeck={vi.fn()} onOpenNote={vi.fn()} onOpenFolder={vi.fn()} />
        </FolderRoomsContext.Provider>
      )
    )
    await settle()
    expect([...document.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith('Study ('))?.textContent).toContain('Study (3)')
  })

  it('opens the limits, saves what was typed and empties a field for no limit', async () => {
    const setFolderOptions = vi.fn(() => Promise.resolve())
    Object.assign((window as unknown as { api: object }).api, {
      getFolderOptions: () => Promise.resolve({ newPerDay: 5, reviewsPerDay: null }),
      setFolderOptions
    })
    await show('Spanish')
    act(() => button('Daily limits').click())
    await settle()
    const [fresh, reviews] = ['New cards per day', 'Max reviews per day'].map((label) => document.querySelector<HTMLInputElement>(`.modal input[aria-label="${label}"]`)!)
    expect([fresh.value, reviews.value]).toEqual(['5', ''])

    const type = (input: HTMLInputElement, value: string): void => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      act(() => {
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
    }
    type(fresh, '')
    type(reviews, '40')
    await act(async () => {
      button('Save').click()
      await Promise.resolve()
    })
    expect(setFolderOptions).toHaveBeenCalledWith('Spanish', { newPerDay: null, reviewsPerDay: 40 })
  })

  it('sets both limits with a preset, and saves nothing before Save', async () => {
    const setFolderOptions = vi.fn(() => Promise.resolve())
    Object.assign((window as unknown as { api: object }).api, {
      getFolderOptions: () => Promise.resolve({ newPerDay: null, reviewsPerDay: null }),
      setFolderOptions
    })
    await show('Spanish')
    act(() => button('Daily limits').click())
    await settle()
    const preset = (name: string): HTMLButtonElement => [...document.querySelectorAll<HTMLButtonElement>('.modal [aria-pressed]')].find((b) => b.querySelector('strong')?.textContent === name)!
    expect(preset('No limit').getAttribute('aria-pressed')).toBe('true')
    act(() => preset('Focused').click())
    expect(preset('Focused').getAttribute('aria-pressed')).toBe('true')
    expect(setFolderOptions).not.toHaveBeenCalled()
    await act(async () => {
      button('Save').click()
      await Promise.resolve()
    })
    expect(setFolderOptions).toHaveBeenCalledWith('Spanish', { newPerDay: 20, reviewsPerDay: 200 })
  })
})

it('shows a new group in a space that has no study material yet', async () => {
  Object.assign((window as unknown as { api: object }).api, {
    noteTree: () => Promise.resolve([{ kind: 'folder', name: 'Spanish', path: 'Spanish', children: [] }]),
    noteFiles: () => Promise.resolve([])
  })
  await withSpace(
    { color: 'sky', pattern: 'dots', groups: [{ id: STARTER_GROUP_ID, title: 'Overview', collapsed: false, modules: [{ id: 's', kind: 'stats', w: 4, collapsed: false }] }] },
    []
  )
  expect(host.textContent).toContain('Add your first study material')
  expect(host.querySelector('[data-group="overview"]')).toBeNull()
  await spaceAction('New group')
  expect(host.textContent).toContain('New group')
  expect(host.querySelector('[data-group="overview"]')).not.toBeNull()
})

it('starts an empty space from a template, and takes it back with Undo', async () => {
  Object.assign((window as unknown as { api: object }).api, {
    noteTree: () => Promise.resolve([{ kind: 'folder', name: 'Spanish', path: 'Spanish', children: [] }]),
    noteFiles: () => Promise.resolve([])
  })
  await withSpace(
    { color: 'sky', pattern: 'dots', groups: [{ id: STARTER_GROUP_ID, title: 'Overview', collapsed: false, modules: [{ id: 's', kind: 'stats', w: 4, collapsed: false }] }] },
    []
  )
  const headings = (): string[] => [...host.querySelectorAll('[data-group]')].map((g) => g.querySelector('h2')?.textContent ?? '')
  const card = (name: string): HTMLButtonElement | undefined =>
    [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Templates"] button')].find((b) => b.textContent?.startsWith(name))
  expect(card('Empty')).toBeDefined()
  act(() => card('Lecture')!.click())
  await settle()
  expect(headings()).toEqual(['Slides', 'Decks', 'Notes', 'To-dos', 'Exam'])
  expect(host.textContent).not.toContain('Add your first study material')
  expect(button('Undo').title).toContain('Applied the template “Lecture”')
  act(() => button('Undo').click())
  await settle()
  expect(headings()).toEqual([])
  expect(card('Lecture')).toBeDefined()
})

it('applies a template to a space with content from the menu, once', async () => {
  const notify = vi.fn()
  await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Decks', collapsed: false, modules: [{ id: 't', kind: 'text', html: 'Mine', w: 2, collapsed: false }] }] }, decks, { notify })
  const apply = async (): Promise<void> => {
    await spaceAction('Apply a template…')
    const cards = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] [aria-label="Templates"] button')]
    expect(cards.map((c) => c.querySelector('strong')?.textContent)).toEqual(['Lecture', 'Language', 'Exam prep'])
    act(() => cards[0].click())
    await settle()
  }
  await apply()
  const kinds = (title: string): (string | null)[] => {
    const group = [...host.querySelectorAll('[data-group]')].find((g) => g.querySelector('h2')?.textContent === title)
    return [...(group?.querySelectorAll('[data-kind]') ?? [])].map((m) => m.getAttribute('data-kind'))
  }
  expect(kinds('Decks')).toEqual(['text', 'deck'])
  expect(kinds('Slides')).toEqual(['file'])
  expect(kinds('Notes')).toEqual(['note'])
  expect(kinds('New in this space')).toEqual(['folder'])
  expect(notify).not.toHaveBeenCalled()
  await apply()
  expect(notify).toHaveBeenCalledWith('This space already has everything from “Lecture”')
  expect(kinds('Decks')).toEqual(['text', 'deck'])
  act(() => button('Undo').click())
  await settle()
  expect([...host.querySelectorAll('[data-group]')].map((g) => g.querySelector('h2')?.textContent)).toEqual(['Decks', 'New in this space'])
  expect(kinds('Decks')).toEqual(['text'])
})

it('offers only widths that change something in a list, and shows the list as tiles after one is chosen', async () => {
  const space = await withSpace({
    color: 'sky',
    pattern: 'dots',
    groups: [
      { id: 'top', title: 'Top', collapsed: false, modules: [] },
      { id: 'n', title: 'Notes', collapsed: false, modules: [{ id: 'm', kind: 'note', path: 'Spanish/Nouns.md', w: 2, collapsed: false }] }
    ]
  })
  const widths = async (): Promise<HTMLElement[]> => {
    act(() => void button('Options for Nouns').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })))
    await settle()
    return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].filter((item) => item.textContent.includes('%'))
  }
  const inList = await widths()
  expect(inList.map((item) => item.textContent.trim())).toEqual(['25%', '75%', '100%'])
  expect(inList.some((item) => item.querySelector('svg'))).toBe(false)
  act(() => inList[1].click())
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
  expect(space.get()!.groups[1].modules[0].w).toBe(3)
  const inTiles = await widths()
  expect(inTiles.map((item) => item.textContent.trim())).toEqual(['25%', '50%', '75%', '100%'])
  expect(inTiles.filter((item) => item.querySelector('svg')).map((item) => item.textContent.trim())).toEqual(['75%'])
})

it('shows a note in a list with its title once and the beginning of its text', async () => {
  Object.assign((window as unknown as { api: object }).api, { readNote: () => Promise.resolve('# Nouns\n\nThe **gender** of [[Words]].') })
  await withSpace({
    color: 'sky',
    pattern: 'dots',
    groups: [
      { id: 'top', title: 'Top', collapsed: false, modules: [] },
      { id: 'n', title: 'Notes', collapsed: false, modules: [{ id: 'm', kind: 'note', path: 'Spanish/Nouns.md', w: 2, collapsed: false }] }
    ]
  })
  const text = host.querySelector('[data-group="n"]')!.textContent
  expect(text.match(/Nouns/g)).toHaveLength(1)
  expect(text).toContain('The gender of Words.')
})

it('keeps the focus in the heading when a group is renamed from its menu', async () => {
  await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Week 1', collapsed: false, modules: [] }] })
  act(() => {
    button('Options for the group Week 1').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
  })
  await settle()
  act(() => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent?.trim() === 'Rename')!.click())
  // the menu closes, and moves the focus, on a timer
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Group heading')
})

it('does not bring back a space that became a folder while a new deck was being made', async () => {
  let made = (): void => {}
  Object.assign((window as unknown as { api: object }).api, {
    noteTree: () => Promise.resolve([{ kind: 'folder', name: 'Spanish', path: 'Spanish', children: [] }]),
    noteFiles: () => Promise.resolve([]),
    createDeck: () => new Promise<{ id: number }>((resolve) => (made = () => resolve({ id: 8 }))),
    moveDeckToFolder: () => Promise.resolve()
  })
  let space: Space | null = { color: 'plain', pattern: 'none', groups: [] }
  const render = (): void =>
    act(() =>
      root.render(
        <FolderPage
          decks={[]}
          path="Spanish"
          onOpenDeck={vi.fn()}
          onOpenNote={vi.fn()}
          onOpenFolder={vi.fn()}
          space={space}
          spaceDefaults={DEFAULT_SPACE_DEFAULTS}
          onReviseSpace={(update) => {
            if (!space) return
            space = update(space)
            render()
          }}
        />
      )
    )
  render()
  await settle()
  act(() => button('New deck').click())
  const input = document.querySelector<HTMLInputElement>('[aria-label="Name of the new deck"]')!
  act(() => {
    Reflect.set(HTMLInputElement.prototype, 'value', 'Verbs', input)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  act(() => input.form!.requestSubmit())
  space = null
  render()
  await act(async () => {
    made()
    await Promise.resolve()
  })
  await settle()
  expect(space).toBeNull()
})

it('shows the only group of an empty space when it is not the one a new space starts with', async () => {
  Object.assign((window as unknown as { api: object }).api, {
    noteTree: () => Promise.resolve([{ kind: 'folder', name: 'Spanish', path: 'Spanish', children: [] }]),
    noteFiles: () => Promise.resolve([])
  })
  await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'own', title: 'Plan', collapsed: false, modules: [{ id: 's', kind: 'stats', w: 4, collapsed: false }] }] }, [])
  expect(host.querySelector('[data-group="own"]')).not.toBeNull()
})

it('keeps a group of an empty space while its heading is renamed to that of the starting group', async () => {
  Object.assign((window as unknown as { api: object }).api, {
    noteTree: () => Promise.resolve([{ kind: 'folder', name: 'Spanish', path: 'Spanish', children: [] }]),
    noteFiles: () => Promise.resolve([])
  })
  await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'own', title: 'Plan', collapsed: false, modules: [{ id: 's', kind: 'stats', w: 4, collapsed: false }] }] }, [])
  act(() => {
    host.querySelector('[data-group="own"] h2')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  })
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Group heading"]')!
  act(() => {
    Reflect.set(HTMLInputElement.prototype, 'value', 'Overview', input)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(host.querySelector<HTMLInputElement>('input[aria-label="Group heading"]')?.value).toBe('Overview')
})

it('shows a statistics group named Overview that the learner made, also after the space is opened again', async () => {
  Object.assign((window as unknown as { api: object }).api, {
    noteTree: () => Promise.resolve([{ kind: 'folder', name: 'Spanish', path: 'Spanish', children: [] }]),
    noteFiles: () => Promise.resolve([])
  })
  await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'own', title: 'Overview', collapsed: false, modules: [{ id: 's', kind: 'stats', w: 4, collapsed: false }] }] }, [])
  expect(host.querySelector('[data-group="own"]')).not.toBeNull()
})

function pasteText(text: string, target: EventTarget = document): void {
  const data = new DataTransfer()
  data.setData('text/plain', text)
  act(() => void target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true })))
}

it('asks before a pasted link goes into the space where the pointer is, and adds it only then', async () => {
  const space = await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Videos', collapsed: false, modules: [] }] })
  act(() => void host.querySelector('[data-takes-drops]')!.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 10, clientY: 10 })))

  pasteText('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
  await settle()
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Add this link?')
  act(() => button('Cancel').click())
  await settle()
  expect(space.get()!.groups[0].modules).toEqual([])

  pasteText('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
  await settle()
  act(() => button('Add').click())
  await settle()
  expect(space.get()!.groups[0].modules).toMatchObject([{ kind: 'link', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 'youtube.com – Video', embed: true }])
})

it('offers a "Show it in the space" switch for a pasted link, on by default, and adds the link with what it says', async () => {
  const space = await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Videos', collapsed: false, modules: [] }] })
  const url = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
  act(() => void host.querySelector('[data-takes-drops]')!.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 10, clientY: 10 })))

  pasteText(url)
  await settle()
  const toggle = (): HTMLElement => document.querySelector<HTMLElement>('[role="dialog"] [role="switch"]')!
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Show it in the space')
  expect(toggle().getAttribute('aria-checked')).toBe('true')
  act(() => toggle().click())
  expect(toggle().getAttribute('aria-checked')).toBe('false')
  act(() => button('Add').click())
  await settle()
  expect(space.get()!.groups[0].modules).toMatchObject([{ kind: 'link', url, embed: false }])
})

it('shows no "Show it in the space" switch when a pasted link goes into a folder as a link file', async () => {
  const saveNoteFile = vi.fn((folder: string, name: string) => Promise.resolve(`${folder}/${name}`))
  Object.assign((window as unknown as { api: object }).api, { saveNoteFile })
  const space = await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Things', collapsed: false, modules: [] }] })
  const week = document.createElement('div')
  week.dataset.folder = 'Spanish/Week 1'
  host.appendChild(week)
  act(() => void host.querySelector('[data-takes-drops]')!.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 10, clientY: 10 })))
  const under = vi.spyOn(document, 'elementFromPoint').mockReturnValue(week)

  pasteText('https://example.org/page')
  await settle()
  under.mockRestore()
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Add this link?')
  expect(document.querySelector('[role="dialog"] [role="switch"]')).toBeNull()
  act(() => button('Add').click())
  await vi.waitFor(() => expect(saveNoteFile).toHaveBeenCalledWith('Spanish/Week 1', expect.stringMatching(/\.url$/), expect.any(Blob)))
  expect(space.get()!.groups[0].modules).toEqual([])
})

it('puts a pasted link into the folder when the pointer is on an icon of the folder', async () => {
  const saveNoteFile = vi.fn((folder: string, name: string) => Promise.resolve(`${folder}/${name}`))
  Object.assign((window as unknown as { api: object }).api, { saveNoteFile })
  const space = await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Things', collapsed: false, modules: [] }] })
  const week = document.createElement('div')
  week.dataset.folder = 'Spanish/Week 1'
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  week.appendChild(icon)
  host.appendChild(week)
  act(() => void host.querySelector('[data-takes-drops]')!.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 10, clientY: 10 })))
  const under = vi.spyOn(document, 'elementFromPoint').mockReturnValue(icon)

  pasteText('https://example.org/page')
  await settle()
  under.mockRestore()
  act(() => button('Add').click())
  await vi.waitFor(() => expect(saveNoteFile).toHaveBeenCalledWith('Spanish/Week 1', expect.stringMatching(/\.url$/), expect.any(Blob)))
  expect(space.get()!.groups[0].modules).toEqual([])
})

it('leaves pasting alone outside the space and for text that is not a link', async () => {
  await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Videos', collapsed: false, modules: [] }] })
  pasteText('https://example.org')
  await settle()
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  act(() => void host.querySelector('[data-takes-drops]')!.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 10, clientY: 10 })))
  pasteText('just some words')
  await settle()
  expect(document.querySelector('[role="dialog"]')).toBeNull()
})

describe('a space without cards', () => {
  const deckSpace = { color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Weeks', collapsed: false, modules: [{ id: 'd', kind: 'deck', deckId: 1, w: 1, collapsed: false }] }] } as Space

  it('offers to add cards instead of saying all is caught up', async () => {
    const onAddCards = vi.fn()
    await withSpace(deckSpace, decks, { onAddCards })
    expect(host.textContent).not.toContain('All caught up')
    act(() => button('Add cards').click())
    expect(onAddCards).toHaveBeenCalledWith(1)
  })

  it('offers to study once a deck has cards', async () => {
    const started = decks.map((d) => ({ ...d, total: 3 }))
    await withSpace(deckSpace, started)
    expect([...host.querySelectorAll('button')].some((b) => b.textContent === 'Add cards')).toBe(false)
  })
})

it('shows a space in a space as one button that opens it', async () => {
  const onOpenFolder = vi.fn()
  const groups = [{ id: 'g', title: 'Weeks', collapsed: false, modules: [{ id: 'f', kind: 'folder' as const, path: 'Spanish/Week 1', w: 4, collapsed: false }] }]
  await withSpace({ color: 'sky', pattern: 'dots', groups }, decks, { onOpenFolder, spaceFolders: new Set(['Spanish', 'Spanish/Week 1']) })
  const widget = host.querySelector<HTMLElement>('[data-module="f"]')!
  expect(widget.textContent).not.toContain('Verbs')
  const link = widget.querySelector<HTMLButtonElement>('[title="Open the space Week 1"]')!
  expect(link.getAttribute('aria-label')).toBeNull()
  expect(link.textContent).toMatch(/Week 1.*deck.* · nothing due/)
  act(() => link.click())
  expect(onOpenFolder).toHaveBeenCalledWith('Spanish/Week 1')
})
