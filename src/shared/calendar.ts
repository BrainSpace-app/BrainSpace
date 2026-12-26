import { isWithin, movedPath } from './notes'

// The calendar of the app: lectures, exams, deadlines, study blocks and other appointments, kept in the setting
// `calendar`. An event may belong to a space (by its folder path); the space's calendar module shows those.

/** A day in the user's own time zone, as 'YYYY-MM-DD'. */
export type LocalDate = string
/** A time of day, as 'HH:MM'. */
export type LocalTime = string

export const CALENDAR_SETTING = 'calendar'

/** Weekly until `until` (included); `skipped` are days taken out of the series. */
export interface Repeat {
  until: LocalDate
  skipped: LocalDate[]
}

interface Base {
  id: string
  title: string
  date: LocalDate
  space: string | null
}

export type CalendarEvent =
  | (Base & { kind: 'lecture'; time: LocalTime; minutes: number; room: string; repeat: Repeat | null })
  | (Base & { kind: 'exam'; time: LocalTime | null; room: string })
  | (Base & { kind: 'deadline'; time: LocalTime; done: boolean })
  | (Base & { kind: 'block'; time: LocalTime; minutes: number; done: boolean })
  | (Base & { kind: 'other'; time: LocalTime | null; minutes: number | null; room: string; repeat: Repeat | null })

export type EventKind = CalendarEvent['kind']
export type EventOf<K extends EventKind> = Extract<CalendarEvent, { kind: K }>

export const EVENT_KINDS: readonly EventKind[] = ['lecture', 'exam', 'deadline', 'block', 'other']

/** One day an event takes place on: its own day, or a week of its series. */
export interface Occurrence {
  event: CalendarEvent
  date: LocalDate
}

export const MIN_MINUTES = 5
export const MAX_MINUTES = 720
export const DEADLINE_TIME = '23:59'

const DAY_MS = 86_400_000
const pad = (n: number): string => String(n).padStart(2, '0')

export const isLocalDate = (value: unknown): value is LocalDate => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}

export const isLocalTime = (value: unknown): value is LocalTime => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)

export const isMinutes = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= MIN_MINUTES && value <= MAX_MINUTES

export const repeats = (event: CalendarEvent): event is EventOf<'lecture' | 'other'> & { repeat: Repeat } =>
  'repeat' in event && event.repeat !== null

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

function readRepeat(raw: unknown, date: LocalDate): Repeat | null | undefined {
  if (raw === null || raw === undefined) return null
  const r = raw as Record<string, unknown>
  if (!isLocalDate(r.until) || r.until < date) return undefined
  const skipped = Array.isArray(r.skipped) ? r.skipped.filter(isLocalDate) : []
  return { until: r.until, skipped }
}

function readEvent(raw: unknown): CalendarEvent | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.id !== 'string' || !r.id || !isLocalDate(r.date)) return null
  const base: Base = { id: r.id, title: text(r.title), date: r.date, space: typeof r.space === 'string' && r.space ? r.space : null }
  const optionalTime = r.time === null || r.time === undefined ? null : isLocalTime(r.time) ? r.time : undefined
  switch (r.kind) {
    case 'lecture': {
      const repeat = readRepeat(r.repeat, r.date)
      if (!isLocalTime(r.time) || !isMinutes(r.minutes) || repeat === undefined) return null
      return { ...base, kind: 'lecture', time: r.time, minutes: r.minutes, room: text(r.room), repeat }
    }
    case 'exam':
      return optionalTime === undefined ? null : { ...base, kind: 'exam', time: optionalTime, room: text(r.room) }
    case 'deadline':
      return { ...base, kind: 'deadline', time: isLocalTime(r.time) ? r.time : DEADLINE_TIME, done: r.done === true }
    case 'block':
      return isLocalTime(r.time) && isMinutes(r.minutes) ? { ...base, kind: 'block', time: r.time, minutes: r.minutes, done: r.done === true } : null
    case 'other': {
      const repeat = readRepeat(r.repeat, r.date)
      const minutes = r.minutes === null || r.minutes === undefined ? null : isMinutes(r.minutes) ? r.minutes : undefined
      if (optionalTime === undefined || minutes === undefined || repeat === undefined) return null
      return { ...base, kind: 'other', time: optionalTime, minutes: optionalTime ? minutes : null, room: text(r.room), repeat }
    }
    default:
      return null
  }
}

/** The events of the stored calendar; what cannot be read is left out, and so is an event whose id came before. */
export function readCalendarEvents(stored: unknown): CalendarEvent[] {
  if (!Array.isArray(stored)) return []
  const seen = new Set<string>()
  return stored.flatMap((raw) => {
    const event = readEvent(raw)
    if (!event || seen.has(event.id)) return []
    seen.add(event.id)
    return [event]
  })
}

export const toLocalDate = (date: Date): LocalDate => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

/** The start of a day in the user's own time zone. */
export const fromLocalDate = (date: LocalDate): Date => {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d)
}

const dayNumber = (date: LocalDate): number => {
  const [y, m, d] = date.split('-').map(Number)
  return Date.UTC(y, m - 1, d) / DAY_MS
}

