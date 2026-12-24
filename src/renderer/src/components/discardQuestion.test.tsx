// @vitest-environment happy-dom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CodeDialog } from './CodeDialog'
import { IgnoredWordsDialog } from './IgnoredWordsDialog'
import { MathDialog } from './MathDialog'
import { SendToDeckDialog, SendToNoteDialog } from './PdfReferenceDialogs'
import { VariantsEditor } from './VariantsEditor'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
beforeEach(() => {
  ;(window as unknown as { api: object }).api = { noteTree: () => new Promise(() => {}) }
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ''
})

const payload = { pdfPath: 'a.pdf', page: 1, annotationId: null, quote: 'quote', comment: 'comment' }
const none = (): void => {}
const dialogs: [string, string, (onClose: () => void) => ReactNode][] = [
  ['formula', 'textarea', (onClose) => <MathDialog tex="x" display={false} isNew={false} onSave={none} onDelete={none} onCancel={onClose} />],
  ['code', 'textarea', (onClose) => <CodeDialog code="x" language="python" isNew={false} onSave={none} onDelete={none} onCancel={onClose} />],
  ['ignored words', 'input', (onClose) => <IgnoredWordsDialog words={['cer']} onSave={none} onClose={onClose} />],
  ['PDF note', 'textarea', (onClose) => <SendToNoteDialog payload={payload} onClose={onClose} onOpenNote={none} notify={none} />],
  ['PDF flashcard', 'textarea', (onClose) => <SendToDeckDialog payload={payload} decks={[]} onClose={onClose} onAdded={none} notify={none} />]
]

it.each(dialogs)('closes the %s dialog on Escape, and asks first once something was typed', (_, selector, dialog) => {
  const onClose = vi.fn()
  act(() => root.render(dialog(onClose)))
  const field = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`.modal ${selector}`)!
  const escape = (): void => act(() => void field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
  escape()
  expect(onClose).toHaveBeenCalledTimes(1)
  act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, 'typed')
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  escape()
  expect(onClose).toHaveBeenCalledTimes(1)
  expect(document.body.textContent).toContain('Discard')
})

it('asks before Escape or Cancel drops a card type that was typed in', () => {
  act(() => root.render(<VariantsEditor front="f" back="b" variants={[]} onChange={none} notify={none} />))
  const button = (name: string): HTMLButtonElement => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === name)!
  const click = (name: string): void => act(() => button(name).click())
  const question = (): HTMLInputElement | null => document.querySelector('input')
  const escape = (): void => act(() => void question()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
  const type = (): void =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(question(), 'typed')
      question()!.dispatchEvent(new Event('input', { bubbles: true }))
    })

  click('Multiple choice')
  escape()
  expect(question()).toBeNull()

  click('Multiple choice')
  type()
  escape()
  expect(document.body.textContent).toContain('Discard this card type?')
  click('Keep editing')
  expect(question()!.value).toBe('typed')
  expect(document.body.textContent).not.toContain('Discard this card type?')

  click('Cancel')
  click('Discard')
  expect(question()).toBeNull()
})
