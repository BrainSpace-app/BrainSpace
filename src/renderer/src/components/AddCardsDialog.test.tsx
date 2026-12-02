// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Variant } from '../../../shared/cardTypes'
import { ReviewTypes } from './AddCardsDialog'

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
})
