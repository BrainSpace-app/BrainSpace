import type { Counts, FolderOptions } from './api'
import { daysBetween, inSpace, nextExam, type CalendarEvent, type EventOf, type LocalDate } from './calendar'
import { allocateFolderLimits, folderRooms, type DeckDemand, type FolderRoom } from './folderLimits'
import type { Space, SpaceModule } from './spaces'

export type ExamModule = Extract<SpaceModule, { kind: 'exam' }>
export type ExamEvent = EventOf<'exam'>

export const isExam = (event: CalendarEvent): event is ExamEvent => event.kind === 'exam'

export const ownExamId = (module: Pick<ExamModule, 'id'>): string => `exam-${module.id}`

export const isOwnExam = (event: ExamEvent, module: Pick<ExamModule, 'id'>, space: string): boolean =>
  event.space === space && (event.id === ownExamId(module) || event.id.startsWith(`${ownExamId(module)}@`))

export const ownExam = (module: Pick<ExamModule, 'id' | 'title'>, date: LocalDate, space: string): ExamEvent => ({
  id: ownExamId(module),
  kind: 'exam',
  title: module.title,
  date,
  time: null,
  room: '',
  space
})

export const examToAdd = (module: Pick<ExamModule, 'id' | 'title'>, date: LocalDate, space: string, events: CalendarEvent[]): ExamEvent => {
  const own = ownExam(module, date, space)
  if (!events.some((e) => e.id === own.id && !(isExam(e) && e.space === space))) return own
  const inThisSpace = `${own.id}@${space}`
  let id = inThisSpace
  for (let n = 2; events.some((e) => e.id === id); n++) id = `${inThisSpace}~${n}`
  return { ...own, id }
}

export interface ShownExam {
  event: ExamEvent
  inCalendar: boolean
}

const joinedExam = (module: ExamModule, space: string, exams: ExamEvent[]): ExamEvent | undefined =>
  exams.find((e) => e.id === module.eventId) ??
  exams.find((e) => e.id === ownExamId(module) && e.space === space) ??
  exams.find((e) => e.date === module.date && e.space === space)

export function shownExam(module: ExamModule, space: string, events: CalendarEvent[], today: LocalDate): ShownExam | null {
  const linked = joinedExam(module, space, events.filter(isExam)) ?? (module.date === null ? nextExam(inSpace(events, space), today)?.event : undefined)
  if (linked) return { event: linked, inCalendar: true }
  return module.date === null ? null : { event: ownExam(module, module.date, space), inCalendar: false }
}

export function withOwnExamDate(module: ExamModule, space: string, events: CalendarEvent[], today: LocalDate): ExamModule {
  const { eventId: _eventId, ...rest } = module
  const event = shownExam(module, space, events, today)?.event
  return event ? { ...rest, title: event.title || module.title, date: event.date } : { ...rest, date: null }
}

export interface ExamLink {
  module: string
  eventId: string
  before: Pick<ExamModule, 'date' | 'eventId'>
}

type Spaces = Record<string, Space>

const mapExams = (spaces: Spaces, change: (module: ExamModule, space: string) => ExamModule): Spaces =>
  Object.fromEntries(
    Object.entries(spaces).map(([path, space]) => [
      path,
      { ...space, groups: space.groups.map((g) => ({ ...g, modules: g.modules.map((m) => (m.kind === 'exam' ? change(m, path) : m)) })) }
    ])
  )

export function linkExams(spaces: Spaces, linkOf: (module: ExamModule, space: string) => string | undefined): { spaces: Spaces; links: ExamLink[] } {
  const links: ExamLink[] = []
  const linked = mapExams(spaces, (m, space) => {
    const eventId = linkOf(m, space)
    if (eventId === undefined || (m.eventId === eventId && m.date === null)) return m
    links.push({ module: m.id, eventId, before: { date: m.date, eventId: m.eventId } })
    return { ...m, eventId, date: null }
  })
  return { spaces: links.length ? linked : spaces, links }
}

