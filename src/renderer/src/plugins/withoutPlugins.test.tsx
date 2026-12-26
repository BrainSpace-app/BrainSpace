// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainSpaceApi, CardRecord, DeckInfo } from '../../../shared/api'
import type { ExtensionPoint, PluginInfo } from '../../../shared/plugins'
import { CardList } from '../components/Cards'
import { CardTypeSettings } from '../components/CardTypeSettings'
import { Settings } from '../views/Settings'
import { DeckPage } from '../views/DeckPage'
import { DEFAULT_APPEARANCE } from '../appearance'
import { setPluginInfos } from './info'
import { registrationsFor, registry } from './registry'

vi.mock('../components/shadcn/alert', async () => (await import('./shadcnTesting')).alert)
vi.mock('../components/shadcn/button', async () => (await import('./shadcnTesting')).button)

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const deck = {
  id: 1,
  name: 'Biology',
  parentId: null,
  path: 'Biology',
  depth: 0,
  showQuestionWithAnswer: true,
  icon: null,
  cover: null,
  description: '',
  dashboard: null,
  progress: { new: 1, learning: 0, young: 0, mature: 0, suspended: 0 },
  counts: { new: 1, learning: 0, review: 0 },
  total: 2
} satisfies DeckInfo

const card: CardRecord = {
  id: 7,
  front: 'Mitochondria',
  back: 'Powerhouse',
  variants: [],
  deckId: 1,
  deckName: 'Biology',
  tags: '',
  suspended: false,
  bookmarked: false,
  kind: 'new',
  due: 0,
  reps: 0,
  lapses: 0
}

const info = (extendsPoints: ExtensionPoint[]): PluginInfo => ({
  id: 'ai',
  api: 1,
  name: 'AI',
  version: '1.0.0',
  author: '',
  description: '',
  icon: null,
  extends: extendsPoints,
  permissions: [],
  enabled: true,
  status: 'ok',
  check: null,
  runtimeErrors: [],
  mcpTools: [],
  importFormats: [],
  exportFormats: [],
  cardTypes: [],
  syncTargets: [],
  graphViews: [],
  statsBlocks: [],
  hasUi: true,
  hasBackend: true,
  requires: [],
  exports: [],
  waitingFor: [],
  waitingReason: null,
  neededBy: [],
  menuItems: [],
  themes: []
})

const answers: Record<string, unknown> = {
  decks: [deck],
  recentDecks: [],
  noteTree: [],
  searchCards: [card],
  stats: { total: 2, newCards: 1, learning: 0, young: 0, mature: 0, suspended: 0, reviewsToday: 0, retention: null, history: [], forecast: [] },
  fsrsFit: { enabled: false, last: null },
  mcpStatus: { enabled: false, running: false, port: 1, url: '', error: null, token: '' },
  notesFolder: '/notes',
  checkForUpdate: null,
  appInfo: { version: '1.0.0', commit: null }
}

let host: HTMLElement
let root: Root

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  window.api = new Proxy(
    {},
    {
      get: (_target, name: string) => (name.startsWith('on') ? () => () => {} : () => Promise.resolve(answers[name]))
    }
  ) as BrainSpaceApi
  installed([])
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  registry.clear()
  installed([])
})

const installed = (list: PluginInfo[]): void => {
  answers.plugins = list
  setPluginInfos(list)
}

const render = async (ui: React.ReactElement): Promise<string> => {
  await act(() => Promise.resolve(root.render(ui)))
  await act(() => new Promise((resolve) => setTimeout(resolve, 250)))
  return host.textContent ?? ''
}
const dashboard = (
  <DeckPage
    deck={deck}
    decks={[deck]}
    version={0}
    onStudy={vi.fn()}
    onGraph={vi.fn()}
    onAdd={vi.fn()}
    onDeleteDeck={vi.fn()}
    onForgetDeck={vi.fn()}
    onPrintDeck={vi.fn()}
    onShareDeck={vi.fn()}
    onExportDeck={vi.fn()}
    reload={() => Promise.resolve()}
    notify={vi.fn()}
  />
)
/** Opens a ⋯ menu the way Radix's trigger listens for it: a pointer press, not a click. */
const openMenu = (button: HTMLElement): void =>
  act(() => {
    button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }))
  })

