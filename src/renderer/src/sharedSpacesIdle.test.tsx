// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DataChange } from '../../shared/dataChange'
import type { Space } from '../../shared/spaces'
import { App } from './App'
import { onPdfsChanged } from './pdfSession'
import { loadSettings } from './settings'

const loaded = vi.hoisted(() => new Set<string>())
vi.mock('./components/SharedSpaceMarks', async (original) => {
  loaded.add('marks')
  return original<object>()
})
vi.mock('./components/SharedSpaceDialogs', async (original) => {
  loaded.add('dialogs')
  return original<object>()
})
vi.mock('./components/ShareSpaceDialog', async (original) => {
  loaded.add('sharing')
  return original<object>()
})
vi.mock('./plugins/loader', async (original) => ({ ...(await original<object>()), startPluginLoader: () => {} }))
vi.mock('./views/Dashboard', () => ({ Dashboard: () => null }))

const space: Space = { color: 'sky', pattern: 'dots', groups: [] }
const OF_SHARED_SPACES = /shared|clipboard|spaceActivity|spaceWork|onSpace/i
const LINK_THAT_OPENED_THE_APP = ['sharedSpaceTakeOpenedLink', 'onSharedSpaceLinkOpened']

let root: Root
let host: HTMLElement
let calls: string[]
let onDataChanged: (change?: DataChange) => void

const settle = (): Promise<void> => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))
const until = async (isDone: () => boolean): Promise<void> => {
  for (let tries = 0; tries < 200 && !isDone(); tries++) await settle()
}
const start = async (settings: Record<string, unknown>): Promise<void> => {
  const known: Record<string, unknown> = {
    settings: () => Promise.resolve(structuredClone(settings)),
    decks: () => Promise.resolve([]),
    noteTree: () => Promise.resolve([{ kind: 'folder', path: 'Algebra', name: 'Algebra', children: [] }]),
    pdfList: () => Promise.resolve([]),
    noteFiles: () => Promise.resolve([]),
    plugins: () => Promise.resolve([]),
    heatmap: () => Promise.resolve([]),
    getFolderRooms: () => Promise.resolve({}),
    notesFolder: () => Promise.resolve('/Notes'),
    onDataChanged: (handler: (change?: DataChange) => void) => {
      onDataChanged = handler
      return () => {}
    },
    sharedSpaces: () => Promise.resolve([{ doc: 's-00000000', path: 'Algebra', role: 'owner', owner: 'ada', members: [] }])
  }
  window.api = new Proxy(known, {
    get: (target, name: string) => {
      const answer = (target[name] ?? (name.startsWith('on') ? () => () => {} : () => Promise.resolve(null))) as (...args: unknown[]) => unknown
      return (...args: unknown[]) => {
        calls.push(name)
        return answer(...args)
      }
    }
  }) as unknown as typeof window.api
  await loadSettings()
  root = createRoot(host)
  await act(() => Promise.resolve(root.render(<App />)))
  await settle()
}
const ofSharedSpaces = (): string[] => calls.filter((name) => OF_SHARED_SPACES.test(name))
const openSpace = async (): Promise<void> => {
  act(() => document.querySelector<HTMLElement>('[role=treeitem][data-key="note:Algebra"]')!.click())
  await settle()
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  calls = []
  loaded.clear()
  host = document.createElement('div')
  document.body.append(host)
})
afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ''
})

it('only asks for a link that opened the app and loads nothing of shared spaces without one, also while a space is open', async () => {
  await start({ spaces: { Algebra: space } })
  await openSpace()
  onDataChanged()
  await settle()
  expect([...document.querySelectorAll('button')].some((button) => button.textContent?.trim() === 'Share')).toBe(true)
  expect(ofSharedSpaces()).toEqual(LINK_THAT_OPENED_THE_APP)
  expect([...loaded]).toEqual([])
})

it('reads only what a change names', async () => {
  await start({ spaces: { Algebra: space } })
  const reads = async (change?: DataChange): Promise<string[]> => {
    calls.length = 0
    onDataChanged(change)
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 400)))
    return ['settings', 'decks', 'noteTree'].filter((name) => calls.includes(name))
  }
  const nothing: DataChange = { cards: false, settings: false, tree: false, written: [] }
  expect(await reads({ ...nothing, written: ['Algebra/Groups.md'] })).toEqual([])
  expect(await reads({ ...nothing, tree: true })).toEqual(['noteTree'])
  expect(await reads({ ...nothing, cards: true })).toContain('decks')
  expect(await reads()).toEqual(['settings', 'decks', 'noteTree'])
})

it('tells an open PDF which marks came, once for a burst', async () => {
  await start({ spaces: { Algebra: space } })
  const told: unknown[] = []
  const stop = onPdfsChanged((paths) => told.push(paths))
  for (const path of ['Algebra/Slides.pdf', 'Algebra/Groups.md', 'Algebra/Script.pdf']) onDataChanged({ cards: false, settings: false, tree: false, written: [path] })
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 400)))
  stop()
  expect(told).toEqual([['Algebra/Slides.pdf', 'Algebra/Script.pdf']])
})

it('loads the sharing part of the space settings when it is opened, not with the settings', async () => {
  await start({ spaces: { Algebra: space } })
  await openSpace()
  const button = (label: string): HTMLElement | undefined =>
    [...document.querySelectorAll<HTMLElement>('button, [role=menuitem]')].find((one) => (one.getAttribute('aria-label') ?? one.textContent?.trim()) === label)
  act(() => void button('More space actions')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })))
  await settle()
  act(() => button('Space settings')!.click())
  await settle()
  expect(button('Sharing')).toBeDefined()
  expect(ofSharedSpaces()).toEqual(LINK_THAT_OPENED_THE_APP)
  expect([...loaded]).toEqual([])
  act(() => button('Sharing')!.click())
  await until(() => calls.includes('sharedSpaceInfo'))
  expect([...loaded]).toContain('sharing')
  expect(calls).toContain('sharedSpaceInfo')
})

it('loads the dialogs when one opens', async () => {
  await start({ spaces: { Algebra: space } })
  await openSpace()
  act(() => [...document.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Share')!.click())
  await until(() => calls.includes('sharedSpaceInfo'))
  expect([...loaded]).toContain('dialogs')
  expect(calls).toContain('sharedSpaceInfo')
})

it('asks once for the shared spaces when there are some', async () => {
  await start({ spaces: { Algebra: space }, sharedSpaces: { 's-00000000': 'Algebra' } })
  await openSpace()
  expect(calls.filter((name) => name === 'sharedSpaces')).toHaveLength(1)
  expect(calls.filter((name) => name === 'onSharedSpaces')).toHaveLength(1)
  const mark = (): Element | null => document.querySelector('[role=treeitem] [role=img][aria-label="Shared"]')
  await until(() => mark() !== null)
  expect(mark()).not.toBeNull()
})
