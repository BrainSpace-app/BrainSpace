// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainSpaceApi, DeckInfo, Heatmap, Stats } from '../../../shared/api'
import { setPluginInfos } from '../plugins/info'
import { registrationsFor, registry } from '../plugins/registry'
import { PluginStatsBlocks } from '../plugins/slots'
import { Dashboard } from './Dashboard'
import { loadSettings } from '../settings'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const stats = { total: 12, mature: 3, suspended: 1, retention: 0.9, reviewsToday: 4, history: [{ day: '2026-11-22', count: 3, correct: 2 }], forecast: [1, 0] } as unknown as Stats
const heatmap = { days: [], dailyAverage: 2, daysLearned: 0.5, longestStreak: 3, currentStreak: 1, today: { count: 0, ms: 0 } } as unknown as Heatmap

let host: HTMLElement
let root: Root

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const api = {
    stats: () => Promise.resolve(stats),
    heatmap: () => Promise.resolve(heatmap),
    // the statistics are off the start page by default; these tests put them on it
    settings: () => Promise.resolve({ dashboard: [{ id: 'stats', kind: 'stats', w: 4, collapsed: false, hidden: false }] }),
    pluginUiReport: () => Promise.resolve()
  }
  window.api = new Proxy(api, { get: (target, key: string) => (key in target ? target[key as keyof typeof target] : key.startsWith('on') ? () => () => {} : () => Promise.resolve([])) }) as unknown as BrainSpaceApi
  setPluginInfos([])
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  registry.clear()
  vi.restoreAllMocks()
})

const show = async (): Promise<void> => {
  await loadSettings()
  act(() => {
    root.render(
      <Dashboard decks={[]} version={0} layout="grid" onOpen={vi.fn()} onStudy={vi.fn()} onStudySpace={vi.fn()} onGraph={vi.fn()} onAdd={vi.fn()} onDeleteDeck={vi.fn()} onForgetDeck={vi.fn()} onImportDeckFile={vi.fn()} onOpenNote={vi.fn()} reload={() => Promise.resolve()} notify={vi.fn()} />
    )
  })
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
  const toggle = [...host.querySelectorAll('.section-toggle')].find((b) => b.textContent === 'Statistics') as HTMLElement
  if (toggle.getAttribute('aria-expanded') === 'false') act(() => toggle.click())
  // the plug-ins' blocks load their numbers once the section shows
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
}

it('counts new cards as due, and calls the review cards reviews', async () => {
  ;(window.api as unknown as { settings: () => Promise<object> }).settings = () => Promise.resolve({})
  const deck = { id: 1, name: 'Verbs', parentId: null, path: 'Verbs', depth: 0, folderPath: null, total: 2, counts: { new: 2, learning: 0, review: 0 }, progress: { new: 2, learning: 0, young: 0, mature: 0, suspended: 0 } } as unknown as DeckInfo
  await loadSettings()
  act(() => {
    root.render(
      <Dashboard decks={[deck]} version={0} layout="grid" onOpen={vi.fn()} onStudy={vi.fn()} onStudySpace={vi.fn()} onGraph={vi.fn()} onAdd={vi.fn()} onDeleteDeck={vi.fn()} onForgetDeck={vi.fn()} onImportDeckFile={vi.fn()} onOpenNote={vi.fn()} reload={() => Promise.resolve()} notify={vi.fn()} />
    )
  })
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
  expect(host.querySelector('header')?.textContent).toContain('2 due today')
  const tiles = ['New cards', 'Learning', 'Reviews'].map((label) => [...host.querySelectorAll('span')].find((s) => s.textContent === label && s.nextElementSibling?.tagName === 'STRONG')?.nextElementSibling?.textContent)
  expect(tiles).toEqual(['2', '0', '0'])
  expect(host.textContent).not.toContain('Due today')
})