const AI_WORDS = /Ask AI|Talk|study assistant|Study assistant|Claude|Dialog|voice|OpenAI/

describe('without plug-ins', () => {
  it('the deck page has no voice or AI buttons', async () => {
    const text = await render(dashboard)
    expect(text).toContain('Biology')
    expect(text).toContain('Add cards')
    expect(text).not.toMatch(AI_WORDS)
  })

  it('the deck menu, and a card’s menu, have no AI entries', async () => {
    await render(dashboard)
    openMenu(host.querySelector<HTMLButtonElement>('.row-actions .row-menu button')!)
    expect(document.querySelector('[role="menu"]')?.textContent).not.toMatch(AI_WORDS)
    const text = await render(
      <CardList decks={[deck]} deckId={1} query="" version={0} onCount={vi.fn()} onChanged={vi.fn()} onTag={vi.fn()} notify={vi.fn()} />
    )
    expect(text).toContain('Mitochondria')
    act(() => {
      host.querySelector('tr td')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    })
    expect(document.querySelector('[role="menu"]')?.textContent).toContain('Edit')
    expect(document.querySelector('[role="menu"]')?.textContent).not.toMatch(AI_WORDS)
  })

  it('the settings have no voice, assistant, Claude or AI-check settings', async () => {
    await render(
      <Settings
        decks={[deck]}
        appearance={DEFAULT_APPEARANCE}
        onChange={vi.fn()}
        onImportDeckFile={vi.fn()}
        onClose={vi.fn()}
        initialSection="study"
        reload={() => Promise.resolve()}
        notify={vi.fn()}
      />
    )
    const text = document.querySelector('[role="dialog"]')?.textContent ?? ''
    expect(text).toContain('Card types')
    expect(text).not.toMatch(/study assistant|Study assistant|Claude Code|Dialog|voice|OpenAI|AI checks|AI model|Automatically add other card types/)
  })
})

describe('with plug-ins', () => {
  it('shows the AI settings for card types only for the plug-in that provides them', async () => {
    installed([info(['cards.suggestVariants'])])
    let text = await render(<CardTypeSettings />)
    expect(text).toContain('Automatically add other card types')
    expect(text).not.toContain('AI checks typed answers')
    installed([info(['study.judgeTypedAnswer'])])
    text = await render(<CardTypeSettings />)
    expect(text).toContain('AI checks typed answers')
    expect(text).not.toContain('Automatically add other card types')
  })

  it('does not count a plug-in that is off or failed', async () => {
    installed([{ ...info(['study.judgeTypedAnswer']), enabled: false, status: 'disabled' }, { ...info(['cards.suggestVariants']), status: 'failed' }])
    const text = await render(<CardTypeSettings />)
    expect(text).not.toContain('AI checks')
    expect(text).not.toContain('Automatically add other card types')
  })

  it('adds the plug-ins’ buttons and menu items where the AI ones were', async () => {
    const click = vi.fn()
    const register = registrationsFor('ai', ['deck.action', 'card.menu', 'deck.menu'], registry)
    register.deckAction({ id: 'ask', label: 'Ask AI', onClick: click })
    register.deckMenu({ id: 'm', label: 'Summarize deck', onClick: click })
    register.cardMenu({ id: 'c', label: 'Explain card', onClick: click })
    expect(await render(dashboard)).toContain('Ask AI')
    openMenu(host.querySelector<HTMLButtonElement>('.row-actions .row-menu button')!)
    expect(document.querySelector('[role="menu"]')?.textContent).toContain('Summarize deck')
    await render(
      <CardList decks={[deck]} deckId={1} query="" version={0} onCount={vi.fn()} onChanged={vi.fn()} onTag={vi.fn()} notify={vi.fn()} />
    )
    act(() => {
      host.querySelector('tr td')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    })
    expect(document.querySelector('[role="menu"]')?.textContent).toContain('Explain card')
  })
})
