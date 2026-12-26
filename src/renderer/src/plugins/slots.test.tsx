// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainSpaceApi, DeckInfo } from '../../../shared/api'
import { setPluginInfos } from './info'
import { PluginBoundary } from './PluginBoundary'
import { registrationsFor, registry } from './registry'
import { PluginBlock, PluginDashboardBlocks, PluginDeckActions, PluginPanelToggles, PluginSettingsSections, renderCardHtml, usePluginDeckMenu } from './slots'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLElement
let root: Root
let report: ReturnType<typeof vi.fn>

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  report = vi.fn(() => Promise.resolve())
  window.api = { pluginUiReport: report } as unknown as BrainSpaceApi
  setPluginInfos([])
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  registry.clear()
  vi.restoreAllMocks()
})

const Boom = (): never => {
  throw new Error('render failed')
}

describe('an error boundary around plug-in parts', () => {
  it('leaves the siblings of a throwing part alone and says which plug-in failed', () => {
    registry.markLoaded('bad', Date.now() - 60_000)
    act(() =>
      root.render(
        <div>
          <PluginBoundary pluginId="bad">
            <Boom />
          </PluginBoundary>
          <p>sibling</p>
        </div>
      )
    )
    expect(host.textContent).toContain('sibling')
    expect(host.textContent).toContain('bad failed')
  })

  it('shows nothing for a small part', () => {
    act(() =>
      root.render(
        <div>
          <PluginBoundary pluginId="bad" fallback="none">
            <Boom />
          </PluginBoundary>
          <p>sibling</p>
        </div>
      )
    )
    expect(host.textContent).toBe('sibling')
  })

  it('names the plug-in by its name once the list is known', () => {
    setPluginInfos([{ id: 'bad', name: 'Bad Plug-in' } as never])
    act(() => root.render(<PluginBoundary pluginId="bad"><Boom /></PluginBoundary>))
    expect(host.textContent).toBe('Bad Plug-in failed')
  })

  it('reports an error right after loading once, and not one long after', () => {
    registry.markLoaded('fresh')
    registry.markLoaded('old', Date.now() - 60_000)
    act(() =>
      root.render(
        <>
          <PluginBoundary pluginId="fresh"><Boom /></PluginBoundary>
          <PluginBoundary pluginId="fresh"><Boom /></PluginBoundary>
          <PluginBoundary pluginId="old"><Boom /></PluginBoundary>
        </>
      )
    )
    expect(report).toHaveBeenCalledTimes(1)
    expect(report).toHaveBeenCalledWith('fresh', false, expect.stringContaining('render failed'))
  })
})

describe('the slots', () => {
  it('shows a plug-in’s dashboard block with its title, and a failing block next to a good one', () => {
    registry.markLoaded('a', Date.now() - 60_000)
    registrationsFor('a', ['dashboard.block'], registry).dashboardBlock({ id: 'bad', title: 'Broken', render: Boom })
    registrationsFor('a', ['dashboard.block'], registry).dashboardBlock({ id: 'ok', title: 'Fine', render: () => <p>works</p> })
    act(() => root.render(<PluginDashboardBlocks deck={null} version={0} />))
    expect(host.textContent).toContain('Broken')
    expect(host.textContent).toContain('a failed')
    expect(host.textContent).toContain('Fine')
    expect(host.textContent).toContain('works')
  })

  it('gives a block in a space the decks of the space and of its group', () => {
    const seen: unknown[] = []
    registry.markLoaded('a', Date.now() - 60_000)
    registrationsFor('a', ['dashboard.block'], registry).dashboardBlock({
      id: 'time',
      title: 'Time',
      render: (props) => {
        seen.push([props.deck, props.deckIds, props.groupDeckIds, props.version])
        return <p>{`${props.deckIds?.length} of ${props.groupDeckIds?.length}`}</p>
      }
    })
    const render = (deckIds: number[]): void =>
      act(() => root.render(<PluginBlock pluginId="a" blockId="time" deck={null} version={deckIds.length} deckIds={deckIds} groupDeckIds={[deckIds[0]]} />))
    render([1, 2])
    expect(host.textContent).toBe('2 of 1')
    render([1, 2])
    expect(seen.at(-1)).toEqual([null, [1, 2], [1], 2])
    render([1, 2, 3])
    expect(host.textContent).toBe('3 of 1')
  })

  it('gives a block in a space deck ids it cannot change', () => {
    const tries: boolean[] = []
    registry.markLoaded('a', Date.now() - 60_000)
    registrationsFor('a', ['dashboard.block'], registry).dashboardBlock({
      id: 'time',
      title: 'Time',
      render: ({ deckIds, groupDeckIds }) => {
        tries.push(Object.isFrozen(deckIds) && Object.isFrozen(groupDeckIds))
        return <p>{deckIds?.join()}</p>
      }
    })
    const deckIds = [1, 2]
    act(() => root.render(<PluginBlock pluginId="a" blockId="time" deck={null} version={0} deckIds={deckIds} groupDeckIds={[1]} />))
    expect(tries).toEqual([true])
    expect(Object.isFrozen(deckIds)).toBe(false)
  })

  it('gives a block outside a space no decks', () => {
    registry.markLoaded('a', Date.now() - 60_000)
    registrationsFor('a', ['dashboard.block'], registry).dashboardBlock({
      id: 'time',
      title: 'Time',
      render: ({ deckIds, groupDeckIds }) => <p>{String(deckIds === null && groupDeckIds === null)}</p>
    })
    act(() => root.render(<PluginBlock pluginId="a" blockId="time" deck={null} version={0} />))
    expect(host.textContent).toBe('true')
    act(() => root.render(<PluginDashboardBlocks deck={null} version={0} />))
    expect(host.textContent).toContain('true')
  })

  it('shows the settings sections of one plug-in', () => {
    registrationsFor('a', ['settings'], registry).settings({ id: 's', title: 'Mine', render: () => <p>options</p> })
    registrationsFor('b', ['settings'], registry).settings({ id: 's', title: 'Other', render: () => <p>elsewhere</p> })
    act(() => root.render(<PluginSettingsSections pluginId="a" />))
    expect(host.querySelector('h2')?.textContent).toBe('Mine')
    expect(host.textContent).toContain('options')
    expect(host.textContent).not.toContain('elsewhere')
  })

  it('shows deck actions that are visible, and tells the plug-in what was clicked', () => {
    const click = vi.fn()
    const register = registrationsFor('a', ['deck.action'], registry)
    register.deckAction({ id: 'one', label: 'Talk', onClick: click })
    register.deckAction({ id: 'two', label: 'Hidden', visible: () => false, onClick: click })
    register.deckAction({ id: 'three', label: 'Throws', visible: () => { throw new Error('no') }, onClick: click })
    const deck = { id: 4 } as DeckInfo
    act(() => root.render(<PluginDeckActions deck={deck} notify={vi.fn()} />))
    const buttons = [...host.querySelectorAll('button')].map((b) => b.textContent?.trim())
    expect(buttons).toEqual(['Talk', 'Throws'])
    act(() => host.querySelector('button')!.click())
    expect(click).toHaveBeenCalledWith(deck, expect.objectContaining({ openPage: expect.any(Function) as unknown }))
  })

  it('turns an error of a clicked action into a toast', async () => {
    const notify = vi.fn()
    registrationsFor('a', ['deck.action'], registry).deckAction({ id: 'one', label: 'Go', onClick: () => Promise.reject(new Error('nope')) as never })
    act(() => root.render(<PluginDeckActions deck={null} notify={notify} />))
    await act(() => Promise.resolve(host.querySelector('button')!.click()))
    expect(notify).toHaveBeenCalledWith('a: nope', 'error')
  })
})

