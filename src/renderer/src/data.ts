import type { ImportResult } from '../../shared/api'
import type { Notify } from './util'

// Import, export and backup, shared by the Decks page and the application menu.
// Each opens a native file dialog and does nothing when it is cancelled.

function importSummary(r: ImportResult): string {
  const parts = [`${r.added} cards added`]
  if (r.duplicates) parts.push(`${r.duplicates} duplicates skipped`)
  if (r.skipped) parts.push(`${r.skipped} invalid rows skipped`)
  if (r.decksCreated) parts.push(`${r.decksCreated} decks created`)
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

/** Exports one deck, or all cards when `deckId` is null. */
export async function exportCsv(deckId: number | null, notify: Notify): Promise<void> {
  const r = await window.api.exportCsv(deckId)
  if (r) notify(`Exported ${r.count} cards`)
}

export async function backup(notify: Notify): Promise<void> {
  if (await window.api.backup()) notify('Backup saved')
}
