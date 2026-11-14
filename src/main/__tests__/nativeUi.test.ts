import { expect, test, vi } from 'vitest'
import { nativeUi } from '../../shared/windowChrome'
import { contextMenuPick, nativeUiHandlers } from '../nativeUi'

const fakeUi = (response = 0) => ({
  showContextMenu: vi.fn(),
  showMessageBox: vi.fn((_options: { buttons: string[] }) => Promise.resolve({ response }))
})

const question = { message: 'Delete “Math”?', detail: 'This also deletes 3 cards.', confirmLabel: 'Delete' }

test('macOS and Windows get the system’s menus and alerts, Linux the window’s own', () => {
  expect(nativeUi('darwin')).toBe(true)
  expect(nativeUi('win32')).toBe(true)
  expect(nativeUi('linux')).toBe(false)
  expect(nativeUiHandlers(fakeUi(), 'darwin')['ui:native']()).toBe(true)
  expect(nativeUiHandlers(fakeUi(), 'linux')['ui:native']()).toBe(false)
})

test('a menu’s items carry the menu’s number and their index, which a click gives back', () => {
  const ui = fakeUi()
  const show = nativeUiHandlers(ui, 'darwin')['ui:contextMenu'] as (menu: number, labels: string[]) => void
  show(7, ['Open', 'Delete…'])
  const items = ui.showContextMenu.mock.calls[0][0] as { label: string; action: string }[]
  expect(items.map((i) => i.label)).toEqual(['Open', 'Delete…'])
  expect(items.map((i) => contextMenuPick(i.action))).toEqual([
    { menu: 7, item: 0 },
    { menu: 7, item: 1 }
  ])
})

test('clicks on other menus are not picks', () => {
  expect(contextMenuPick('settings')).toBeNull()
  expect(contextMenuPick('row-menu:1')).toBeNull()
  expect(contextMenuPick(undefined)).toBeNull()
})

test('Linux shows no system menu', () => {
  const ui = fakeUi()
  const show = nativeUiHandlers(ui, 'linux')['ui:contextMenu'] as (menu: number, labels: string[]) => void
  show(1, ['Open'])
  expect(ui.showContextMenu).not.toHaveBeenCalled()
})

test('a confirmation is an alert with the confirming button first and Cancel for Escape', async () => {
  const ui = fakeUi(0)
  const confirm = nativeUiHandlers(ui, 'darwin')['ui:confirm'] as (q: typeof question) => Promise<boolean>
  expect(await confirm(question)).toBe(true)
  expect(ui.showMessageBox).toHaveBeenCalledWith({
    type: 'warning',
    // the bold line and the text under it: macOS does not show `detail`
    title: question.message,
    message: question.detail,
    detail: '',
    buttons: ['Delete', 'Cancel'],
    defaultId: 0,
    cancelId: 1
  })
})

test('Cancel, Escape and closing the alert do not confirm', async () => {
  for (const response of [1, -1]) {
    const confirm = nativeUiHandlers(fakeUi(response), 'win32')['ui:confirm'] as (q: typeof question) => Promise<boolean>
    expect(await confirm(question)).toBe(false)
  }
})

test('a comma in a button’s label does not split it in two', async () => {
  const ui = fakeUi()
  const confirm = nativeUiHandlers(ui, 'darwin')['ui:confirm'] as (q: typeof question) => Promise<boolean>
  await confirm({ ...question, confirmLabel: 'Forget, then relearn' })
  expect(ui.showMessageBox.mock.calls[0][0].buttons).toEqual(['Forget then relearn', 'Cancel'])
})