export function linkJoinedExams(spaces: Spaces, events: CalendarEvent[]): { spaces: Spaces; links: ExamLink[] } {
  const exams = events.filter(isExam)
  return linkExams(spaces, (m, space) => (m.date === null ? undefined : joinedExam(m, space, exams)?.id))
}

export function unlinkExams(spaces: Spaces, links: readonly ExamLink[]): Spaces {
  if (!links.length) return spaces
  return mapExams(spaces, (m) => {
    const link = links.find((l) => l.module === m.id && l.eventId === m.eventId)
    if (!link || m.date !== null) return m
    const { eventId: _eventId, ...rest } = m
    return { ...rest, date: link.before.date, ...(link.before.eventId && { eventId: link.before.eventId }) }
  })
}

export const examsToChoose = (space: string, events: CalendarEvent[], today: LocalDate): ExamEvent[] =>
  inSpace(events, space)
    .filter(isExam)
    .filter((e) => e.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''))

export type ExamCountdown =
  | { state: 'ahead'; daysLeft: number; newPerDay: number }
  | { state: 'today' }
  | { state: 'past'; daysAgo: number }

export function examCountdown(today: LocalDate, date: LocalDate, newCards: number): ExamCountdown {
  const daysLeft = daysBetween(today, date)
  if (daysLeft === 0) return { state: 'today' }
  if (daysLeft < 0) return { state: 'past', daysAgo: -daysLeft }
  return { state: 'ahead', daysLeft, newPerDay: Math.ceil(newCards / daysLeft) }
}

export interface ExamDeck {
  id: number
  folder: string | null
  newCards: number
  counts: Counts
  newPerDay: number
  reviewsPerDay: number
}

export interface LimitShortfall {
  startable: number
  perDay: number
  decks: number[]
  folders: string[]
}

export function limitShortfall(
  decks: readonly ExamDeck[],
  limits: Readonly<Record<string, FolderOptions>>,
  roomsToday: Readonly<Record<string, FolderRoom>>,
  daysLeft: number
): LimitShortfall | null {
  if (daysLeft < 1) return null
  const laterDays = daysLeft - 1
  const laterOf = (deck: ExamDeck): number => Math.min(deck.newPerDay, deck.reviewsPerDay) * laterDays
  const today = allocateFolderLimits(
    decks.map((d): DeckDemand => ({ id: d.id, folder: d.folder, review: d.counts.review, new: d.counts.new })),
    roomsToday
  )
  const later = allocateFolderLimits(
    decks.map((d): DeckDemand => ({ id: d.id, folder: d.folder, review: 0, new: Math.min(d.newCards - today.allowed.get(d.id)!.new, laterOf(d)) })),
    folderRooms(overDays(limits, laterDays), [])
  )
  const total = decks.reduce((sum, d) => sum + d.newCards, 0)
  const startable = decks.reduce((sum, d) => sum + today.allowed.get(d.id)!.new + later.allowed.get(d.id)!.new, 0)
  if (startable >= total) return null
  const short = decks.filter((d) => d.counts.new + laterOf(d) < d.newCards).map((d) => d.id)
  const folders = short.length || later.limitedBy.length ? later.limitedBy : today.limitedBy
  return { startable, perDay: Math.floor(startable / daysLeft), decks: short, folders }
}

const overDays = (limits: Readonly<Record<string, FolderOptions>>, days: number): Record<string, FolderOptions> =>
  Object.fromEntries(
    Object.entries(limits).map(([folder, { newPerDay, reviewsPerDay }]) => [
      folder,
      { newPerDay: newPerDay === null ? null : newPerDay * days, reviewsPerDay: reviewsPerDay === null ? null : reviewsPerDay * days }
    ])
  )

export const foldersAround = (folders: readonly (string | null | undefined)[]): string[] => [
  ...new Set(folders.flatMap((folder) => (folder ? folder.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/')) : [])))
]
