import { createContext, useContext, useMemo, type ReactNode } from 'react'
import type { DeckInfo } from '../../../shared/api'
import type { PluginHost, PluginHostView } from '../../../shared/pluginUi'
import type { Notify } from '../util'

/** What the app offers every plug-in part; `hostFor` binds the parts' own plug-in (its pages and panels). */
export interface HostBase {
  decks: DeckInfo[]
  deck: DeckInfo | null
  view: PluginHostView
  notify: Notify
  reload: () => Promise<void>
  openDeck: (id: number | null) => void
  study: (id: number) => void
  openNote: PluginHost['openNote']
  openPdf: PluginHost['openPdf']
  openFolder: PluginHost['openFolder']
  openPage: (pluginId: string, pageId: string, params?: Record<string, unknown>) => void
  closePage: () => void
  openPanel: (pluginId: string, panelId: string, request?: unknown) => void
  closePanel: () => void
  openSettings: () => void
  windowControls: PluginHost['windowControls']
}

const none = (): void => {}

const STANDALONE: HostBase = {
  decks: [],
  deck: null,
  view: { kind: 'other', deckId: null, path: null, space: null, card: null },
  notify: (message) => console.info(message),
  reload: () => Promise.resolve(),
  openDeck: none,
  study: none,
  openNote: none,
  openPdf: none,
  openFolder: none,
  openPage: none,
  closePage: none,
  openPanel: none,
  closePanel: none,
  openSettings: none,
  windowControls: undefined
}

const HostContext = createContext<HostBase>(STANDALONE)

export function PluginHostProvider({ base, children }: { base: HostBase; children: ReactNode }) {
  return <HostContext.Provider value={base}>{children}</HostContext.Provider>
}

export const toPluginHost = (base: HostBase, pluginId: string): PluginHost => ({
  decks: base.decks,
  deck: base.deck,
  view: base.view,
  notify: base.notify,
  reload: base.reload,
  openDeck: base.openDeck,
  study: base.study,
  openNote: base.openNote,
  openPdf: base.openPdf,
  openFolder: base.openFolder,
  openPage: (pageId, params) => base.openPage(pluginId, pageId, params),
  closePage: base.closePage,
  openPanel: (panelId, request) => base.openPanel(pluginId, panelId, request),
  closePanel: base.closePanel,
  openSettings: base.openSettings,
  windowControls: base.windowControls
})

/** The host of a plug-in's parts, one object per plug-in for as long as the app's state is the same. */
export function useHostFor(): (pluginId: string) => PluginHost {
  const base = useContext(HostContext)
  return useMemo(() => {
    const hosts = new Map<string, PluginHost>()
    return (pluginId) => {
      let host = hosts.get(pluginId)
      if (!host) hosts.set(pluginId, (host = toPluginHost(base, pluginId)))
      return host
    }
  }, [base])
}

export const useHostNotify = (): Notify => useContext(HostContext).notify
