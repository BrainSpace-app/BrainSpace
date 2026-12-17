// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Modal, useDiscardQuestion } from './Modal'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLElement
beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ''
})

/** A form like Add cards: `text` is what was typed. */
function Form({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState('')
  const { close, question } = useDiscardQuestion(text !== '', onClose, 'this card')
  return (
    <Modal title="Add cards" onClose={() => close()} keepOpen={text !== ''} notice={question} footer={<button onClick={() => close()}>Done</button>}>
      <input aria-label="Front" value={text} onChange={(e) => setText(e.target.value)} />
    </Modal>
  )
}

const backdrop = (): HTMLElement => document.querySelector('.backdrop')!
const escape = (): void => void act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
const button = (text: string): HTMLButtonElement => [...document.querySelectorAll('button')].find((b) => b.textContent === text)!
const type = (value: string): void => {
  const input = document.querySelector('input')!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it('closes an empty form at once, by a click next to it', () => {
  const onClose = vi.fn()
  act(() => {
    root.render(<Form onClose={onClose} />)
  })
  act(() => {
    backdrop().dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  })
  expect(onClose).toHaveBeenCalledTimes(1)
})

it('keeps a form with input open on a click next to it, and asks on Escape and Done', () => {
  const onClose = vi.fn()
  act(() => {
    root.render(<Form onClose={onClose} />)
  })
  type('Ciao')
  act(() => {
    backdrop().dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  })
  expect(onClose).not.toHaveBeenCalled()
  expect(document.body.textContent).not.toContain('Discard this card?')

  escape()
  expect(document.body.textContent).toContain('Discard this card?')
  act(() => button('Keep editing').click())
  expect(document.body.textContent).not.toContain('Discard this card?')
  expect(document.querySelector('input')!.value).toBe('Ciao')

  act(() => button('Done').click())
  act(() => button('Discard').click())
  expect(onClose).toHaveBeenCalledTimes(1)
})

it('asks before leaving the editor without closing the dialog, and does that on Discard', () => {
  const onClose = vi.fn()
  const left = vi.fn()
  function Editor() {
    const [text, setText] = useState('changed')
    const { close, question } = useDiscardQuestion(text !== '', onClose)
    return (
      <Modal title="Edit" onClose={() => close()} keepOpen notice={question} footer={<button onClick={() => close(() => { setText(''); left() })}>Cancel</button>}>
        <p>{text}</p>
      </Modal>
    )
  }
  act(() => {
    root.render(<Editor />)
  })
  act(() => button('Cancel').click())
  expect(left).not.toHaveBeenCalled()
  expect(document.body.textContent).toContain('Discard your changes?')
  act(() => button('Discard').click())
  expect(left).toHaveBeenCalledTimes(1)
  expect(onClose).not.toHaveBeenCalled()
  expect(document.body.textContent).not.toContain('Discard your changes?')
})

it('forgets the question when the input is undone, and asks anew later', () => {
  const onClose = vi.fn()
  act(() => {
    root.render(<Form onClose={onClose} />)
  })
  type('Ciao')
  escape()
  expect(document.body.textContent).toContain('Discard this card?')
  type('')
  expect(document.body.textContent).not.toContain('Discard this card?')
  type('Ciao!')
  expect(document.body.textContent).not.toContain('Discard this card?')
  expect(onClose).not.toHaveBeenCalled()
})

it('keeps its focus events from the document, where a dialog of the UI kit traps the focus', () => {
  const atDocument = vi.fn()
  document.addEventListener('focusin', atDocument)
  act(() =>
    root.render(
      <Modal title="Install a plug-in?" onClose={() => {}} footer={<button>Install</button>}>
        <p>Sure?</p>
      </Modal>
    )
  )
  act(() => {
    document.querySelector('button')!.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
  })
  expect(atDocument).not.toHaveBeenCalled()
  document.removeEventListener('focusin', atDocument)
})

it('moves the focus into the dialog, keeps Tab inside it, and gives the focus back when it closes', () => {
  const opener = document.createElement('button')
  document.body.append(opener)
  opener.focus()
  act(() =>
    root.render(
      <Modal title="Rename" onClose={() => {}} footer={<button>Save</button>}>
        <input aria-label="Name" />
      </Modal>
    )
  )
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Name"]')!
  const save = button('Save')
  expect(document.activeElement).toBe(input)
  save.focus()
  act(() => {
    save.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
  })
  expect(document.activeElement).toBe(input)
  act(() => root.render(<></>))
  expect(document.activeElement).toBe(opener)
})

it('gives the focus back to what opened it, also when a button in it takes the focus at once', () => {
  const opener = document.body.appendChild(document.createElement('button'))
  opener.focus()
  act(() => {
    root.render(
      <Modal title="Delete" onClose={vi.fn()}>
        <button autoFocus>Cancel</button>
      </Modal>
    )
  })
  expect(document.activeElement?.textContent).toBe('Cancel')
  act(() => root.render(null))
  expect(document.activeElement).toBe(opener)
})

it('gives the focus back to what opened a dialog that was replaced by the one closing', () => {
  function Options() {
    const [shown, setShown] = useState<'options' | 'delete' | null>(null)
    return (
      <>
        <button onClick={() => setShown('options')}>Options…</button>
        {shown === 'options' && (
          <Modal title="Options" onClose={() => setShown(null)}>
            <button onClick={() => setShown('delete')}>Delete deck…</button>
          </Modal>
        )}
        {shown === 'delete' && (
          <Modal title="Delete?" onClose={() => setShown(null)}>
            <button>Delete</button>
          </Modal>
        )}
      </>
    )
  }
  act(() => root.render(<Options />))
  const opener = button('Options…')
  opener.focus()
  act(() => opener.click())
  const remove = button('Delete deck…')
  remove.focus()
  act(() => remove.click())
  expect(document.activeElement).toBe(button('Delete'))

  escape()
  expect(document.querySelector('.backdrop')).toBeNull()
  expect(document.activeElement).toBe(opener)
})

it('gives the focus back to the form when the discard question goes', () => {
  act(() => root.render(<Form onClose={vi.fn()} />))
  type('ciao')
  const input = document.querySelector('input')!
  input.focus()

  escape()
  expect(document.activeElement).toBe(button('Keep editing'))
  act(() => button('Keep editing').click())
  expect(document.activeElement).toBe(input)

  escape()
  escape()
  expect(button('Keep editing')).toBeUndefined()
  expect(document.activeElement).toBe(input)
})