describe('plug-in blocks among the statistics', () => {
  it('shows them after the built-in charts, with the loaded data, only for live plug-ins, and contains a failing one', async () => {
    const seen = vi.fn()
    registry.markLoaded('a', Date.now() - 60_000)
    const register = registrationsFor('a', ['stats.block'], registry, [], [], ['good', 'bad'])
    register.statsBlock({
      id: 'good',
      title: 'Mine',
      render: (props) => {
        seen(props.stats, props.heatmap, props.deck)
        return <p>total {props.stats.total}, streak {props.heatmap?.longestStreak}</p>
      }
    })
    register.statsBlock({ id: 'bad', title: 'Broken', render: () => { throw new Error('boom') } })
    registry.markLoaded('gone', Date.now() - 60_000)
    registrationsFor('gone', ['stats.block'], registry, [], [], ['x']).statsBlock({ id: 'x', title: 'Removed', render: () => <p>no</p> })
    registry.removePlugin('gone')

    await show()
    const charts = host.querySelector('.charts')!
    const titles = [...charts.querySelectorAll('h3')].map((h) => h.textContent)
    expect(titles).toEqual(['Reviews, last 30 days', 'Reviews, next 30 days', 'Mine', 'Broken'])
    expect(charts.textContent).toContain('total 12, streak 3')
    expect(charts.textContent).toContain('a failed')
    expect(host.textContent).not.toContain('Removed')
    expect(seen).toHaveBeenLastCalledWith(expect.objectContaining({ total: 12 }), expect.objectContaining({ longestStreak: 3 }), null)
  })

  it('hands the plug-in read-only copies', async () => {
    let mutate: () => void = () => {}
    registry.markLoaded('a', Date.now() - 60_000)
    registrationsFor('a', ['stats.block'], registry, [], [], ['g']).statsBlock({
      id: 'g',
      title: 'G',
      render: ({ stats: given }) => {
        mutate = () => {
          ;(given as { total: number }).total = 0
        }
        return null
      }
    })
    await show()
    expect(mutate).toThrow()
    expect(host.querySelector('.tiles')?.textContent).toContain('12')
  })
})

describe('plug-in blocks among the statistics of a space or folder', () => {
  it('loads the numbers of the given decks, hands the plug-in their ids, and loads nothing without a block', async () => {
    const asked = vi.fn((_scope: unknown) => Promise.resolve(stats))
    ;(window.api as unknown as { stats: typeof asked }).stats = asked
    const seen = vi.fn()
    const show = async (): Promise<void> => {
      act(() => root.render(<PluginStatsBlocks deckIds={[3, 4]} version={0} notify={vi.fn()} />))
      for (let i = 0; i < 3; i++) await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    }
    await show()
    expect(asked).not.toHaveBeenCalled()

    registry.markLoaded('a', Date.now() - 60_000)
    registrationsFor('a', ['stats.block'], registry, [], [], ['mine']).statsBlock({
      id: 'mine',
      title: 'Mine',
      render: (props) => {
        seen(props.deck, props.deckIds, props.stats.total)
        return <p>ok</p>
      }
    })
    await show()
    expect(asked).toHaveBeenCalledWith([3, 4])
    expect(seen).toHaveBeenLastCalledWith(null, [3, 4], 12)
  })
})

