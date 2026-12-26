import { Mic } from 'lucide-react'
import { setMediaBase } from '../../../src/shared/api'
import type { DeckInfo } from '../../../src/shared/api'
import type { PluginUiApi } from '../../../src/shared/pluginUi'
import { DialogPage } from './DialogPage'
import { DialogSettings } from './DialogSettings'

// The dialog mode's window module (see src/shared/pluginUi.ts): a study page, a "Talk" button and menu item for decks, and
// a settings section. Speech recognition is macOS's, so Talk is offered on a Mac only.

const isMac = navigator.userAgent.includes('Mac')
const due = (deck: DeckInfo): number => deck.counts.new + deck.counts.learning + deck.counts.review

export function activate(api: PluginUiApi): void {
  // the app's media address, for the card images this module shows (its own copy of shared/api.ts)
  void api.calls.mediaBase().then(setMediaBase)

  api.register.page({
    id: 'dialog',
    title: 'Dialog mode',
    icon: <Mic />,
    render: (props) => <DialogPage api={api} {...props} />
  })
  api.register.deckAction({
    id: 'talk',
    label: 'Talk',
    icon: <Mic />,
    title: 'Study by voice: the app asks, you answer out loud',
    visible: (deck) => isMac && deck !== null,
    disabled: (deck) => !deck || due(deck) === 0,
    onClick: (deck, host) => deck && host.openPage('dialog', { deckId: deck.id })
  })
  api.register.deckMenu({
    id: 'talk',
    label: 'Talk',
    visible: (deck) => isMac && due(deck) > 0,
    onClick: (deck, host) => host.openPage('dialog', { deckId: deck.id })
  })
  api.register.settings({
    id: 'dialog',
    title: 'Dialog mode',
    render: ({ host }) => <DialogSettings api={api} notify={host.notify} />
  })
}
