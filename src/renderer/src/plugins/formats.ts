import type { MenuItem } from '../components/RowMenu'
import { exportPluginFormat, importPluginFormat } from '../data'
import { errorMessage, type Notify } from '../util'
import { usePluginFormats } from './info'

/**
 * "Import <format>…" and "Export as <format>…" entries for the formats of the plug-ins that are on, for a deck's menu
 * (`deckId`) or, with null, for all cards (exports only: an import needs a deck).
 */
export function usePluginFormatItems(deckId: number | null, notify: Notify, reload: () => Promise<void>): { imports: MenuItem[]; exports: MenuItem[] } {
  const { imports, exports } = usePluginFormats()
  const fail = (e: unknown): void => notify(errorMessage(e), 'error')
  return {
    imports:
      deckId === null
        ? []
        : imports.map(({ pluginId, format }): MenuItem => [
            `Import ${format.label}…`,
            () => void importPluginFormat(pluginId, format, deckId, notify, reload).catch(fail)
          ]),
    exports: exports.map(({ pluginId, format }): MenuItem => [
      `Export as ${format.label}…`,
      () => void exportPluginFormat(pluginId, format, deckId, notify).catch(fail)
    ])
  }
}
