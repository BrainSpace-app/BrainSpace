import { describe, expect, it } from 'vitest'
import {
  agenda,
  applyCalendarChange,
  readCalendarChange,
  endTime,
  fromLocalDate,
  nextDeadline,
  nextExam,
  occurrences,
  plannedMinutes,
  readCalendarEvents,
  leaveSpace,
  relocateCalendar,
  toLocalDate,
  withoutDay,
  type CalendarEvent,
  type LocalDate
} from './calendar'

const exam = (id: string, date: string, time: string | null = null, space: string | null = null): CalendarEvent => ({ id, kind: 'exam', title: id, date, time, room: '', space })
const block = (id: string, date: string, time: string, minutes = 60, done = false): CalendarEvent => ({ id, kind: 'block', title: id, date, time, minutes, done, space: null })
const deadline = (id: string, date: string, done = false, time = '23:59'): CalendarEvent => ({ id, kind: 'deadline', title: id, date, time, done, space: null })
const lecture = (id: string, date: string, until: string | null, skipped: string[] = [], time = '10:00'): CalendarEvent => ({
  id,
  kind: 'lecture',
  title: id,
  date,
  time,
  minutes: 90,
  room: 'H1',
  repeat: until ? { until, skipped } : null,
  space: 'Uni/Math'
})
const days = (list: { date: LocalDate }[]): LocalDate[] => list.map((o) => o.date)

describe('reading stored events', () => {
  it('keeps every kind as it was stored', () => {
    const stored: CalendarEvent[] = [
      lecture('analysis', '2026-10-12', '2027-02-08', ['2026-12-28']),
      exam('final', '2027-02-03', '09:30', 'Uni/Math'),
      deadline('sheet 5', '2026-12-18'),
      block('ch3', '2027-01-20', '14:00', 90, true),
      { id: 'office', kind: 'other', title: 'Office hours', date: '2026-12-14', time: '12:00', minutes: 30, room: 'B2', repeat: null, space: null }
    ]
    expect(readCalendarEvents(JSON.parse(JSON.stringify(stored)))).toEqual(stored)
  })

  it('drops events with a day or time that is not a real one, or a series that ends before it starts', () => {
    const stored = [
      { id: 'a', kind: 'exam', title: 'A', date: '2027-02-30', time: null },
      { id: 'b', kind: 'exam', title: 'B', date: '2027-02-03', time: '24:00' },
      { id: 'c', kind: 'block', title: 'C', date: '2027-02-03', time: '9:00', minutes: 60 },
      { id: 'd', kind: 'lecture', title: 'D', date: '2027-02-03', time: '10:00', minutes: 90, repeat: { until: '2027-01-01' } },
      { id: 'e', kind: 'lecture', title: 'E', date: '2027-02-03', time: '10:00', minutes: 721 },
      { id: 'ok', kind: 'exam', title: 'OK', date: '2028-02-29', time: '23:59' }
    ]
    expect(readCalendarEvents(stored).map((e) => e.id)).toEqual(['ok'])
  })

  it('gives a deadline without a time the end of its day, and an event of no space none', () => {
    const [read] = readCalendarEvents([{ id: 'd', kind: 'deadline', title: 'Essay', date: '2027-01-15', space: '' }])
    expect(read).toEqual({ id: 'd', kind: 'deadline', title: 'Essay', date: '2027-01-15', time: '23:59', done: false, space: null })
  })

  it('keeps the first of events that share an id, and none without an id', () => {
    const stored = [exam('a', '2027-02-03'), block('a', '2027-01-20', '14:00'), exam('', '2027-02-04'), exam('b', '2027-02-04')]
    expect(readCalendarEvents(stored)).toEqual([stored[0], stored[3]])
  })

  it('reads nothing from what is not a list', () => {
    expect(readCalendarEvents({ id: 'x' })).toEqual([])
    expect(readCalendarEvents(null)).toEqual([])
    expect(readCalendarEvents([null, 'x', { id: 'y', kind: 'party', date: '2027-01-01' }])).toEqual([])
  })
})

