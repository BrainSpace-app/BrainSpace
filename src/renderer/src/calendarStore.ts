import { useCallback, useEffect, useState } from 'react'
import { CALENDAR_SETTING, readCalendarEvents, withoutDay, type CalendarEvent, type LocalDate } from '../../shared/calendar'
import { linkExams, linkJoinedExams, unlinkExams, type ExamLink } from '../../shared/exam'
import { readSpaces } from '../../shared/spaces'
import { storedSetting, updateSetting, useSetting } from './settings'
import { pushUndo } from './undo'
import type { Notify } from './util'

const put = (events: CalendarEvent[], id: string, next: CalendarEvent | null): CalendarEvent[] => {
  if (!next) return events.filter((e) => e.id !== id)
  return events.some((e) => e.id === id) ? events.map((e) => (e.id === id ? next : e)) : [...events, next]
}

export const updateCalendar = (update: (events: CalendarEvent[]) => CalendarEvent[]): void =>
  updateSetting(CALENDAR_SETTING, readCalendarEvents, update)

const name = (event: CalendarEvent): string => event.title || 'the event'

export interface ShownBy {
  module: string
  space: string
}

const linkWidgets = (eventId?: string, shownBy?: ShownBy): ExamLink[] => {
  const links: ExamLink[] = []
  const events = readCalendarEvents(storedSetting(CALENDAR_SETTING))
  updateSetting('spaces', readSpaces, (now) => {
    const joined = linkJoinedExams(now, events)
    const chosen = linkExams(joined.spaces, (m, space) => (m.id === shownBy?.module && space === shownBy.space ? eventId : undefined))
    links.push(...joined.links, ...chosen.links)
    return chosen.spaces
  })
  return links
}

const change = (changes: readonly [id: string, next: CalendarEvent | null][], shown?: string, shownBy?: ShownBy): (() => void) => {
  const links = linkWidgets(shown, shownBy)
  const before = changes.map(([id, next]): [string, CalendarEvent | null] => {
    const was = readCalendarEvents(storedSetting(CALENDAR_SETTING)).find((e) => e.id === id) ?? null
    updateCalendar((now) => put(now, id, next))
    return [id, was]
  })
  return () => {
    for (const [id, was] of [...before].reverse()) updateCalendar((now) => put(now, id, was))
    updateSetting('spaces', readSpaces, (now) => [...links].reverse().reduce((spaces, link) => unlinkExams(spaces, [link]), now))
  }
}

/** The app's calendar; each change can be undone, a deletion also from its toast. */
export function useCalendar(notify: Notify) {
  const [events] = useSetting(CALENDAR_SETTING, readCalendarEvents)
  const save = useCallback((event: CalendarEvent, shownBy?: ShownBy, kept: readonly CalendarEvent[] = []): void => {
    const isNew = !readCalendarEvents(storedSetting(CALENDAR_SETTING)).some((e) => e.id === event.id)
    const undo = change([...kept, event].map((e) => [e.id, e]), event.id, shownBy)
    pushUndo({ label: `${isNew ? 'Added' : 'Changed'} “${name(event)}”`, undo })
  }, [])
  const choose = useCallback((event: CalendarEvent, shownBy: ShownBy, kept: readonly CalendarEvent[] = []): void => {
    pushUndo({ label: `Chose “${name(event)}”`, undo: change(kept.map((e) => [e.id, e]), event.id, shownBy) })
  }, [])
  const remove = useCallback(
    (event: CalendarEvent, onlyDay?: LocalDate): void => {
      const undo = change([[event.id, onlyDay ? withoutDay(event, onlyDay) : null]])
      notify(onlyDay ? `Took “${name(event)}” out of that day` : `Deleted “${name(event)}”`, 'ok', () => Promise.resolve(undo()))
    },
    [notify]
  )
  return { events, save, choose, remove }
}

export function useCalendarNow(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const refresh = (): void => setNow(new Date())
    const timer = window.setInterval(refresh, 60_000)
    window.addEventListener('focus', refresh)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [])
  return now
}
