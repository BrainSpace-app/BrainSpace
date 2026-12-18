import type { CardRecord } from '../../shared/api'
import type { DeckOpenedEvent, FolderOpenedEvent, StudyEndedEvent } from '../../shared/plugins'

/** Shows a toast. With `undo`, the toast has an Undo button that runs it. */
export type Notify = (message: string, kind?: 'ok' | 'error', undo?: () => Promise<void>) => void

/** "1 card", "3 cards". */
export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

/** The message of an error, e.g. one the main process sent back (see bridge.ts). */
export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** Tells the plug-ins what happened in the window (`app:event`); an error never reaches the user. */
export function tellPlugins(name: 'deck.opened' | 'folder.opened' | 'study.ended', payload: DeckOpenedEvent | FolderOpenedEvent | StudyEndedEvent): void {
  window.api.appEvent(name, payload).catch(() => {})
}

/** A field's HTML as one line of text for lists; images show as a marker. */
export function previewText(html: string): string {
  if (!/[<&]/.test(html)) return html
  // DOMParser documents are inert: no scripts run and no images load
  const doc = new DOMParser().parseFromString(html, 'text/html')
  doc.querySelectorAll('img').forEach((img) => img.replaceWith(' [image] '))
  doc.querySelectorAll('br, p, div, li').forEach((el) => el.append(' '))
  return (doc.body.textContent ?? '').replace(/\s+/g, ' ').trim()
}

export function formatIn(ms: number): string {
  const mins = Math.max(Math.ceil(ms / 60_000), 1)
  if (mins < 60) return `${mins} min`
  const hours = Math.round(mins / 60)
  return hours < 24 ? `${hours} h` : `${Math.round(hours / 24)} d`
}

// built once: a formatter per call is slow in WebKit, and a card list formats a date per row
const dueDate = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

export function formatDue(card: CardRecord, now: number): string {
  if (card.kind === 'new') return 'New'
  if (card.due <= now) return 'due now'
  const days = Math.round((card.due - now) / 86_400_000)
  if (days < 1) return `in ${formatIn(card.due - now)}`
  return dueDate.format(card.due)
}

export const KIND_LABEL = {
  new: 'New',
  learning: 'Learning',
  relearning: 'Relearning',
  review: 'Review'
} as const
