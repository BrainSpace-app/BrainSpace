// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Modal, useDiscardQuestion } from './Modal'
import { RowMenu } from './RowMenu'
import { Dialog, DialogContent, DialogTitle } from './shadcn/dialog'
import { IconButton } from './ui'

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
/** A key pressed where the focus is, as the browser sends it; returns whether nothing handled it. */
const press = (key: string, init: KeyboardEventInit = {}): boolean => {
  let unhandled = true
  act(() => {
    unhandled = document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }))
  })
  return unhandled
}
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

it('keeps the document from seeing the focus leave for it, but not what loses the focus', () => {
  const atDocument = vi.fn()
  const onBlur = vi.fn()
  document.addEventListener('focusout', atDocument)
  act(() =>
    root.render(
      <>
        <button onBlur={onBlur}>Behind</button>
        <Modal title="Invitations" onClose={() => {}}>
          <button>Done</button>
        </Modal>
      </>
    )
  )
  atDocument.mockClear()
  const leave = (relatedTarget: HTMLElement | null): void =>
    act(() => void button('Behind').dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget })))
  leave(button('Done'))
  expect(atDocument).not.toHaveBeenCalled()
  expect(onBlur).toHaveBeenCalledTimes(1)
  leave(null)
  expect(atDocument).toHaveBeenCalledTimes(1)
  document.removeEventListener('focusout', atDocument)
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

it('closes on Escape pressed inside the dialog, and marks the key as handled', () => {
  const onClose = vi.fn()
  act(() => root.render(<Form onClose={onClose} />))
  expect(document.activeElement).toBe(document.querySelector('input'))
  expect(press('Escape')).toBe(false)
  expect(onClose).toHaveBeenCalledTimes(1)
})

it('asks before discarding input on Escape pressed inside the dialog', () => {
  const onClose = vi.fn()
  act(() => root.render(<Form onClose={onClose} />))
  type('Ciao')
  press('Escape')
  expect(onClose).not.toHaveBeenCalled()
  expect(document.body.textContent).toContain('Discard this card?')
  press('Escape')
  expect(document.body.textContent).not.toContain('Discard this card?')
  expect(onClose).not.toHaveBeenCalled()
})

it('leaves Escape to an input method that is composing text', () => {
  const onClose = vi.fn()
  act(() => root.render(<Form onClose={onClose} />))
  press('Escape', { isComposing: true })
  press('Escape', { keyCode: 229 })
  expect(onClose).not.toHaveBeenCalled()
})

it('asks once while Escape is held', () => {
  act(() => root.render(<Form onClose={vi.fn()} />))
  type('Ciao')
  press('Escape')
  press('Escape', { repeat: true })
  expect(document.body.textContent).toContain('Discard this card?')
})

it('gives the focus back to an editor that gave it up on Escape before the question came', () => {
  act(() => root.render(<Form onClose={vi.fn()} />))
  type('Ciao')
  const input = document.querySelector('input')!
  input.addEventListener('keydown', () => input.blur())
  press('Escape')
  act(() => button('Keep editing').click())
  expect(document.activeElement).toBe(input)
})

it('closes only the top one of two dialogs, and keeps the keys from the form and the page behind', () => {
  const behind = vi.fn()
  const atWindow = vi.fn()
  const lower = vi.fn()
  const upper = vi.fn()
  window.addEventListener('keydown', atWindow)
  const render = (both: boolean): void =>
    act(() =>
      root.render(
        <form onKeyDown={behind}>
          <Modal title="Lower" onClose={lower} onKeyDown={behind}>
            <input />
            {both && (
              <Modal title="Upper" onClose={upper}>
                <button>Insert</button>
              </Modal>
            )}
          </Modal>
        </form>
      )
    )
  render(false)
  render(true)
  expect(document.activeElement).toBe(button('Insert'))
  press('Enter', { metaKey: true })
  press('e')
  press('Escape')
  window.removeEventListener('keydown', atWindow)
  expect(upper).toHaveBeenCalledTimes(1)
  expect(lower).not.toHaveBeenCalled()
  expect(behind).not.toHaveBeenCalled()
  expect(atWindow).not.toHaveBeenCalled()
})

it('takes the focus from a dialog of the UI kit behind it, as the settings, and closes alone on Escape', () => {
  const onSettings = vi.fn()
  const onBlur = vi.fn()
  function Settings() {
    const [open, setOpen] = useState(false)
    return (
      <Dialog open onOpenChange={onSettings}>
        <DialogContent
          aria-describedby={undefined}
          onKeyDown={(e) => e.stopPropagation()}
          onEscapeKeyDown={(e) => document.querySelector('.backdrop') && e.preventDefault()}
        >
          <DialogTitle>Settings</DialogTitle>
          <button onClick={() => setOpen(true)} onBlur={onBlur}>
            Invitations
          </button>
          {open && (
            <Modal title="Invitations" onClose={() => setOpen(false)}>
              <button>Done</button>
            </Modal>
          )}
        </DialogContent>
      </Dialog>
    )
  }
  act(() => root.render(<Settings />))
  const opener = button('Invitations')
  act(() => opener.focus())
  act(() => opener.click())
  expect(document.activeElement).toBe(button('Done'))
  expect(onBlur).toHaveBeenCalledTimes(1)
  press('Escape')
  expect(document.querySelector('.backdrop')).toBeNull()
  expect(document.activeElement).toBe(opener)
  expect(onSettings).not.toHaveBeenCalled()
  press('Escape')
  expect(onSettings).toHaveBeenCalledWith(false)
})

it('leaves Escape to a control in it that stops the key', () => {
  const onClose = vi.fn()
  act(() =>
    root.render(
      <Modal title="Edit" onClose={onClose}>
        <input onKeyDown={(e) => e.stopPropagation()} />
      </Modal>
    )
  )
  press('Escape')
  expect(onClose).not.toHaveBeenCalled()
})

it('closes an open menu or tooltip in it first, and gives a menu its keys', () => {
  const onClose = vi.fn()
  const onKeyDown = vi.fn()
  act(() =>
    root.render(
      <Modal title="Card" onClose={onClose} onKeyDown={onKeyDown}>
        <RowMenu items={[['Delete', () => {}]]} />
        <IconButton icon="x" title="Bookmark" onClick={() => {}} />
      </Modal>
    )
  )
  press('Enter')
  expect(document.querySelector('[role="menu"]')).not.toBeNull()
  onKeyDown.mockClear()
  press('ArrowRight')
  press('Escape')
  expect(document.querySelector('[role="menu"]')).toBeNull()
  expect(onKeyDown).not.toHaveBeenCalled()
  expect(onClose).not.toHaveBeenCalled()

  vi.useFakeTimers()
  act(() => {
    document.querySelector('[aria-label="Bookmark"]')!.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }))
  })
  act(() => {
    document.querySelector('[aria-label="Bookmark"]')!.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' }))
  })
  act(() => void vi.advanceTimersByTime(300))
  vi.useRealTimers()
  expect(document.querySelector('[role="tooltip"]')).not.toBeNull()
  press('Escape')
  expect(document.querySelector('[role="tooltip"]')).toBeNull()
  expect(onClose).not.toHaveBeenCalled()
  press('Escape')
  expect(onClose).toHaveBeenCalledTimes(1)
})
