// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DeckInfo } from '../../shared/api'
import type { NoteEntry } from '../../shared/notes'
import type { SharedSpaceSummary } from '../../shared/sharedSpaces'
import { App } from './App'
import { loadSettings } from './settings'

const evaluated = vi.hoisted((): string[] => [])
vi.mock('./plugins/loader', async (original) => ({ ...(await original<object>()), startPluginLoader: () => {} }))
vi.mock('./views/Dashboard', () => ({ Dashboard: () => null }))
vi.mock('./components/MarkdownEditor', () => ({ MarkdownEditor: () => null }))
vi.mock('./components/SpaceActivityHost', async (original) => {
  evaluated.push('host')
  return original<object>()
})
vi.mock('./components/SpaceActivityMarks', async (original) => {
  evaluated.push('marks')
  return original<object>()
})
vi.mock('./components/SpaceActivityPanel', async (original) => {
  evaluated.push('panel')
  return original<object>()
})

const deck = {
  id: 1, name: 'Rings', parentId: null, folderPath: 'Algebra', path: 'Rings', depth: 0, icon: null, cover: null, description: '', dashboard: null, total: 0,
  showQuestionWithAnswer: true, progress: { new: 0, learning: 0, young: 0, mature: 0, suspended: 0 }, counts: { new: 0, learning: 0, review: 0 }
} as unknown as DeckInfo
const tree: NoteEntry[] = [{ kind: 'folder', path: 'Algebra', name: 'Algebra', children: [{ kind: 'note', path: 'Algebra/Week 1.md', name: 'Week 1' }] }]
const shared: SharedSpaceSummary = {
  doc: 's-00000000', path: 'Algebra', role: 'owner', owner: 'ada',
  members: [{ name: 'ada', role: 'owner', state: 'member', me: true, here: true }]
}

let calls: string[]
let spaces: SharedSpaceSummary[]
let root: Root
let host: HTMLElement
const activityCalls = (): string[] => calls.filter((name) => /^(on)?space(Activity|Work)/i.test(name))
const settle = (): Promise<void> => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 30))))

async function until(isDone: () => boolean): Promise<void> {
  for (let tries = 0; tries < 100 && !isDone(); tries++) await settle()
}

async function visitEverything(): Promise<void> {
  await act(() => Promise.resolve(root.render(<App />)))
  const rowOf = (key: string): HTMLElement | undefined => [...host.querySelectorAll<HTMLElement>('[role=treeitem]')].find((one) => one.dataset.key === key)
  for (const [key, shown] of [['note:Algebra', '[aria-label="Space of Algebra"]'], ['deck:1', '[aria-label="Filter cards"]'], ['note:Algebra/Week 1.md', '[aria-label="Note name"]']]) {
    await until(() => rowOf(key) !== undefined)
    act(() => rowOf(key)!.click())
    await until(() => host.querySelector(shown) !== null)
    expect(host.querySelector(shown)).not.toBeNull()
    await settle()
  }
}

beforeEach(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  calls = []
  spaces = []
  const known: Record<string, unknown> = {
    settings: () => Promise.resolve({ spaces: { Algebra: { color: 'sky', pattern: 'dots', groups: [] } }, sharedSpaces: spaces.length ? { [shared.doc]: shared.path } : {}, expandedNotes: ['Algebra'] }),
    decks: () => Promise.resolve([deck]),
    noteTree: () => Promise.resolve(tree),
    pdfList: () => Promise.resolve([]),
    noteFiles: () => Promise.resolve([]),
    searchCards: () => Promise.resolve([]),
    getFolderRooms: () => Promise.resolve({}),
    notesFolder: () => Promise.resolve('/Notes'),
    readNote: () => Promise.resolve(''),
    noteBacklinks: () => Promise.resolve([]),
    noteDates: () => Promise.resolve({ created: null, modified: 1 }),
    sharedSpaces: () => Promise.resolve(spaces),
    spaceActivity: () => Promise.resolve({ entries: [], hasMore: false }),
    spaceActivityUnseen: () => Promise.resolve([]),
    spaceWorkers: () => Promise.resolve([])
  }
  window.api = new Proxy(known, {
    get: (target, name: string) => {
      const answer = (target[name] ?? (name.startsWith('on') ? () => () => {} : () => Promise.resolve(null))) as () => unknown
      return () => {
        calls.push(name)
        return answer()
      }
    }
  }) as unknown as typeof window.api
  await loadSettings()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

it('asks for no activity, loads nothing and listens to nothing without a shared space', async () => {
  await visitEverything()
  expect(activityCalls()).toEqual([])
  expect(evaluated).toEqual([])
})

it('loads the panel only when it is opened, once there is a shared space', async () => {
  spaces = [shared]
  await loadSettings()
  await visitEverything()
  await until(() => evaluated.length === 2 && new Set(activityCalls()).size === 5)
  expect(new Set(activityCalls())).toEqual(new Set(['onSpaceActivity', 'spaceActivityUnseen', 'spaceWorkers', 'spaceActivity', 'spaceWorkingOn']))
  expect(new Set(evaluated)).toEqual(new Set(['host', 'marks']))
})
