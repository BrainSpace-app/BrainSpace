import type { ActivityAction, ActivityEntry, ActivityKind, WorkingOn } from '../../shared/spaceActivity'
import { noteDate, noteName } from '../../shared/notes'
import { isPdfPath, pdfName } from '../../shared/pdfs'
import { formatIn } from './util'

const VERBS: Record<Exclude<ActivityAction, 'joined' | 'left'>, string> = {
  added: 'added',
  edited: 'edited',
  renamed: 'renamed',
  moved: 'moved',
  deleted: 'deleted'
}

const NOUNS: Partial<Record<ActivityKind, string>> = { folder: 'the folder', deck: 'the deck' }

const CARD_PLACES: Partial<Record<ActivityAction, string>> = { added: 'to', moved: 'to', deleted: 'from' }

export interface Sentence {
  who: string
  what: string
  name: string | null
  was: string | null
}

export const itemName = (name: string): string => (isPdfPath(name) ? pdfName(name) : noteName(name))

export function sentence(entry: ActivityEntry): Sentence {
  const who = entry.me ? 'You' : entry.by
  const { action, kind, count } = entry
  const name = itemName(entry.name)
  if (action === 'joined' || action === 'left') return { who, what: action, name: null, was: null }
  const verb = VERBS[action]
  if (kind === 'card') {
    const cards = count > 1 ? `${count.toLocaleString()} cards` : 'a card'
    return { who, what: `${verb} ${cards} ${CARD_PLACES[action] ?? 'in'}`, name, was: null }
  }
  if (kind === 'page') return { who, what: `${verb} the page of`, name, was: null }
  const noun = action === 'edited' ? undefined : NOUNS[kind]
  const was = action === 'renamed' && entry.from ? itemName(entry.from) : null
  return { who, what: noun ? `${verb} ${noun}` : verb, name, was }
}

export const plainSentence = ({ who, what, name, was }: Sentence): string =>
  [who, what, ...(was ? [was, 'to'] : []), name].filter(Boolean).join(' ')

export const timeOfDay = (at: number, locale?: string): string =>
  new Date(at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })

export function dayName(at: number, now: number, locale?: string): string {
  const label = noteDate(at, now, locale)
  if (label.startsWith('today')) return 'Today'
  if (label.startsWith('yesterday')) return 'Yesterday'
  return label
}

export interface Day {
  key: string
  name: string
  entries: ActivityEntry[]
}

export function byDay(entries: readonly ActivityEntry[], now: number): Day[] {
  const days: Day[] = []
  for (const entry of entries) {
    const key = new Date(entry.at).toDateString()
    const last = days.at(-1)
    if (last?.key === key) last.entries.push(entry)
    else days.push({ key, name: dayName(entry.at, now), entries: [entry] })
  }
  return days
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE

export function agoLabel(at: number, now: number): string {
  const passed = now - at
  if (passed < MINUTE) return 'just now'
  if (passed < 12 * HOUR) return `${formatIn(passed)} ago`
  return noteDate(at, now)
}

const LAST: Partial<Record<ActivityAction, string>> = { added: 'Added', renamed: 'Renamed', moved: 'Moved' }

export function lastEditParts(entry: ActivityEntry, now: number): [what: string, who: string, when: string] {
  const what = (entry.kind !== 'card' && LAST[entry.action]) || 'Last edited'
  return [`${what} by `, entry.me ? 'you' : entry.by, `, ${agoLabel(entry.at, now)}`]
}

export const lastEditLabel = (entry: ActivityEntry, now: number): string => lastEditParts(entry, now).join('')

export function workingLabel(on: WorkingOn, deckName: (id: number) => string | undefined): string | null {
  const name = on.deckId !== null ? deckName(on.deckId) : on.path !== null ? itemName(on.path.split('/').at(-1)!) : undefined
  return name ?? null
}
