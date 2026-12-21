import {
  addDays,
  daysBetween,
  fromLocalDate,
  MAX_MINUTES,
  MIN_MINUTES,
  repeats,
  type CalendarEvent,
  type LocalDate,
  type LocalTime,
  type Occurrence
} from '../../shared/calendar'

export type CalendarView = 'month' | 'week' | 'day' | 'agenda'

export interface PlacedEvent {
  occurrence: Occurrence
  startMin: number
  endMin: number
  visualEndMin: number
  column: number
  columns: number
}

const DAY_MINUTES = 24 * 60
const MIN_VISUAL_MINUTES = 25
const DEFAULT_TIMED_MINUTES = 60
const pad = (n: number): string => String(n).padStart(2, '0')

const weekdayIndex = (date: LocalDate): number => (fromLocalDate(date).getDay() + 6) % 7

export const startOfWeek = (date: LocalDate): LocalDate => addDays(date, -weekdayIndex(date))

export const weekDays = (date: LocalDate): LocalDate[] => {
  const monday = startOfWeek(date)
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i))
}

export function monthGridDays(date: LocalDate): LocalDate[] {
  const [y, m] = date.split('-').map(Number)
  const first: LocalDate = `${y}-${pad(m)}-01`
  const lastDay = new Date(y, m, 0).getDate()
  const last: LocalDate = `${y}-${pad(m)}-${pad(lastDay)}`
  const start = startOfWeek(first)
  const end = addDays(startOfWeek(last), 6)
  const total = daysBetween(start, end) + 1
  return Array.from({ length: total }, (_, i) => addDays(start, i))
}

export function addMonths(date: LocalDate, delta: number): LocalDate {
  const [y, m, d] = date.split('-').map(Number)
  const total = y * 12 + (m - 1) + delta
  const nextY = Math.floor(total / 12)
  const nextM = ((total % 12) + 12) % 12
  const maxDay = new Date(nextY, nextM + 1, 0).getDate()
  return `${nextY}-${pad(nextM + 1)}-${pad(Math.min(d, maxDay))}`
}

export function shiftPeriod(date: LocalDate, view: CalendarView, delta: number): LocalDate {
  if (view === 'month' || view === 'agenda') return addMonths(date, delta)
  if (view === 'week') return addDays(date, delta * 7)
  return addDays(date, delta)
}

export function periodLabel(date: LocalDate, view: CalendarView): string {
  const d = fromLocalDate(date)
  if (view === 'month' || view === 'agenda') return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  if (view === 'day') return d.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })
  const days = weekDays(date)
  const first = fromLocalDate(days[0])
  const last = fromLocalDate(days[6])
  if (first.getFullYear() !== last.getFullYear()) {
    return `${first.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })} – ${last.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`
  }
  if (first.getMonth() !== last.getMonth()) {
    return `${first.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${last.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`
  }
  return `${first.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })} – ${last.getDate()}, ${last.getFullYear()}`
}

export function timeToMinutes(time: LocalTime): number {
  const [h, m] = time.split(':').map(Number)
  return h * 60 + m
}

export function minutesToTime(minutes: number): LocalTime {
  const clamped = Math.max(0, Math.min(DAY_MINUTES - 1, Math.round(minutes)))
  return `${pad(Math.floor(clamped / 60))}:${pad(clamped % 60)}`
}

export const snapMinutes = (minutes: number, step = 15): number =>
  Math.max(0, Math.min(DAY_MINUTES, Math.round(minutes / step) * step))

export const isAllDayOccurrence = (event: CalendarEvent): boolean => event.kind === 'deadline' || event.time === null

export function eventDurationMinutes(event: CalendarEvent): number {
  if (event.kind === 'lecture' || event.kind === 'block') return event.minutes
  if (event.kind === 'other') return event.minutes ?? DEFAULT_TIMED_MINUTES
  return DEFAULT_TIMED_MINUTES
}

export function layoutTimedEvents(dayOccurrences: Occurrence[]): PlacedEvent[] {
  const items = dayOccurrences
    .filter((o) => !isAllDayOccurrence(o.event) && o.event.time !== null)
    .map((occurrence) => {
      const startMin = timeToMinutes(occurrence.event.time!)
      const endMin = Math.min(DAY_MINUTES, startMin + eventDurationMinutes(occurrence.event))
      const visualEndMin = Math.min(DAY_MINUTES, Math.max(startMin + MIN_VISUAL_MINUTES, endMin))
      return { occurrence, startMin, endMin, visualEndMin }
    })
    .sort((a, b) => a.startMin - b.startMin || b.visualEndMin - a.visualEndMin)

  const placed: PlacedEvent[] = []
  let cluster: { item: (typeof items)[number]; column: number }[] = []
  let clusterEnd = -1
  let columnEnds: number[] = []

  const flush = (): void => {
    if (cluster.length === 0) return
    const columns = columnEnds.length
    for (const entry of cluster) placed.push({ ...entry.item, column: entry.column, columns })
    cluster = []
    columnEnds = []
    clusterEnd = -1
  }

  for (const item of items) {
    if (cluster.length > 0 && item.startMin >= clusterEnd) flush()
    let column = columnEnds.findIndex((end) => end <= item.startMin)
    if (column === -1) {
      column = columnEnds.length
      columnEnds.push(item.visualEndMin)
    } else {
      columnEnds[column] = item.visualEndMin
    }
    clusterEnd = Math.max(clusterEnd, item.visualEndMin)
    cluster.push({ item, column })
  }
  flush()
  return placed
}

export const canResize = (event: CalendarEvent): boolean =>
  event.kind === 'lecture' || event.kind === 'block' || (event.kind === 'other' && event.time !== null)

export function moveEvent(occurrence: Occurrence, target: LocalDate, time?: LocalTime): CalendarEvent {
  const { event } = occurrence
  const delta = daysBetween(occurrence.date, target)
  const date = addDays(event.date, delta)
  const repeat = repeats(event)
    ? {
        until: addDays(event.repeat.until, delta),
        skipped: event.repeat.skipped.map((d) => addDays(d, delta))
      }
    : null
  switch (event.kind) {
    case 'lecture':
      return { ...event, date, time: time ?? event.time, repeat }
    case 'exam':
      return { ...event, date, time: time !== undefined ? time : event.time }
    case 'deadline':
      return { ...event, date }
    case 'block':
      return { ...event, date, time: time ?? event.time }
    case 'other':
      return {
        ...event,
        date,
        time: time !== undefined ? time : event.time,
        minutes: time !== undefined ? (event.minutes ?? DEFAULT_TIMED_MINUTES) : event.minutes,
        repeat
      }
  }
}

export function resizeEvent(event: CalendarEvent, minutes: number): CalendarEvent {
  const clamped = Math.max(MIN_MINUTES, Math.min(MAX_MINUTES, Math.round(minutes)))
  if (event.kind === 'lecture' || event.kind === 'block') return { ...event, minutes: clamped }
  if (event.kind === 'other' && event.time !== null) return { ...event, minutes: clamped }
  return event
}
