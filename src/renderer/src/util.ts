import type { CardRecord } from '../../shared/api'

export type Notify = (message: string, kind?: 'ok' | 'error') => void

/** Electron wraps main-process errors; show only the original message. */
export function errorMessage(e: unknown): string {
  const message = e instanceof Error ? e.message : String(e)
  return message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

export function formatIn(ms: number): string {
  const mins = Math.max(Math.ceil(ms / 60_000), 1)
  if (mins < 60) return `${mins} min`
  const hours = Math.round(mins / 60)
  return hours < 24 ? `${hours} h` : `${Math.round(hours / 24)} d`
}

export function formatDue(card: CardRecord, now: number): string {
  if (card.kind === 'new') return 'New'
  if (card.due <= now) return 'Due'
  const days = Math.round((card.due - now) / 86_400_000)
  if (days < 1) return `in ${formatIn(card.due - now)}`
  return new Date(card.due).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

export const KIND_LABEL = {
  new: 'New',
  learning: 'Learning',
  relearning: 'Relearning',
  review: 'Review'
} as const
