import { describe, expect, it } from 'vitest'
import { agenda, blockEnd, eventsByDay, monthGrid, nextExam, plannedMinutes, readCalendarEvents, toLocalDate, type CalendarEvent } from './calendar'

const exam = (id: string, date: string, time: string | null = null): CalendarEvent => ({ id, kind: 'exam', title: id, date, time })
const block = (id: string, date: string, time: string, minutes = 60, done = false): CalendarEvent => ({ id, kind: 'block', title: id, date, time, minutes, done })

describe('reading stored events', () => {
  it('keeps exams and study blocks as they were stored', () => {
    const stored = [exam('final', '2027-02-03', '09:30'), exam('oral', '2027-02-10'), block('ch3', '2027-01-20', '14:00', 90, true)]
    expect(readCalendarEvents(JSON.parse(JSON.stringify(stored)))).toEqual(stored)
  })

  it('drops events with a date or time that is not a real one', () => {
    const stored = [
      { id: 'a', kind: 'exam', title: 'A', date: '2027-02-30', time: null },
      { id: 'b', kind: 'exam', title: 'B', date: '27-2-3', time: null },
      { id: 'c', kind: 'exam', title: 'C', date: '2027-02-03', time: '24:00' },
      { id: 'd', kind: 'block', title: 'D', date: '2027-02-03', time: '9:00', minutes: 60, done: false },
      { id: 'e', kind: 'block', title: 'E', date: '2027-02-03', time: null, minutes: 60, done: false },
      { id: 'ok', kind: 'exam', title: 'OK', date: '2028-02-29', time: '23:59' }
    ]
    expect(readCalendarEvents(stored).map((e) => e.id)).toEqual(['ok'])
  })

  it('keeps study blocks from 5 minutes to 12 hours only', () => {
    const stored = [4, 5, 720, 721, 30.5].map((minutes) => ({ id: String(minutes), kind: 'block', title: '', date: '2027-01-01', time: '08:00', minutes, done: false }))
    expect(readCalendarEvents(stored).map((e) => e.id)).toEqual(['5', '720'])
  })

  it('reads nothing from what is not a list, and skips entries without an id or kind', () => {
    expect(readCalendarEvents({ id: 'x' })).toEqual([])
    expect(readCalendarEvents(null)).toEqual([])
    expect(readCalendarEvents([null, 'x', { kind: 'exam', date: '2027-01-01' }, { id: 'y', kind: 'party', date: '2027-01-01' }])).toEqual([])
  })
})

describe('dates', () => {
  it('names a moment by the local day it falls on', () => {
    expect(toLocalDate(new Date(2027, 0, 5, 23, 59))).toBe('2027-01-05')
    expect(toLocalDate(new Date(2027, 11, 31, 0, 0))).toBe('2027-12-31')
  })

  it('lays out a month in weeks from Monday, with the days of the months around it', () => {
    // February 2027 starts on a Monday and has four weeks
    expect(monthGrid(2027, 1, 1)).toEqual([
      ['2027-02-01', '2027-02-02', '2027-02-03', '2027-02-04', '2027-02-05', '2027-02-06', '2027-02-07'],
      ['2027-02-08', '2027-02-09', '2027-02-10', '2027-02-11', '2027-02-12', '2027-02-13', '2027-02-14'],
      ['2027-02-15', '2027-02-16', '2027-02-17', '2027-02-18', '2027-02-19', '2027-02-20', '2027-02-21'],
      ['2027-02-22', '2027-02-23', '2027-02-24', '2027-02-25', '2027-02-26', '2027-02-27', '2027-02-28']
    ])
  })

  it('fills the first and last week of a month with days before and after it', () => {
    // December 2026 starts on a Tuesday and ends on a Thursday
    const weeks = monthGrid(2026, 11, 1)
    expect(weeks).toHaveLength(5)
    expect(weeks[0][0]).toBe('2026-11-30')
    expect(weeks[0][1]).toBe('2026-12-01')
    expect(weeks.at(-1)).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03'])
  })

  it('starts weeks on Sunday when asked', () => {
    const weeks = monthGrid(2026, 11, 0)
    expect(weeks[0][0]).toBe('2026-11-29')
    expect(weeks.every((w) => w.length === 7)).toBe(true)
  })
})

describe('what is planned', () => {
  const events = [block('late', '2027-01-20', '16:00', 45), exam('oral', '2027-01-20', '10:00'), block('early', '2027-01-20', '08:00', 90), exam('written', '2027-01-20'), block('other', '2027-01-21', '08:00')]

  it('groups the events by day', () => {
    const days = eventsByDay(events)
    expect(days.get('2027-01-20')?.map((e) => e.id).sort()).toEqual(['early', 'late', 'oral', 'written'])
    expect(days.get('2027-01-21')?.map((e) => e.id)).toEqual(['other'])
    expect(days.has('2027-01-22')).toBe(false)
  })

  it('lists a day with its exams first, then by time', () => {
    expect(agenda(events, '2027-01-20').map((e) => e.id)).toEqual(['written', 'oral', 'early', 'late'])
    expect(agenda(events, '2027-01-22')).toEqual([])
  })

  it('adds up the minutes of the study blocks of a day', () => {
    expect(plannedMinutes(events, '2027-01-20')).toBe(135)
    expect(plannedMinutes(events, '2027-01-22')).toBe(0)
  })

  it('says when a block ends, also past midnight', () => {
    expect(blockEnd({ time: '09:00', minutes: 90 })).toBe('10:30')
    expect(blockEnd({ time: '23:30', minutes: 45 })).toBe('00:15')
  })
})

describe('the next exam', () => {
  it('is the first exam from today on, with the days left until it', () => {
    const events = [exam('past', '2026-12-01'), exam('later', '2027-02-01'), exam('soon', '2026-12-23'), block('study', '2026-12-12', '09:00')]
    expect(nextExam(events, '2026-12-11')).toEqual({ event: events[2], daysLeft: 12 })
  })

  it('counts an exam today as zero days left, across a change of year', () => {
    expect(nextExam([exam('today', '2026-12-11')], '2026-12-11')?.daysLeft).toBe(0)
    expect(nextExam([exam('new year', '2027-01-01')], '2026-12-31')?.daysLeft).toBe(1)
  })

  it('is none when every exam is over or there is none', () => {
    expect(nextExam([exam('past', '2026-12-10'), block('study', '2026-12-20', '09:00')], '2026-12-11')).toBeNull()
  })
})
