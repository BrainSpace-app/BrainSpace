// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainSpaceApi, CardGraphResult, CardRecord } from '../../../shared/api'
import type { PluginGraphView } from '../../../shared/pluginUi'
import { registrationsFor, registry } from '../plugins/registry'
import { viewOf, readView } from '../graph/registry'
import { CardGraph } from './CardGraph'

vi.mock('dompurify', () => ({ default: { addHook: () => {}, sanitize: (html: string) => html } }))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const graphResult: CardGraphResult = {
  nodes: [
    { kind: 'card', key: 'card:1', id: 1, deckId: 1, label: 'Mitochondria', topic: 10 },
    { kind: 'card', key: 'card:2', id: 2, deckId: 1, label: 'Ribosome', topic: 10 }
  ],
  edges: [{ source: 'card:1', target: 'card:2', similarity: 0.8 }],
  topics: [{ id: 10, words: ['cell', 'organelle'], size: 2, group: null }],
  groups: [],
  method: 'words',
  notice: null,
  positions: {}
}

let host: HTMLElement
let root: Root
let api: Record<string, ReturnType<typeof vi.fn>>
const onOpenNote = vi.fn()
const onEditCard = vi.fn()
const notify = vi.fn()

const register = (view: Partial<PluginGraphView> & { id: string }, ids = ['radial']): void =>
  registrationsFor('maps', ['graph.view'], registry, [], [], [], ids).graphView({ label: 'Radial', render: () => null, ...view })

beforeEach(() => {
  registry.clear()
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const noop: unknown = new Proxy(() => {}, { get: () => noop, apply: () => noop })
  HTMLCanvasElement.prototype.getContext = (() => noop) as never
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  api = {
    cardGraph: vi.fn(() => Promise.resolve(graphResult)),
    cardGraphMethods: vi.fn(() => Promise.resolve([])),
    cardStrengths: vi.fn(() => Promise.resolve({})),
    recentAnswers: vi.fn(() => Promise.resolve({})),
    onGraphProgress: vi.fn(() => () => {}),
    setSetting: vi.fn(() => Promise.resolve()),
    saveGraphPositions: vi.fn(() => Promise.resolve()),
    getCard: vi.fn((id: number) => Promise.resolve({ id } as CardRecord)),
    plugins: vi.fn(() => Promise.resolve([])),
    onPluginsChanged: vi.fn(() => () => {}),
    pluginUiReport: vi.fn(() => Promise.resolve())
  }
  window.api = api as unknown as BrainSpaceApi
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  registry.clear()
  vi.restoreAllMocks()
})

async function show(deckId: number | number[] | null = null): Promise<void> {
  await act(() => Promise.resolve(root.render(<CardGraph onOpenNote={onOpenNote} deckId={deckId} decks={[]} onEditCard={onEditCard} onAnswered={() => {}} notify={notify} />)))
  await act(() => Promise.resolve())
}

const items = (): HTMLElement[] => [...host.querySelectorAll<HTMLElement>('[data-slot="toggle-group-item"]')]
const tabs = (): string[] => items().map((b) => b.textContent ?? '')
const tab = (label: string): HTMLElement => items().find((b) => b.textContent === label)!
const click = (el: Element): void => act(() => (el as HTMLElement).click())

describe('graph notes', () => {
  it('opens a note in Explore and Practice and counts it separately', async () => {
    const note = { kind: 'note', key: 'note:Cells.md', path: 'Cells.md', name: 'Cells', label: 'Cells', hash: 'abc', topic: 10 }
    const view = viewOf(readView(undefined))
    const scene = view.scene.bind(view)
    vi.spyOn(view, 'scene').mockImplementation((...args) => ({
      ...scene(...args),
      hit: () => ({ kind: 'note', path: note.path })
    }))
    api.cardGraph.mockResolvedValue({ ...graphResult, nodes: [...graphResult.nodes, note], topics: [{ ...graphResult.topics[0], size: 3 }] })
    await show()
    expect(host.textContent).toContain('2 cards · 1 note · 1 link')
    expect(host.querySelector('[class*="topicCount"]')?.textContent).toBe('2 cards · 1 note')
    const canvas = host.querySelector('canvas')!
    canvas.setPointerCapture = vi.fn()
    const clickNote = () => {
      canvas.dispatchEvent(new PointerEvent('pointerdown'))
      canvas.dispatchEvent(new PointerEvent('pointerup'))
    }
    clickNote()
    click([...host.querySelectorAll('button')].find((button) => button.textContent === 'Practice')!)
    clickNote()
    expect(onOpenNote).toHaveBeenCalledTimes(2)
    expect(onOpenNote).toHaveBeenCalledWith(note.path)
    expect(api.getCard).not.toHaveBeenCalled()
  })

  it('shows notes by default and lets an empty graph turn them back on', async () => {
    api.cardGraph.mockResolvedValue({ ...graphResult, nodes: [], topics: [], edges: [] })
    await show()
    expect(api.cardGraph).toHaveBeenCalledWith(null, 'tfidf', expect.objectContaining({ showNotes: true }))
    const toggle = () => host.querySelector('[role="switch"]')!
    await act(() => Promise.resolve((toggle() as HTMLElement).click()))
    expect(api.setSetting).toHaveBeenCalledWith('graphNotes', false)
    expect(api.cardGraph).toHaveBeenLastCalledWith(null, 'tfidf', expect.objectContaining({ showNotes: false }))
    await act(() => Promise.resolve((toggle() as HTMLElement).click()))
    expect(api.setSetting).toHaveBeenLastCalledWith('graphNotes', true)
  })
})