describe('card renderers', () => {
  it('change the HTML in turn and skip one that throws or returns nothing usable', () => {
    const register = registrationsFor('a', ['card.render'], registry)
    register.cardRenderer((html, { side }) => `${html}+${side}`)
    register.cardRenderer(() => {
      throw new Error('bad')
    })
    register.cardRenderer((() => 42) as never)
    expect(renderCardHtml('x', { side: 'back', cardId: 1 }).html).toBe('x+back')
  })
})

describe('card renderers that return a promise', () => {
  it('are skipped in the first pass and finish the chain later', async () => {
    const register = registrationsFor('a', ['card.render'], registry)
    register.cardRenderer((html) => `${html}1`)
    register.cardRenderer((html) => Promise.resolve(`${html}2`))
    register.cardRenderer((html) => `${html}3`)
    const run = renderCardHtml('x', { side: 'front', cardId: null })
    expect(run.html).toBe('x13')
    expect(await run.finish!()).toBe('x123')
  })

  it('leave no finish step when every renderer is synchronous', () => {
    registrationsFor('a', ['card.render'], registry).cardRenderer((html) => html)
    expect(renderCardHtml('x', { side: 'front', cardId: null }).finish).toBeNull()
  })
})

describe('plug-in buttons that are hidden', () => {
  it('takes a hidden panel button off the top bar at once', () => {
    registrationsFor('a', ['panel'], registry).panel({ id: 'chat', title: 'Chat', icon: null, render: () => null })
    act(() => root.render(<PluginPanelToggles open={null} hidden={null} onToggle={vi.fn()} className="toggle" />))
    expect(host.querySelectorAll('button')).toHaveLength(1)
    act(() => registry.setVisible('a', 'panel', 'chat', false))
    expect(host.querySelectorAll('button')).toHaveLength(0)
    act(() => registry.setVisible('a', 'panel', 'chat', true))
    expect(host.querySelectorAll('button')).toHaveLength(1)
  })

  it('leaves a hidden item out of a deck menu', () => {
    const register = registrationsFor('a', ['deck.menu'], registry)
    register.deckMenu({ id: 'one', label: 'Shown', onClick: vi.fn() })
    register.deckMenu({ id: 'two', label: 'Secret', onClick: vi.fn() })
    registry.setVisible('a', 'deckMenu', 'two', false)
    const Labels = () => {
      const menu = usePluginDeckMenu(vi.fn())
      return <>{menu({ id: 4 } as DeckInfo).map(([label]) => <span key={label}>{label}</span>)}</>
    }
    act(() => root.render(<Labels />))
    expect(host.textContent).toBe('Shown')
  })
})