describe('dates', () => {
  it('names a moment by the local day it falls on, and turns a day back into its start', () => {
    expect(toLocalDate(new Date(2027, 0, 5, 23, 59))).toBe('2027-01-05')
    expect(fromLocalDate('2028-02-29')).toEqual(new Date(2028, 1, 29))
  })

  it('says when something ends, also past midnight', () => {
    expect(endTime('09:00', 90)).toBe('10:30')
    expect(endTime('23:30', 45)).toBe('00:15')
  })
})

describe('weekly series', () => {
  it('takes place every week from its first day to its last, across a change of year', () => {
    expect(days(occurrences([lecture('l', '2026-12-14', '2027-01-11')], '2026-12-01', '2027-01-31'))).toEqual([
      '2026-12-14',
      '2026-12-21',
      '2026-12-28',
      '2027-01-04',
      '2027-01-11'
    ])
  })

  it('keeps its weekday and time across the change to summer time', () => {
    // Europe switches to summer time on 2027-03-28; the series is kept in local days and times
    const found = occurrences([lecture('l', '2027-03-22', '2027-04-05')], '2027-03-01', '2027-04-30')
    expect(days(found)).toEqual(['2027-03-22', '2027-03-29', '2027-04-05'])
    expect(found.map((o) => fromLocalDate(o.date).getDay())).toEqual([1, 1, 1])
    expect(found.every((o) => o.event.time === '10:00')).toBe(true)
  })

  it('shows only the weeks inside the range asked for, without the days skipped', () => {
    const series = lecture('l', '2026-10-12', '2027-02-08', ['2026-12-28'])
    expect(days(occurrences([series], '2026-12-20', '2027-01-06'))).toEqual(['2026-12-21', '2027-01-04'])
  })

  it('takes one day out of a series, and a single event away', () => {
    const series = lecture('l', '2026-12-14', '2026-12-28')
    expect(days(occurrences([withoutDay(series, '2026-12-21')!], '2026-12-01', '2026-12-31'))).toEqual(['2026-12-14', '2026-12-28'])
    expect(withoutDay(exam('e', '2026-12-21'), '2026-12-21')).toBeNull()
  })

  it('is a single day without a repeat', () => {
    expect(days(occurrences([lecture('l', '2026-12-14', null)], '2026-12-01', '2027-12-31'))).toEqual(['2026-12-14'])
  })
})

describe('the plan of a day', () => {
  const events = [
    block('late', '2027-01-20', '16:00', 45),
    exam('oral', '2027-01-20', '10:00'),
    lecture('lecture', '2027-01-13', '2027-02-10', [], '10:00'),
    block('early', '2027-01-20', '08:00', 90),
    exam('written', '2027-01-20'),
    deadline('sheet', '2027-01-20'),
    block('other day', '2027-01-21', '08:00')
  ]

  it('lists what has no time first, then by time, an exam before a lecture at the same time', () => {
    expect(agenda(events, '2027-01-20').map((o) => o.event.id)).toEqual(['written', 'early', 'oral', 'lecture', 'late', 'sheet'])
    expect(agenda(events, '2027-01-22')).toEqual([])
  })

  it('adds up the minutes of the study blocks of a day', () => {
    expect(plannedMinutes(events, '2027-01-20')).toBe(135)
    expect(plannedMinutes(events, '2027-01-22')).toBe(0)
  })
})

describe('what comes next', () => {
  it('is the first exam from today on, with the days left until it, today counting as zero', () => {
    const events = [exam('past', '2026-12-01'), exam('later', '2027-02-01'), exam('soon', '2026-12-23'), block('study', '2026-12-12', '09:00')]
    expect(nextExam(events, '2026-12-11')).toEqual({ event: events[2], daysLeft: 12 })
    expect(nextExam([exam('today', '2026-12-11')], '2026-12-11')?.daysLeft).toBe(0)
    expect(nextExam([exam('past', '2026-12-10')], '2026-12-11')).toBeNull()
  })

  it('is the first deadline from today on that is not ticked off', () => {
    const events = [deadline('handed in', '2026-12-12', true), deadline('essay', '2026-12-20'), deadline('sheet', '2026-12-15'), deadline('past', '2026-12-01')]
    expect(nextDeadline(events, '2026-12-11')).toEqual({ event: events[2], daysLeft: 4 })
    expect(nextDeadline([deadline('done', '2026-12-12', true)], '2026-12-11')).toBeNull()
  })
})

