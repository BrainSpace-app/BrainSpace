// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DeckInfo } from '../../../shared/api'
import { reviseSpace } from '../../../shared/spaceAutoSort'
import { DEFAULT_SPACE_DEFAULTS, generateSpace, newGroup, type Space, type SpaceDefaults } from '../../../shared/spaces'
import { clearUndo, latestUndo } from '../undo'
import { SETTLE_MS } from '../useAutoSort'
import { FolderPage } from './FolderPage'

const deck = (id: number, name: string): DeckInfo => ({
  id,
  name,
  parentId: null,
  folderPath: 'Spanish',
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

let root: Root
let host: HTMLElement
let files: string[]
let readFiles: () => Promise<{ path: string; name: string; bytes: number }[]>
let space: Space
let writes: number
let decks: DeckInfo[]
let decksLoaded: boolean
let defaults: SpaceDefaults

const listFiles = () => Promise.resolve(files.map((path) => ({ path, name: path.split('/').at(-1)!, bytes: 1 })))

beforeEach(() => {
  vi.useFakeTimers()
  clearUndo()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  files = []
  readFiles = listFiles
  writes = 0
  decks = []
  decksLoaded = true
  defaults = DEFAULT_SPACE_DEFAULTS
  space = generateSpace([], defaults)
  ;(window as unknown as { api: object }).api = {
    pdfList: () => Promise.resolve([]),
    getFolderOptions: () => Promise.resolve({ newPerDay: null, reviewsPerDay: null }),
    noteTree: () => Promise.resolve([{ kind: 'folder', path: 'Spanish', name: 'Spanish', children: [] }]),
    noteFiles: () => readFiles(),
    setSetting: () => Promise.resolve()
  }
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
})

const render = (): void =>
  act(() =>
    root.render(
      <FolderPage
        decks={decks}
        decksLoaded={decksLoaded}
        path="Spanish"
        onOpenDeck={vi.fn()}
        onOpenNote={vi.fn()}
        onOpenFolder={vi.fn()}
        space={space}
        spaceDefaults={defaults}
        onReviseSpace={(update) => {
          const next = reviseSpace({ Spanish: space }, 'Spanish', update).Spanish
          if (next === space) return
          space = next
          writes++
          render()
        }}
      />
    )
  )

const pass = async (ms: number): Promise<void> => {
  for (let left = ms; left > 0; left -= 100) await act(async () => void (await vi.advanceTimersByTimeAsync(Math.min(left, 100))))
}
const titles = (): string[] => space.groups.map((g) => g.title)
const button = (label: string): HTMLButtonElement =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === label || b.getAttribute('aria-label') === label)!

it('replaces the starter by the first deck, once, and leaves the undo history alone', async () => {
  render()
  await pass(10)
  expect(host.textContent).toContain('Add your first study material')
  decks = [deck(1, 'Grammar')]
  render()
  await pass(SETTLE_MS * 2)
  expect(host.textContent).not.toContain('Add your first study material')
  expect(titles()).toEqual(['Overview', 'Decks'])
  expect(host.textContent).not.toContain('New in this space')
  expect(latestUndo()).toBeUndefined()
  await pass(20_000)
  expect(writes).toBe(1)
})

it('writes nothing while the decks or the files are not read yet', async () => {
  const { seen: _seen, ...old } = space
  space = old
  decksLoaded = false
  render()
  await pass(SETTLE_MS * 3)
  expect(writes).toBe(0)
  readFiles = () => new Promise(() => {})
  act(() => root.unmount())
  root = createRoot(host)
  decksLoaded = true
  decks = [deck(1, 'Grammar')]
  render()
  await pass(SETTLE_MS * 3)
  expect(writes).toBe(0)
})

it('leaves what waited before the update where it is, and sorts in what comes later', async () => {
  const { seen: _seen, ...old } = space
  space = old
  decks = [deck(1, 'Grammar')]
  render()
  await pass(SETTLE_MS * 2)
  expect(titles()).toEqual(['Overview'])
  expect(host.textContent).toContain('New in this space')
  decks = [deck(1, 'Grammar'), deck(2, 'Verbs')]
  render()
  await pass(SETTLE_MS * 2)
  expect(space.groups[1].modules).toMatchObject([{ kind: 'deck', deckId: 2 }])
  expect(host.textContent).toContain('New in this space')
})

it('keeps a widget out that the user removed with its group', async () => {
  space = { ...space, groups: [newGroup('Mine')] }
  decks = [deck(1, 'Grammar')]
  render()
  await pass(SETTLE_MS * 2)
  expect(titles()).toEqual(['Mine', 'Decks'])
  act(() => void button('Options for the group Decks').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })))
  await pass(10)
  const remove = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.trim() === 'Delete group')!
  act(() => remove.click())
  await pass(10)
  act(() => button('Delete').click())
  await pass(SETTLE_MS * 3)
  expect(titles()).toEqual(['Mine'])
  expect(host.textContent).toContain('New in this space')
})

it('waits with a new item while the user picks widgets to add', async () => {
  render()
  await pass(100)
  act(() => button('Add widget').click())
  decks = [deck(1, 'Grammar')]
  render()
  await pass(SETTLE_MS * 3)
  expect(writes).toBe(0)
  act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  await pass(SETTLE_MS * 2)
  expect(titles()).toEqual(['Overview', 'Decks'])
})

it('sorts nothing in while it is turned off', async () => {
  defaults = { ...defaults, autoSort: false }
  files = ['Spanish/Slides.pdf']
  render()
  await pass(SETTLE_MS * 2)
  expect(titles()).toEqual(['Overview'])
  expect(host.textContent).toContain('New in this space')
})
