// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainSpaceApi, StudySession } from '../../../shared/api'
import type { PluginVariant, Variant } from '../../../shared/cardTypes'
import type { PluginCardType } from '../../../shared/pluginUi'
import { VariantsEditor } from '../components/VariantsEditor'
import { Study } from '../views/Study'
import { setPluginInfos } from './info'
import { registrationsFor, registry } from './registry'

// DOMPurify does not parse correctly in happy-dom
vi.mock('dompurify', () => {
  const purifier = { addHook: () => {}, sanitize: (html: string) => html }
  return { default: Object.assign(() => purifier, purifier) }
})

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const variant: PluginVariant = { type: 'plugin', plugin: 'spell-quiz', kind: 'spell', data: { word: 'Straße' } }
const DECLARED = ['spell']

let host: HTMLElement
let root: Root
let api: Record<string, ReturnType<typeof vi.fn>>

const register = (type: Partial<PluginCardType> & { id: string }, declared = DECLARED): void =>
  registrationsFor('spell-quiz', ['card.type'], registry, [], declared).cardType({ label: 'Spelling', render: () => null, ...type })

const session = (presentation: unknown): StudySession => ({
  item: {
    card: { id: 7, front: '<p>Front</p>', back: '<p>The back</p>' },
    bookmarked: false,
    intervals: ['1m', '10m', '1d', '3d'],
    queue: 'new',
    presentation: presentation as never
  },
  counts: { new: 1, learning: 0, review: 0 },
  nextLearningAt: null,
  showQuestionWithAnswer: true
})

const text = (): string => host.textContent ?? ''
const click = (label: RegExp | string): void => {
  const button = [...host.querySelectorAll('button')].find((b) => (typeof label === 'string' ? b.textContent === label : label.test(b.textContent ?? '')))
  if (!button) throw new Error(`no button ${String(label)} in: ${text()}`)
  act(() => button.click())
}

async function study(presentation: unknown): Promise<void> {
  api.study.mockResolvedValue(session(presentation))
  await act(() => Promise.resolve(root.render(<Study deckId={1} deckName="Deck" decks={[]} onDone={() => {}} onChanged={() => {}} notify={() => {}} />)))
  await act(() => Promise.resolve())
}

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  api = {
    study: vi.fn(),
    answer: vi.fn(() => Promise.resolve({ leech: false, suspended: false })),
    plugins: vi.fn(() => Promise.resolve([])),
    onPluginsChanged: vi.fn(() => () => {}),
    pluginUiReport: vi.fn(() => Promise.resolve()),
    appEvent: vi.fn(() => Promise.resolve()),
    setSetting: vi.fn(() => Promise.resolve()),
    suggestVariants: vi.fn()
  }
  window.api = api as unknown as BrainSpaceApi
  setPluginInfos([])
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  registry.clear()
  vi.restoreAllMocks()
})

describe('registering a card type', () => {
  it('needs the point and the id declared in the manifest', () => {
    const make = (): void => registrationsFor('spell-quiz', ['page'], registry, [], DECLARED).cardType({ id: 'spell', label: 'S', render: () => null })
    expect(make).toThrow(/card\.type/)
    expect(() => register({ id: 'other' })).toThrow(/“other”.*cardTypes/)
    expect(() => register({ id: 'spell' }, [])).toThrow(/cardTypes/)
    expect(registry.get('cardType')).toHaveLength(0)
  })

  it('needs a label and a render function, and an edit that is a function when given', () => {
    expect(() => register({ id: 'spell', render: undefined as never })).toThrow(/needs id, label, render/)
    expect(() => register({ id: 'spell', label: '' })).toThrow(/needs id, label, render/)
    expect(() => register({ id: 'spell', edit: 'x' as never })).toThrow(/edit must be a function/)
    register({ id: 'spell', edit: () => null })
    expect(registry.get('cardType')).toHaveLength(1)
    expect(() => register({ id: 'spell' })).toThrow(/twice/)
  })
})

