/** A day in the user's own time zone, as 'YYYY-MM-DD'. */
export type LocalDate = string
/** A time of day, as 'HH:MM'. */
export type LocalTime = string

export type CalendarEvent =
  | { id: string; kind: 'exam'; title: string; date: LocalDate; time: LocalTime | null }
  | { id: string; kind: 'block'; title: string; date: LocalDate; time: LocalTime; minutes: number; done: boolean }

export type CalendarBlock = Extract<CalendarEvent, { kind: 'block' }>

export const MIN_BLOCK_MINUTES = 5
export const MAX_BLOCK_MINUTES = 720

const DAY_MS = 86_400_000
const pad = (n: number): string => String(n).padStart(2, '0')

export const isLocalDate = (value: unknown): value is LocalDate => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}

export const isLocalTime = (value: unknown): value is LocalTime => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)

const isBlockMinutes = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= MIN_BLOCK_MINUTES && value <= MAX_BLOCK_MINUTES

function readEvent(raw: unknown): CalendarEvent | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.id !== 'string' || !isLocalDate(r.date)) return null
  const title = typeof r.title === 'string' ? r.title : ''
  if (r.kind === 'exam') {
    if (r.time !== null && r.time !== undefined && !isLocalTime(r.time)) return null
    return { id: r.id, kind: 'exam', title, date: r.date, time: r.time ?? null }
  }
  if (r.kind === 'block' && isLocalTime(r.time) && isBlockMinutes(r.minutes)) {
    return { id: r.id, kind: 'block', title, date: r.date, time: r.time, minutes: r.minutes, done: r.done === true }
  }
  return null
}

/** The events of a stored calendar; what cannot be read is left out. */
export const readCalendarEvents = (stored: unknown): CalendarEvent[] =>
  Array.isArray(stored) ? stored.map(readEvent).filter((e): e is CalendarEvent => e !== null) : []

export const toLocalDate = (date: Date): LocalDate => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

const dayNumber = (date: LocalDate): number => {
  const [y, m, d] = date.split('-').map(Number)
  return Date.UTC(y, m - 1, d) / DAY_MS
}

const fromDayNumber = (n: number): LocalDate => {
  const date = new Date(n * DAY_MS)
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`
}

export const daysBetween = (from: LocalDate, to: LocalDate): number => dayNumber(to) - dayNumber(from)

/**
 * The weeks that show a month, `month` counted from 0 as in `Date`. Each week has seven days and starts on
 * `weekStart` (0 Sunday, 1 Monday); the first and last week fill up with days of the months around it.
 */
export function monthGrid(year: number, month: number, weekStart: number): LocalDate[][] {
  const first = Date.UTC(year, month, 1) / DAY_MS
  const last = Date.UTC(year, month + 1, 0) / DAY_MS
  const weekday = (n: number): number => new Date(n * DAY_MS).getUTCDay()
  const start = first - ((weekday(first) - weekStart + 7) % 7)
  const weeks: LocalDate[][] = []
  for (let day = start; day <= last; day += 7) weeks.push(Array.from({ length: 7 }, (_, i) => fromDayNumber(day + i)))
  return weeks
}

export function eventsByDay(events: CalendarEvent[]): Map<LocalDate, CalendarEvent[]> {
  const out = new Map<LocalDate, CalendarEvent[]>()
  for (const event of events) out.set(event.date, [...(out.get(event.date) ?? []), event])
  return out
}

const KIND_ORDER = { exam: 0, block: 1 }

/** The events of a day: its exams first, then by time; an exam without a time leads. */
export const agenda = (events: CalendarEvent[], date: LocalDate): CalendarEvent[] =>
  events
    .filter((e) => e.date === date)
    .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || (a.time ?? '').localeCompare(b.time ?? ''))

/** The first exam from today on, and how many days are left until it. */
export function nextExam(events: CalendarEvent[], today: LocalDate): { event: Extract<CalendarEvent, { kind: 'exam' }>; daysLeft: number } | null {
  const [first] = events
    .filter((e): e is Extract<CalendarEvent, { kind: 'exam' }> => e.kind === 'exam' && e.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''))
  return first ? { event: first, daysLeft: daysBetween(today, first.date) } : null
}

export const plannedMinutes = (events: CalendarEvent[], date: LocalDate): number =>
  events.reduce((sum, e) => (e.kind === 'block' && e.date === date ? sum + e.minutes : sum), 0)

/** When a block ends, on the clock; a block past midnight ends on the next day's clock. */
export function blockEnd(block: Pick<CalendarBlock, 'time' | 'minutes'>): LocalTime {
  const [h, m] = block.time.split(':').map(Number)
  const end = (h * 60 + m + block.minutes) % (24 * 60)
  return `${pad(Math.floor(end / 60))}:${pad(end % 60)}`
}
