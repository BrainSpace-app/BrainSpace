// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Help } from '../views/Help'
import { HelpContext, HelpLink } from './HelpLink'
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
const escape = (): void => void act(() => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
const click = (element: Element): Promise<void> =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5))
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      element.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0 }))
    }
    await new Promise((resolve) => setTimeout(resolve, 5))
  })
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

it('closes an empty form at once, by a click next to it', async () => {
  const onClose = vi.fn()
  act(() => {
    root.render(<Form onClose={onClose} />)
  })
  await click(backdrop())
  expect(onClose).toHaveBeenCalledTimes(1)
})

it('keeps a form with input open on a click next to it, and asks on Escape and Done', async () => {
  const onClose = vi.fn()
  act(() => {
    root.render(<Form onClose={onClose} />)
  })
  type('Ciao')
  await click(backdrop())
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

it('stays open on a click on a message over it', async () => {
  const onClose = vi.fn()
  const toast = document.body.appendChild(document.createElement('div'))
  toast.className = 'toast-region'
  toast.innerHTML = '<button>Undo</button>'
  act(() => root.render(<Form onClose={onClose} />))
  await click(toast.querySelector('button')!)
  expect(onClose).not.toHaveBeenCalled()
  await click(backdrop())
  expect(onClose).toHaveBeenCalledTimes(1)
})

it('is named by its title and hides the page behind it from screen readers', () => {
  act(() => root.render(<Form onClose={vi.fn()} />))
  const dialog = document.querySelector('.modal')!
  expect(document.getElementById(dialog.getAttribute('aria-labelledby')!)?.textContent).toBe('Add cards')
  expect(dialog.getAttribute('aria-modal')).toBe('true')
  expect(host.getAttribute('aria-hidden')).toBe('true')
})

it('focuses the field that asks for it, also over another dialog that holds the focus', () => {
  const render = (both: boolean): void =>
    act(() =>
      root.render(
        <Modal title="Edit card" onClose={vi.fn()}>
          <button>Code</button>
          {both && (
            <Modal title="Insert code" onClose={vi.fn()}>
              <select />
              <textarea autoFocus />
            </Modal>
          )}
        </Modal>
      )
    )
  render(false)
  expect(document.activeElement).toBe(button('Code'))
  render(true)
  expect(document.activeElement).toBe(document.querySelector('textarea'))
  render(false)
  expect(document.activeElement).toBe(button('Code'))
})

it('lets the help opened from it come to the front, close alone and give the focus back', async () => {
  const onClose = vi.fn()
  function Page() {
    const [help, setHelp] = useState(false)
    return (
      <HelpContext.Provider value={() => setHelp(true)}>
        <Modal title="Deck options" onClose={onClose} actions={<HelpLink to="studying#deck-options" />}>
          <input />
        </Modal>
        {help && <Help to="studying#deck-options" onOpen={vi.fn()} onClose={() => setHelp(false)} onIntroduction={vi.fn()} />}
      </HelpContext.Provider>
    )
  }
  act(() => root.render(<Page />))
  const link = button('?')
  act(() => link.focus())
  act(() => link.click())
  const dialogs = [...document.querySelectorAll('[role="dialog"]')]
  expect(dialogs).toHaveLength(2)
  expect(dialogs[0].classList.contains('modal')).toBe(true)
  expect(dialogs[1].contains(document.activeElement)).toBe(true)
  expect(dialogs[0].getAttribute('aria-hidden')).toBe('true')
  press('Escape')
  await act(() => new Promise((resolve) => setTimeout(resolve, 5)))
  expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1)
  expect(onClose).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(link)
  press('Escape')
  expect(onClose).toHaveBeenCalledTimes(1)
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
