import type { ConfirmQuestion, ContextMenuPick } from '../shared/api'
import { nativeUi } from '../shared/windowChrome'
import type { Handlers } from './handlers'

// The system's own menus and alerts for the window (macOS and Windows, see shared/windowChrome.ts). No Electrobun
// import here, so the tests can use it with fakes.

/** The part of Electrobun these handlers use: ContextMenu.showContextMenu and Utils.showMessageBox. */
export interface SystemUi {
  showContextMenu(items: { label: string; action: string }[]): void
  showMessageBox(options: {
    type: 'warning'
    title: string
    message: string
    detail: string
    buttons: string[]
    defaultId: number
    cancelId: number
  }): Promise<{ response: number }>
}

const ACTION = 'row-menu'

/** The item a click on a context menu chose, from the action Electrobun reports; null for other menus. */
export function contextMenuPick(action: unknown): ContextMenuPick | null {
  const match = typeof action === 'string' ? new RegExp(`^${ACTION}:(\\d+):(\\d+)$`).exec(action) : null
  return match ? { menu: Number(match[1]), item: Number(match[2]) } : null
}

/** Electrobun passes the buttons to the system as one comma-separated text. */
const buttonLabel = (label: string): string => label.replaceAll(',', '')

/** `ui:*` handlers on the system `platform`. */
export function nativeUiHandlers(ui: SystemUi, platform: string): Handlers {
  return {
    /** Whether menus and confirmations are the system's; otherwise the window draws them itself. */
    'ui:native': (): boolean => nativeUi(platform),
    /**
     * Opens a menu with these items at the pointer. `menu` is the window's number for it: a click comes back as
     * the event `contextMenu:picked` with that number and the item's index. Closing the menu reports nothing.
     */
    'ui:contextMenu': (menu: number, labels: string[]): void => {
      if (!nativeUi(platform)) return
      ui.showContextMenu(labels.map((label, item) => ({ label, action: `${ACTION}:${menu}:${item}` })))
    },
    /** Asks in an alert of the system; resolves to whether the user confirmed. */
    'ui:confirm': async (question: ConfirmQuestion): Promise<boolean> => {
      // Electrobun's alert has a bold line (`title`) and the text under it (`message`); macOS does not show `detail`
      const { response } = await ui.showMessageBox({
        type: 'warning',
        title: question.message,
        message: question.detail,
        detail: '',
        buttons: [buttonLabel(question.confirmLabel), 'Cancel'],
        defaultId: 0,
        cancelId: 1
      })
      return response === 0
    }
  }
}
