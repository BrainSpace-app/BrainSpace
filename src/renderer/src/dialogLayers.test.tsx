// @vitest-environment happy-dom
import { act, useState, type ReactNode } from 'react'
import { AlertDialog } from 'radix-ui'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Modal } from './components/Modal'
import { Dialog, DialogContent, DialogTitle } from './components/shadcn/dialog'
import { Popover, PopoverContent, PopoverTrigger } from './components/shadcn/popover'
import { dialogOpen, topDialog, useKeysOutsideDialogs } from './dialogLayers'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLElement
let root: Root

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const render = (node: ReactNode): Promise<void> => act(() => Promise.resolve(root.render(node)))
const press = (target: EventTarget, key: string): Promise<void> =>
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    return Promise.resolve()
  })

const picture = (
  <Dialog open>
    <DialogContent aria-describedby={undefined}>
      <DialogTitle>Picture</DialogTitle>
    </DialogContent>
  </Dialog>
)

it('finds an open shadcn dialog, an alert dialog and the modal', async () => {
  expect(dialogOpen()).toBe(false)
  await render(picture)
  expect(dialogOpen()).toBe(true)
  await render(
    <AlertDialog.Root open>
      <AlertDialog.Portal>
        <AlertDialog.Content aria-describedby={undefined}>
          <AlertDialog.Title>Sure?</AlertDialog.Title>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
  expect(dialogOpen()).toBe(true)
  await render(<Modal title="Edit card" onClose={vi.fn()}>Fields</Modal>)
  expect(dialogOpen()).toBe(true)
  await render(null)
  expect(dialogOpen()).toBe(false)
})

it('does not count a popover, on the page or in a dialog', async () => {
  const popover = (
    <Popover open>
      <PopoverTrigger>Open</PopoverTrigger>
      <PopoverContent>Tour step</PopoverContent>
    </Popover>
  )
  await render(popover)
  expect(document.querySelector('[role="dialog"]')?.textContent).toBe('Tour step')
  expect(dialogOpen()).toBe(false)
  await render(<Modal title="Edit card" onClose={vi.fn()}>{popover}</Modal>)
  expect(topDialog()?.textContent).toContain('Edit card')
})

it('names the dialog opened last as the top one', async () => {
  await render(<Modal title="Card" onClose={vi.fn()}>Question</Modal>)
  expect(topDialog()?.textContent).toContain('Question')
  await render(
    <>
      <Modal title="Card" onClose={vi.fn()}>Question</Modal>
      {picture}
    </>
  )
  expect(topDialog()?.textContent).toContain('Picture')
})

it('keeps the key that closes a dialog from the page behind it, and passes the next one on', async () => {
  const onKey = vi.fn<(key: string) => void>()
  function Page() {
    const [open, setOpen] = useState(true)
    useKeysOutsideDialogs((e) => onKey(e.key))
    return (
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Settings</DialogTitle>
        </DialogContent>
      </Dialog>
    )
  }
  await render(<Page />)
  const closeBeforeWindow = (): void => document.querySelector('[role="dialog"]')?.setAttribute('data-state', 'closed')
  document.addEventListener('keydown', closeBeforeWindow)
  await press(document.querySelector('[role="dialog"]')!, 'Escape')
  document.removeEventListener('keydown', closeBeforeWindow)
  expect(dialogOpen()).toBe(false)
  expect(onKey).not.toHaveBeenCalled()
  await press(document.body, 'Escape')
  expect(onKey).toHaveBeenCalledExactlyOnceWith('Escape')
})
