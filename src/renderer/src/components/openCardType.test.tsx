// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainSpaceApi, CardRecord, DeckInfo } from '../../../shared/api'
import type { Variant } from '../../../shared/cardTypes'
import type { PluginInfo } from '../../../shared/plugins'
import { setPluginInfos } from '../plugins/info'
import { registrationsFor, registry } from '../plugins/registry'
import { AddCardsDialog, ReviewTypes } from './AddCardsDialog'
import { CardViewer } from './Cards'

vi.mock('./FieldInput.lazy', () => ({
  FieldInput: ({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) => (
    <input aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />
  )
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const CLOZE = 'Glycolysis happens in the {{cytoplasm}}'
const cloze: Variant = { type: 'cloze', text: CLOZE }
const statement: Variant = { type: 'trueFalse', statement: 'Cells divide', correct: true }
const deck = { id: 1, name: 'Biology', parentId: null, path: 'Biology', depth: 0, showQuestionWithAnswer: true } as unknown as DeckInfo
const aiPlugin = { id: 'ai', enabled: true, status: 'ok', extends: ['cards.suggestVariants'], cardTypes: [] } as unknown as PluginInfo

let root: Root
let host: HTMLElement
let addCard: ReturnType<typeof vi.fn>
let api: Record<string, unknown>
let scrolledTo: string[]

const flush = (): Promise<void> => act(() => vi.dynamicImportSettled())
const render = async (view: React.ReactNode): Promise<void> => {
  act(() => root.render(view))
  await flush()
}
const button = (label: string): HTMLButtonElement | undefined => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)
const click = async (label: string): Promise<void> => {
  act(() => button(label)!.click())
  await flush()
}
const type = (selector: string, value: string): void =>
  act(() => {
    const field = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
const clozeField = (): HTMLTextAreaElement | null => document.querySelector('textarea')
const fillInCard = (): void => {
  type('[aria-label="Front"]', 'front')
  type('[aria-label="Back"]', 'back')
}
const added = (): Variant[][] => addCard.mock.calls.map(([card]) => (card as { variants: Variant[] }).variants)

beforeEach(() => {
  addCard = vi.fn(() => Promise.resolve({ id: addCard.mock.calls.length }))
  api = { addCard, plugins: () => Promise.resolve([]) }
  window.api = new Proxy(api, {
    get: (target, name: string) => target[name] ?? (name.startsWith('on') ? () => () => {} : () => Promise.resolve(null))
  }) as unknown as BrainSpaceApi
  scrolledTo = []
  vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
    scrolledTo.push(this.textContent ?? '')
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  setPluginInfos([])
  registry.clear()
  vi.restoreAllMocks()
})

describe('Add card while a card type is open', () => {
  beforeEach(async () => {
    await render(<AddCardsDialog decks={[deck]} deckId={1} onAdded={() => {}} onClose={() => {}} notify={() => {}} />)
    if (button('Advanced')!.getAttribute('aria-checked') !== 'true') await click('Advanced')
    fillInCard()
  })

  it('saves the open type with the card and closes it for the next one', async () => {
    await click('Cloze')
    type('textarea', CLOZE)
    await click('Add card')
    expect(added()).toEqual([[cloze]])
    expect(clozeField()).toBeNull()
    fillInCard()
    await click('Add card')
    expect(added()).toEqual([[cloze], []])
  })

  it('saves it with ⌘↵ in its field too', async () => {
    await click('Cloze')
    type('textarea', CLOZE)
    act(() => void clozeField()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true })))
    await flush()
    expect(added()).toEqual([[cloze]])
  })

  it('drops a type left blank', async () => {
    await click('Cloze')
    await click('Add card')
    expect(added()).toEqual([[]])
    expect(clozeField()).toBeNull()
  })

  it('drops a type with only empty fields added or a tick changed', async () => {
    await click('Multiple choice')
    await click('Option')
    act(() => document.querySelector<HTMLButtonElement>('[aria-label="Option 2 is right"]')!.click())
    await click('Add card')
    expect(added()).toEqual([[]])
  })

  it("drops a plug-in's type left blank", async () => {
    act(() => registrationsFor('spell-quiz', ['card.type'], registry, [], ['spell']).cardType({ id: 'spell', label: 'Spelling', render: () => null, edit: () => <p>Word</p> }))
    await click('Spelling')
    await click('Add card')
    expect(added()).toEqual([[]])
  })

  it('reverses a card only once', async () => {
    await click('Reversed')
    expect(button('Reversed')).toBeUndefined()
    await click('Add card')
    expect(added()).toEqual([[{ type: 'reversed' }]])
  })

  it('does not add the card while the type is half filled in, and shows what is missing each time', async () => {
    await click('Cloze')
    scrolledTo = []
    type('textarea', 'no gap')
    await click('Add card')
    await click('Add card')
    expect(addCard).not.toHaveBeenCalled()
    expect(clozeField()!.value).toBe('no gap')
    const error = document.querySelector('[role="alert"]')!.textContent
    expect(error).toBeTruthy()
    expect(scrolledTo).toEqual([error, error])
  })

  it('saves the changes to a type that was opened again', async () => {
    await click('Cloze')
    type('textarea', 'The {{old}} text')
    await click('Add')
    act(() => document.querySelector<HTMLButtonElement>('[aria-label="Open Cloze"]')!.click())
    type('textarea', CLOZE)
    await click('Add card')
    expect(added()).toEqual([[cloze]])
  })

  it('keeps what was typed when the card cannot be saved', async () => {
    addCard.mockRejectedValueOnce(new Error('disk full'))
    await click('Cloze')
    type('textarea', CLOZE)
    await click('Add card')
    expect(clozeField()!.value).toBe(CLOZE)
    await click('Add card')
    expect(added()).toEqual([[cloze], [cloze]])
  })

  it('neither saves an open AI suggestion nor offers it for the next card', async () => {
    api.suggestVariants = () => Promise.resolve([cloze])
    act(() => setPluginInfos([aiPlugin]))
    act(() => [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Suggest card types'))!.click())
    await flush()
    act(() => document.querySelector<HTMLButtonElement>('[aria-label="Open Cloze"]')!.click())
    expect(clozeField()!.value).toBe(CLOZE)
    await click('Add card')
    expect(added()).toEqual([[]])
    expect(clozeField()).toBeNull()
    expect(document.querySelector('[aria-label="Open Cloze"]')).toBeNull()
  })
})

describe('Save types while a card type is open', () => {
  const card = { id: 1, front: 'f', back: 'b', variants: [], ai: 'working' as const }
  const review = (onSave: (variants: Variant[]) => void, change: Partial<Parameters<typeof ReviewTypes>[0]['card']> = {}): Promise<void> =>
    render(<ReviewTypes card={{ ...card, ...change }} notify={() => {}} onBack={() => {}} onSave={onSave} onClose={() => {}} writing={false} />)

  it('saves the open type, after the AI types that arrived meanwhile', async () => {
    const onSave = vi.fn()
    await review(onSave)
    await click('Cloze')
    type('textarea', CLOZE)
    await review(onSave, { variants: [statement], made: [statement], ai: 'done' })
    expect(clozeField()!.value).toBe(CLOZE)
    await click('Save types')
    expect(onSave).toHaveBeenCalledExactlyOnceWith([statement, cloze])
  })

  it('adds a new type after the AI types that arrived meanwhile', async () => {
    const onSave = vi.fn()
    await review(onSave)
    await click('Cloze')
    type('textarea', CLOZE)
    await review(onSave, { variants: [statement], made: [statement], ai: 'done' })
    await click('Add')
    await click('Save types')
    expect(onSave).toHaveBeenCalledExactlyOnceWith([statement, cloze])
  })

  it('does not save a half-filled type', async () => {
    const onSave = vi.fn()
    await review(onSave)
    await click('Cloze')
    type('textarea', 'no gap')
    await click('Save types')
    expect(onSave).not.toHaveBeenCalled()
    expect(document.querySelector('[role="alert"]')).not.toBeNull()
  })
})

describe('Save in the card editor while a card type is open', () => {
  const card: CardRecord = { id: 7, front: 'f', back: 'b', variants: [statement], deckId: 1, deckName: 'Biology', tags: '', suspended: false, bookmarked: false, kind: 'new', due: 0, reps: 0, lapses: 0 }
  let updateCard: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    updateCard = vi.fn(() => Promise.resolve())
    api.updateCard = updateCard
    api.syncCardVersions = () => Promise.resolve([])
    await render(<CardViewer cards={[card]} startId={7} startEditing decks={[deck]} notify={() => {}} onClose={() => {}} onChanged={() => Promise.resolve()} />)
    await click('Cloze')
  })

  it('saves the open type with the card', async () => {
    type('textarea', CLOZE)
    await click('Save')
    expect(updateCard).toHaveBeenCalledExactlyOnceWith(7, expect.objectContaining({ variants: [statement, cloze] }))
  })

  it('does not save a half-filled type', async () => {
    type('textarea', 'no gap')
    await click('Save')
    expect(updateCard).not.toHaveBeenCalled()
    expect(document.querySelector('[role="alert"]')).not.toBeNull()
  })
})