const fromDayNumber = (n: number): LocalDate => {
  const date = new Date(n * DAY_MS)
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`
}

export const daysBetween = (from: LocalDate, to: LocalDate): number => dayNumber(to) - dayNumber(from)
export const addDays = (date: LocalDate, days: number): LocalDate => fromDayNumber(dayNumber(date) + days)

function daysOf(event: CalendarEvent, from: LocalDate, to: LocalDate): LocalDate[] {
  if (!repeats(event)) return event.date >= from && event.date <= to ? [event.date] : []
  const last = event.repeat.until < to ? event.repeat.until : to
  const weeksToFrom = Math.max(0, Math.ceil(daysBetween(event.date, from) / 7))
  const days: LocalDate[] = []
  for (let day = addDays(event.date, weeksToFrom * 7); day <= last; day = addDays(day, 7)) {
    if (!event.repeat.skipped.includes(day)) days.push(day)
  }
  return days
}

// at one time, an exam comes before the rest
const KIND_ORDER: Record<EventKind, number> = { exam: 0, deadline: 1, lecture: 2, block: 3, other: 4 }

const byWhen = (a: Occurrence, b: Occurrence): number =>
  a.date.localeCompare(b.date) ||
  (a.event.time ?? '').localeCompare(b.event.time ?? '') ||
  KIND_ORDER[a.event.kind] - KIND_ORDER[b.event.kind]

/** The days the events take place on from `from` to `to` (both included), weekly series expanded, in order. */
export const occurrences = (events: CalendarEvent[], from: LocalDate, to: LocalDate): Occurrence[] =>
  events.flatMap((event) => daysOf(event, from, to).map((date) => ({ event, date }))).sort(byWhen)

/** The plan of a day: events without a time first, then by time. */
export const agenda = (events: CalendarEvent[], date: LocalDate): Occurrence[] => occurrences(events, date, date)

export const inSpace = (events: CalendarEvent[], space: string): CalendarEvent[] => events.filter((e) => e.space === space)

/** The first exam from today on, and how many days are left until it. */
export function nextExam(events: CalendarEvent[], today: LocalDate): { event: EventOf<'exam'>; daysLeft: number } | null {
  const [first] = events
    .filter((e): e is EventOf<'exam'> => e.kind === 'exam' && e.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''))
  return first ? { event: first, daysLeft: daysBetween(today, first.date) } : null
}

/** The first deadline from today on that is not ticked off. */
export function nextDeadline(events: CalendarEvent[], today: LocalDate): { event: EventOf<'deadline'>; daysLeft: number } | null {
  const [first] = events
    .filter((e): e is EventOf<'deadline'> => e.kind === 'deadline' && !e.done && e.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time))
  return first ? { event: first, daysLeft: daysBetween(today, first.date) } : null
}

export const plannedMinutes = (events: CalendarEvent[], date: LocalDate): number =>
  events.reduce((sum, e) => (e.kind === 'block' && e.date === date ? sum + e.minutes : sum), 0)

/** When something that starts at `time` and lasts `minutes` ends, on the clock; past midnight on the next day's. */
export function endTime(time: LocalTime, minutes: number): LocalTime {
  const [h, m] = time.split(':').map(Number)
  const end = (h * 60 + m + minutes) % (24 * 60)
  return `${pad(Math.floor(end / 60))}:${pad(end % 60)}`
}

/** The event without the given day: a series skips it, a single event is gone. */
export const withoutDay = (event: CalendarEvent, date: LocalDate): CalendarEvent | null =>
  repeats(event) ? { ...event, repeat: { ...event.repeat, skipped: [...event.repeat.skipped, date] } } : null

/** The events after a folder moved (`to`) or went away (null): those of a space in it move along or belong to none. */
export const relocateCalendar = (events: CalendarEvent[], from: string, to: string | null): CalendarEvent[] =>
  events.some((e) => e.space !== null && isWithin(e.space, from))
    ? events.map((e) => (e.space !== null && isWithin(e.space, from) ? { ...e, space: to === null ? null : movedPath(e.space, from, to) } : e))
    : events

/** The events after a space became a plain folder again: those of that space belong to none. */
export const leaveSpace = (events: CalendarEvent[], space: string): CalendarEvent[] =>
  events.some((e) => e.space === space) ? events.map((e) => (e.space === space ? { ...e, space: null } : e)) : events

export interface CalendarChange {
  upsert: CalendarEvent[]
  remove: string[]
}

export function readCalendarChange(value: unknown): CalendarChange {
  const change = value as { upsert?: unknown; remove?: unknown } | null
  if (!change || typeof change !== 'object' || !Array.isArray(change.upsert)) throw new Error('A calendar change needs a list of events in upsert')
  if (!Array.isArray(change.remove) || !change.remove.every((id) => typeof id === 'string')) throw new Error('A calendar change needs a list of ids in remove')
  const upsert = readCalendarEvents(change.upsert)
  if (upsert.length !== change.upsert.length) throw new Error('A calendar change has an event that is not valid, or an id twice')
  return { upsert, remove: change.remove }
}

const idOf = (raw: unknown): string | undefined => {
  const id = (raw as { id?: unknown } | null)?.id
  return typeof id === 'string' ? id : undefined
}

export function applyCalendarChange(stored: unknown, { upsert, remove }: CalendarChange): unknown[] {
  const current = Array.isArray(stored) ? (stored as unknown[]) : []
  const removed = new Set(remove)
  const replaced = new Map(upsert.map((event) => [event.id, event]))
  const kept = current.flatMap((raw) => {
    const id = idOf(raw)
    if (id !== undefined && removed.has(id)) return []
    const next = id === undefined ? undefined : replaced.get(id)
    return [next ?? raw]
  })
  const present = new Set(kept.map(idOf))
  return [...kept, ...upsert.filter((event) => !present.has(event.id))]
}