describe('studying a plug-in card type', () => {
  const shown = { ...variant, index: 0 }

  it('renders the type with its data and reports the verdict as the suggested rating', async () => {
    register({
      id: 'spell',
      render: ({ card, data, onAnswer }) => (
        <div>
          <p>Spell: {(data as { word: string }).word} for card {card.id}</p>
          <button onClick={() => onAnswer({ verdict: 'partly', detail: 'one letter off' })}>Done</button>
        </div>
      )
    })
    await study(shown)
    expect(text()).toContain('Spell: Straße for card 7')
    expect(text()).not.toContain('The back')
    click('Done')
    expect(text()).toContain('Partly right')
    expect(text()).toContain('one letter off')
    expect(text()).toContain('The back')
    // partly right suggests Hard, rating 2
    click(/Rate Hard/)
    expect(api.answer).toHaveBeenCalledWith(7, 2, expect.any(Number))
  })

  it('takes the first answer only', async () => {
    register({
      id: 'spell',
      render: ({ onAnswer }) => (
        <button
          onClick={() => {
            onAnswer({ verdict: 'right' })
            onAnswer({ verdict: 'wrong' })
          }}
        >
          Go
        </button>
      )
    })
    await study(shown)
    click('Go')
    expect(text()).toContain('Right')
    click(/Rate Good/)
    expect(api.answer).toHaveBeenCalledWith(7, 3, expect.any(Number))
  })

  it('leaves the rating to the learner for a verdict it does not know', async () => {
    register({ id: 'spell', render: ({ onAnswer }) => <button onClick={() => onAnswer({ verdict: 'great' } as never)}>Go</button> })
    await study(shown)
    click('Go')
    expect(text()).toContain('rate yourself')
    expect(text()).toContain('Again')
  })

  it('falls back to the plain card when the renderer throws', async () => {
    register({
      id: 'spell',
      render: () => {
        throw new Error('broken')
      }
    })
    await study(shown)
    expect(text()).toContain('Front')
    expect(text()).toContain('Show answer')
    click(/^Show answer/)
    expect(text()).toContain('The back')
    expect(console.error).toHaveBeenCalled()
  })

  it('falls back to the plain card when the type is not registered', async () => {
    await study(shown)
    expect(text()).toContain('Front')
    click(/^Show answer/)
    expect(text()).toContain('The back')
  })

  it('lets the learner show the answer without answering the question', async () => {
    register({ id: 'spell', render: () => <p>Spell it</p> })
    await study(shown)
    expect(text()).toContain('Spell it')
    click(/^Show answer/)
    expect(text()).toContain('rate yourself')
  })
})

describe('editing a plug-in card type', () => {
  const edited = (variants: Variant[], onChange = vi.fn()): ReturnType<typeof vi.fn> => {
    act(() => root.render(<VariantsEditor front="f" back="b" variants={variants} onChange={onChange} notify={() => {}} />))
    return onChange
  }

  it('shows an add button for a type with an editor and writes what the editor gives into the variant', () => {
    register({
      id: 'spell',
      edit: ({ data, onChange }) => <input aria-label="word" value={(data as { word?: string }).word ?? ''} onChange={(e) => onChange({ word: e.target.value })} />
    })
    const onChange = edited([])
    click('Spelling')
    const input = host.querySelector<HTMLInputElement>('input[aria-label="word"]')!
    expect(input.value).toBe('')
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Straße')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    click(/^\s*Add\s*$/)
    expect(onChange).toHaveBeenCalledWith([{ type: 'plugin', plugin: 'spell-quiz', kind: 'spell', data: { word: 'Straße' } }])
  })

  it('has no button for a type without an editor, and shows the type of a card as a tile', () => {
    register({ id: 'spell' })
    edited([variant])
    expect(text()).not.toContain('Spelling')
    expect(host.querySelector('[aria-label="Open spell"]')).not.toBeNull()
    expect(text()).toContain('spell-quiz · spell')
  })

  it('refuses data that is too big when the type is saved', () => {
    register({ id: 'spell', edit: ({ onChange }) => <button onClick={() => onChange({ text: 'x'.repeat(20_000) })}>Fill</button> })
    const onChange = edited([])
    click('Spelling')
    click('Fill')
    click(/^\s*Add\s*$/)
    expect(text()).toContain('too big')
    expect(onChange).not.toHaveBeenCalled()
  })
})
