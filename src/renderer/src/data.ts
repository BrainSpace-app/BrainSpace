import type { ImportResult } from '../../shared/api'
import type { Variant, VariantType } from '../../shared/cardTypes'
import type { ExportFormat, ImportFormat } from '../../shared/plugins'
import { plural, type Notify } from './util'

// Card and data actions shared by several pages. Import, export and backup open a native
// file dialog and do nothing when it is cancelled.

export function importSummary(r: ImportResult): string {
  const parts = [`${plural(r.added, 'card')} added`]
  if (r.updated) parts.push(`${plural(r.updated, 'card')} updated with their Anki progress`)
  if (r.duplicates) parts.push(`${plural(r.duplicates, 'duplicate')} skipped`)
  if (r.skipped) parts.push(`${plural(r.skipped, 'invalid row')} skipped`)
  if (r.decksCreated) parts.push(`${plural(r.decksCreated, 'deck')} created`)
  return parts.join(', ')
}

export async function importApkg(notify: Notify, reload: () => Promise<void>): Promise<void> {
  const r = await window.api.importApkg()
  if (!r) return
  notify(importSummary(r))
  await reload()
}

export async function importCsv(deckId: number, notify: Notify, reload: () => Promise<void>): Promise<void> {
  const r = await window.api.importCsv(deckId)
  if (!r) return
  notify(importSummary(r))
  await reload()
}

/** Exports one deck with its subdecks, or all cards when `deckId` is null. */
export async function exportCsv(deckId: number | null, notify: Notify): Promise<void> {
  const r = await window.api.exportCsv(deckId)
  if (r) notify(`Exported ${plural(r.count, 'card')}`)
}

/** Imports a file in a plug-in's format into a deck. */
export async function importPluginFormat(pluginId: string, format: ImportFormat, deckId: number, notify: Notify, reload: () => Promise<void>): Promise<void> {
  const r = await window.api.importPlugin(pluginId, format.id, deckId)
  if (!r) return
  notify(importSummary(r))
  await reload()
}

/** Exports one deck with its subdecks, or all cards when `deckId` is null, in a plug-in's format. */
export async function exportPluginFormat(pluginId: string, format: ExportFormat, deckId: number | null, notify: Notify): Promise<void> {
  const r = await window.api.exportPlugin(pluginId, format.id, deckId)
  if (r) notify(`Exported ${plural(r.count, 'card')}`)
}

export async function backup(notify: Notify): Promise<void> {
  if (await window.api.backup()) notify('Backup saved')
}

/**
 * Deletes, suspends or resets cards, then offers to undo it from the toast.
 * `change` returns the undo token from the API; `refresh` reloads what shows the cards.
 */
export async function changeCards(
  change: () => Promise<number>,
  message: string,
  notify: Notify,
  refresh: () => void | Promise<void>
): Promise<void> {
  const token = await change()
  await refresh()
  notify(message, 'ok', async () => {
    const { relocated } = await window.api.undoChange(token)
    await refresh()
    if (relocated) notify(`${plural(relocated, 'card')} could not go back to a deck that was deleted, and stay in another one`, 'error')
  })
}

export async function addAiTypes(card: { id: number; front: string; back: string }, types: VariantType[]): Promise<{ made: Variant[]; all: Variant[] | null }> {
  const made = await window.api.suggestVariants(card.front, card.back, types)
  return { made, all: await window.api.addCardVariants(card.id, made) }
}
