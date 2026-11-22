// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DEFAULT_SPACE_DEFAULTS, type Space } from '../../../shared/spaces'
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
  ;(window as unknown as { api: object }).api = {
    noteTree: () => Promise.resolve(notes),
    readNote: () => Promise.resolve('# Nouns'),
    createNote: (folder: string, name: string) => Promise.resolve(`${folder}/${name}.md`),
    noteFiles: () => Promise.resolve([{ path: 'Spanish/Slides 1.pdf', name: 'Slides 1.pdf', bytes: 10 }]),
    addNoteFiles: () => Promise.resolve(['Spanish/Week 2.pptx'])
  }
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

const settle = (): Promise<void> =>
  act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })

/** Shows the folder page with its space kept in a variable, as App keeps it in the settings. */
async function withSpace(start: Space | null) {
  let space = start
  const render = (): void =>
    act(() =>
      root.render(
        <FolderPage
          decks={decks}
          path="Spanish"
          onOpenDeck={vi.fn()}
          onOpenNote={vi.fn()}
          onOpenFolder={vi.fn()}
          space={space}
          spaceDefaults={DEFAULT_SPACE_DEFAULTS}
          onSpace={(next) => {
            space = next
            render()
          }}
        />
      )
    )
  render()
  await settle()
  return { get: () => space }
}

const button = (label: string): HTMLButtonElement =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === label || b.getAttribute('aria-label') === label)!

it('makes the folder a space with its decks, folders and notes in groups', async () => {
  const space = await withSpace(null)
  act(() => button('Make it a space').click())
  await settle()
  expect(space.get()?.groups.map((g) => g.title)).toEqual(['Overview', 'Decks', 'Folders', 'Notes'])
  expect(host.querySelector('[aria-label="Space of Spanish"]')).not.toBeNull()
  expect(host.textContent).toContain('Grammar')
})

it('adds a to-do list in the edit mode, ticks it off and folds a group', async () => {
  const space = await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Week 1', collapsed: false, modules: [] }] })
  act(() => button('Edit space').click())
  const add = button('Add a module to Week 1')
  act(() => {
    add.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
  })
  await settle()
  act(() => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.includes('To-do list'))!.click())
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
  act(() => button('Done').click())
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

it('shows the files of the folder to sort in, and copies new slides into the folder', async () => {
  const space = await withSpace({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Slides', collapsed: false, modules: [] }] })
  expect(host.textContent).toContain('Slides 1.pdf')
  act(() => button('Edit space').click())
  const add = button('Add a module to Slides')
  act(() => {
    add.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
  })
  await settle()
  act(() => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.includes('Slides and files'))!.click())
  await settle()
  expect(space.get()!.groups[0].modules).toMatchObject([{ kind: 'file', path: 'Spanish/Week 2.pptx' }])
})