describe('graph views of plug-ins', () => {
  it('shows no switcher without plug-in views, only the built-in graph', async () => {
    await show()
    expect(tabs()).toEqual([])
    expect(host.querySelector('canvas')).not.toBeNull()
    expect(host.textContent).toContain('cell, organelle')
  })

  it('shows Graph and the views as tabs, starting on the built-in graph', async () => {
    register({ id: 'radial' })
    await show()
    expect(tabs()).toEqual(['Graph', 'Radial'])
    expect(host.querySelector('canvas')).not.toBeNull()
  })

  it('renders the chosen view with a frozen graph and the page callbacks, and Graph goes back', async () => {
    const seen: unknown[] = []
    register({
      id: 'radial',
      render: (props) => {
        seen.push(props)
        return <div data-testid="radial">nodes: {props.graph.nodes.length}</div>
      }
    })
    await show()
    click(tab('Radial'))
    expect(host.querySelector('[data-testid="radial"]')?.textContent).toBe('nodes: 2')
    expect(host.querySelector('canvas')).toBeNull()
    const props = seen.at(-1) as Parameters<PluginGraphView['render']>[0]
    expect(props.graph.method).toBe('words')
    expect(props.graph.edges).toEqual(graphResult.edges)
    expect(Object.isFrozen(props.graph.nodes[0])).toBe(true)
    expect(() => ((props.graph.nodes as unknown as { label: string }[])[0].label = 'x')).toThrow()
    expect(graphResult.nodes[0].label).toBe('Mitochondria')
    expect(props.selectedCardId).toBeNull()
    click(tab('Graph'))
    expect(host.querySelector('[data-testid="radial"]')).toBeNull()
    expect(host.querySelector('canvas')).not.toBeNull()
  })

  it('hands the view the decks of the graph: a list of a space or folder, or null for all', async () => {
    let latest: Parameters<PluginGraphView['render']>[0] | undefined
    register({ id: 'radial', render: (props) => ((latest = props), null) })
    await show([1, 2])
    click(tab('Radial'))
    expect(api.cardGraph).toHaveBeenCalledWith([1, 2], expect.anything(), expect.anything())
    expect(latest!.deckIds).toEqual([1, 2])
    await show(null)
    expect(latest!.deckIds).toBeNull()
  })

  it('lets the view select a card (shared with the page) and edit one', async () => {
    let latest: Parameters<PluginGraphView['render']>[0] | undefined
    register({ id: 'radial', render: (props) => ((latest = props), null) })
    api.getCard.mockImplementation(((id: number) => Promise.resolve({ id, front: 'F' })) as never)
    await show()
    click(tab('Radial'))
    act(() => {
      latest!.onSelectCard(2)
    })
    expect(latest!.selectedCardId).toBe(2)
    expect(host.querySelector('[class*="topicActive"]')?.textContent).toContain('cell, organelle')
    act(() => {
      latest!.onSelectCard(99)
    })
    expect(latest!.selectedCardId).toBe(2)
    act(() => {
      latest!.onEditCard(1)
    })
    await act(() => Promise.resolve())
    expect(api.getCard).toHaveBeenCalledWith(1)
    expect(onEditCard).toHaveBeenCalledWith({ id: 1, front: 'F' })
  })

  it('shows the error box when a view throws, keeps the tabs, and the built-in graph still works', async () => {
    register({
      id: 'radial',
      render: () => {
        throw new Error('boom')
      }
    })
    await show()
    click(tab('Radial'))
    expect(host.textContent).toContain('failed')
    expect(tabs()).toEqual(['Graph', 'Radial'])
    click(tab('Graph'))
    expect(host.querySelector('canvas')).not.toBeNull()
    expect(host.querySelector('[class*="pluginView"]')).toBeNull()
  })

  it('goes back to the built-in graph when the plug-in view is unloaded', async () => {
    register({ id: 'radial', render: () => <div data-testid="radial" /> })
    await show()
    click(tab('Radial'))
    expect(host.querySelector('[data-testid="radial"]')).not.toBeNull()
    await act(() => Promise.resolve(registry.removePlugin('maps')))
    expect(tabs()).toEqual([])
    expect(host.querySelector('canvas')).not.toBeNull()
  })
})

describe('topic list', () => {
  it('counts a single topic in the singular', async () => {
    await show()
    expect(host.textContent).toContain('1 topic')
    expect(host.textContent).not.toContain('1 topics')
  })
})
