// @vitest-environment happy-dom
import { $getRoot, getNearestEditorFromDOMNode } from 'lexical'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DeckInfo } from '../../../shared/api'
import type { Variant } from '../../../shared/cardTypes'
import { AddCardsDialog, ReviewTypes } from './AddCardsDialog'

let edited: Variant[] = []
vi.mock('./VariantsEditor', () => ({
  VariantsEditor: ({ onChange }: { onChange: (variants: Variant[]) => void }) => <button onClick={() => onChange(edited)}>Edit types</button>
}))

const ordering = (prompt: string): Variant => ({ type: 'ordering', prompt, steps: ['a', 'b'] })
const made = (): Variant[] => [ordering('one'), ordering('two')]

let root: Root
let host: HTMLElement

const render = (card: Parameters<typeof ReviewTypes>[0]['card'], onSave: (v: Variant[]) => void): void =>
  act(() => root.render(<ReviewTypes card={card} notify={() => {}} onBack={() => {}} onSave={onSave} onClose={() => {}} writing={false} />))
const click = (label: string): void => act(() => [...document.querySelectorAll('button')].find((b) => b.textContent?.includes(label))!.click())
const save = (): void => click('Save types')
const edit = (variants: Variant[]): void => {
  edited = variants
  click('Edit types')
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

describe('ReviewTypes', () => {
  it('keeps AI types once when the review opens after AI finished', () => {
    const onSave = vi.fn()
    render({ id: 1, front: 'f', back: 'b', variants: made(), made: made(), ai: 'done' }, onSave)
    save()
    expect(onSave).toHaveBeenCalledWith(made())
  })

  it('adds AI types that arrive while the review is open', () => {
    const onSave = vi.fn()
    const card = { id: 1, front: 'f', back: 'b', variants: [], ai: 'working' as const }
    render(card, onSave)
    render({ ...card, variants: made(), made: made(), ai: 'done' }, onSave)
    save()
    expect(onSave).toHaveBeenCalledWith(made())
  })
  it('keeps the changes made in the review and puts the AI types after them', async () => {
    const onSave = vi.fn()
    const card = { id: 1, front: 'f', back: 'b', variants: [ordering('removed')], ai: 'working' as const }
    render(card, onSave)
    await act(() => vi.dynamicImportSettled())
    edit([ordering('own')])
    render({ ...card, variants: [ordering('removed'), ...made()], made: made(), ai: 'done' }, onSave)
    save()
    expect(onSave).toHaveBeenCalledWith([ordering('own'), ...made()])
  })

  it('adds an AI type only once when the same one was added in the review', async () => {
    const onSave = vi.fn()
    const card = { id: 1, front: 'f', back: 'b', variants: [], ai: 'working' as const }
    render(card, onSave)
    await act(() => vi.dynamicImportSettled())
    edit([ordering('two')])
    render({ ...card, variants: made(), made: made(), ai: 'done' }, onSave)
    save()
    expect(onSave).toHaveBeenCalledWith([ordering('two'), ordering('one')])
  })

  it('takes in only as many AI types as a card can have', () => {
    const onSave = vi.fn()
    const own = Array.from({ length: 19 }, (_, i) => ordering(`own ${i}`))
    const card = { id: 1, front: 'f', back: 'b', variants: own, ai: 'working' as const }
    render(card, onSave)
    render({ ...card, variants: [...own, ordering('one')], made: made(), ai: 'done' }, onSave)
    save()
    expect(onSave).toHaveBeenCalledWith([...own, ordering('one')])
  })
})

describe('AddCardsDialog', () => {
  it('empties the fields and puts the cursor in Front after a card was added', async () => {
    const addCard = vi.fn(() => Promise.resolve({ id: 1 }))
    window.api = { addCard, sameFront: () => Promise.resolve(null) } as unknown as typeof window.api
    const decks = [{ id: 1, name: 'Deck', path: 'Deck', parentId: null, depth: 0 }] as DeckInfo[]
    act(() => root.render(<AddCardsDialog decks={decks} deckId={1} onAdded={() => {}} onClose={() => {}} notify={() => {}} />))
    await act(() => vi.dynamicImportSettled())
    const fields = [...document.querySelectorAll('.editor-input')]
    // browsers move the focus along with the selection, happy-dom does not
    const selected = (): number => fields.findIndex((field) => field.contains(document.getSelection()!.anchorNode))
    for (const field of fields) act(() => getNearestEditorFromDOMNode(field)!.update(() => void $getRoot().selectEnd().insertText('text'), { discrete: true }))
    expect(selected()).toBe(1)

    await act(async () => {
      document.querySelector('form')!.requestSubmit()
      await Promise.resolve()
    })

    expect(addCard).toHaveBeenCalledOnce()
    expect(fields.map((field) => field.textContent)).toEqual(['', ''])
    expect(selected()).toBe(0)
  })
})