describe('arranging the layout without an edit mode', () => {
  const openMenu = async (trigger: Element): Promise<void> => {
    act(() => {
      trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
    })
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
  }
  const menuItem = (text: string): HTMLElement =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.trim() === text)!
  const sectionTitles = (): string[] => [...host.querySelectorAll('.section-toggle')].map((b) => b.textContent ?? '')

  it('hides a section from its menu and brings it back from Add a block', async () => {
    await show()
    expect(host.textContent).not.toContain('Edit layout')
    expect(sectionTitles()).toContain('Statistics')

    await openMenu(host.querySelector('[aria-label="Options for Statistics"]')!)
    act(() => menuItem('Hide').click())
    expect(sectionTitles()).not.toContain('Statistics')

    await openMenu([...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Add a block'))!)
    act(() => menuItem('Statistics').click())
    expect(sectionTitles()).toContain('Statistics')
  })

  it('opens a new text block for writing, with a Done button to finish', async () => {
    await show()
    await openMenu([...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Add a block'))!)
    act(() => menuItem('Text').click())
    const done = (): HTMLButtonElement | undefined => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Done')
    expect(done()).toBeDefined()
    act(() => done()!.click())
    expect(done()).toBeUndefined()
  })
})

describe('the start page of a new library', () => {
  const deck = (patch: Partial<DeckInfo> = {}): DeckInfo => ({
    id: 1,
    name: 'Default',
    parentId: null,
    folderPath: null,
    path: 'Default',
    depth: 0,
    showQuestionWithAnswer: true,
    icon: null,
    cover: null,
    description: '',
    dashboard: null,
    progress: { new: 0, learning: 0, young: 0, mature: 0, suspended: 0 },
    counts: { new: 0, learning: 0, review: 0 },
    total: 0,
    ...patch
  })
  const onImportDeckFile = vi.fn()
  const showDecks = async (decks: DeckInfo[]): Promise<void> => {
    await loadSettings()
    act(() =>
      root.render(
        <Dashboard decks={decks} version={0} layout="grid" onOpen={vi.fn()} onStudy={vi.fn()} onStudySpace={vi.fn()} onGraph={vi.fn()} onAdd={vi.fn()} onDeleteDeck={vi.fn()} onForgetDeck={vi.fn()} onImportDeckFile={onImportDeckFile} onOpenNote={vi.fn()} reload={() => Promise.resolve()} notify={vi.fn()} />
      )
    )
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
  }
  const welcome = (): HTMLElement | null => host.querySelector('[aria-labelledby="welcome-title"]')
  const button = (text: string): HTMLButtonElement | undefined => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)
  const sectionTitles = (): string[] => [...host.querySelectorAll('.section-toggle')].map((b) => b.textContent ?? '')

  it('welcomes while there is only the untouched Default deck, without the sections that have nothing to show', async () => {
    await showDecks([deck()])
    expect(welcome()).not.toBeNull()
    expect(button('Study 0 cards')).toBeUndefined()
    expect(sectionTitles()).toEqual(['Statistics'])
  })

  it('does not present a deck as known after its first session', async () => {
    await showDecks([deck({ total: 7, progress: { new: 0, learning: 0, young: 7, mature: 0, suspended: 0 } })])
    expect(host.querySelector('.deck-tile')?.textContent).toContain('0% well known')
    expect(host.querySelector('.deck-tile [role="img"]')?.getAttribute('aria-label')).toBe('0% well known')
  })

  it.each([
    ['a card in the Default deck', [deck({ total: 1 })]],
    ['a deck of their own', [deck(), deck({ id: 2, name: 'Biology', path: 'Biology' })]],
    ['renamed the Default deck', [deck({ name: 'Biology', path: 'Biology' })]],
    ['given the Default deck an icon', [deck({ icon: '🧬' })]],
    ['filed the Default deck in a folder', [deck({ folderPath: 'Uni' })]]
  ])('shows the usual page once the user has %s', async (_, decks) => {
    await showDecks(decks)
    expect(welcome()).toBeNull()
    expect(sectionTitles()).toEqual(expect.arrayContaining(['Today', 'Recently studied', 'Decks']))
  })

  it('does not welcome while the decks are still loading', async () => {
    await showDecks([])
    expect(welcome()).toBeNull()
  })

  it('starts each of the three ways to begin', async () => {
    const importApkg = vi.fn(() => Promise.resolve(null))
    ;(window.api as unknown as { importApkg: typeof importApkg }).importApkg = importApkg
    await showDecks([deck()])

    act(() => button('Open a deck file')!.click())
    expect(onImportDeckFile).toHaveBeenCalledOnce()

    act(() => button('New deck')!.click())
    expect(host.querySelector('input[placeholder="New deck name"]')).not.toBeNull()

    act(() => button('Import from Anki')!.click())
    expect(importApkg).toHaveBeenCalledOnce()
  })
})