describe('when a space moves', () => {
  const events = [exam('a', '2027-02-03', null, 'Uni/Math'), exam('b', '2027-02-03', null, 'Uni/Math/Week 1'), exam('c', '2027-02-03', null, 'Uni/Mathematics'), exam('d', '2027-02-03')]

  it('moves the events of the spaces in the folder along', () => {
    expect(relocateCalendar(events, 'Uni/Math', 'Archive/Math').map((e) => e.space)).toEqual(['Archive/Math', 'Archive/Math/Week 1', 'Uni/Mathematics', null])
  })

  it('keeps the events of a deleted space, belonging to no space', () => {
    expect(relocateCalendar(events, 'Uni/Math', null).map((e) => e.space)).toEqual([null, null, 'Uni/Mathematics', null])
  })

  it('keeps the events of a space that became a folder again, and only of that space', () => {
    expect(leaveSpace(events, 'Uni/Math').map((e) => e.space)).toEqual([null, 'Uni/Math/Week 1', 'Uni/Mathematics', null])
  })

  it('leaves the list as it is when no event is in the folder', () => {
    expect(relocateCalendar(events, 'Other', 'Elsewhere')).toBe(events)
  })
})

describe('changing stored events by id', () => {
  const stored = [exam('final', '2027-02-03', '09:30'), deadline('sheet', '2026-12-18')]

  it('replaces, removes and adds events, keeping the others in place', () => {
    const moved = exam('final', '2027-02-04', '09:30')
    const added = block('review', '2027-01-20', '14:00')
    const change = readCalendarChange({ upsert: [moved, added], remove: ['sheet'] })
    expect(applyCalendarChange(stored, change)).toEqual([moved, added])
    expect(applyCalendarChange(stored, readCalendarChange({ upsert: [], remove: [] }))).toEqual(stored)
  })

  it('keeps stored entries it cannot read, as they are', () => {
    const unknown = { id: 'from-a-newer-version', kind: 'workshop', date: '2027-01-01' }
    expect(applyCalendarChange([...stored, unknown], readCalendarChange({ upsert: [], remove: ['final'] }))).toEqual([stored[1], unknown])
  })

  it('starts a calendar that was never set', () => {
    expect(applyCalendarChange(undefined, readCalendarChange({ upsert: [stored[0]], remove: ['gone'] }))).toEqual([stored[0]])
  })

  it('refuses a change that is not a list of entries and ids', () => {
    expect(() => readCalendarChange(null)).toThrow('upsert')
    expect(() => readCalendarChange({ upsert: stored[0], remove: [] })).toThrow('upsert')
    expect(() => readCalendarChange({ upsert: [], remove: 'sheet' })).toThrow('remove')
    expect(() => readCalendarChange({ upsert: [], remove: [1] })).toThrow('remove')
    expect(() => readCalendarChange({ upsert: [{ id: 'x', kind: 'exam', title: 'X', date: '2027-02-30', time: null, room: '', space: null }], remove: [] })).toThrow('not valid')
  })

  it('keeps the new event when a change removes and adds the same id', () => {
    const moved = exam('final', '2027-02-04', '09:30')
    expect(applyCalendarChange(stored, readCalendarChange({ upsert: [moved], remove: ['final'] }))).toEqual([stored[1], moved])
  })

  it('refuses two entries with the same id in one change', () => {
    expect(() => readCalendarChange({ upsert: [stored[0], stored[0]], remove: [] })).toThrow('not valid')
  })
})
