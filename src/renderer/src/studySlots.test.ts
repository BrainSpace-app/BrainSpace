import { describe, expect, it } from 'vitest'
import type { EventOf } from '../../shared/calendar'
import { studySlots } from './studySlots'

const exam: EventOf<'exam'> = {
  id: 'exam', kind: 'exam', title: 'Math', space: 'Math', room: '', date: '2026-12-17', time: '09:00'
}
const lecture: EventOf<'lecture'> = {
  id: 'biology', kind: 'lecture', title: 'Biology', space: 'Biology', room: '', date: '2026-12-07',
  time: '08:30', minutes: 65, repeat: { until: '2026-12-21', skipped: [] }
}

describe('study suggestions', () => {
  it('finds the first gap each day across subjects, including repeats and overnight events', () => {
    const overnight: EventOf<'block'> = {
      id: 'night', kind: 'block', title: 'Night shift', space: null, date: '2026-12-14', time: '23:00', minutes: 600, done: false
    }
    expect(studySlots([lecture, overnight, exam], exam, new Date(2026, 11, 14, 7), 45)).toEqual([
      { date: '2026-12-14', time: '09:45' },
      { date: '2026-12-15', time: '09:00' },
      { date: '2026-12-16', time: '08:00' }
    ])
  })

  it('leaves a skipped lecture and a deadline free but reserves an untimed appointment', () => {
    const skipped = { ...lecture, repeat: { until: '2026-12-21', skipped: ['2026-12-14'] } }
    const deadline: EventOf<'deadline'> = {
      id: 'paper', kind: 'deadline', title: 'Paper', space: null, date: '2026-12-14', time: '08:45', done: false
    }
    const away: EventOf<'other'> = {
      id: 'away', kind: 'other', title: 'Away', date: '2026-12-15', time: null, minutes: null, space: null, room: '', repeat: null
    }
    expect(studySlots([skipped, deadline, away], { ...exam, time: null }, new Date(2026, 11, 14, 8, 15, 1), 60)).toEqual([
      { date: '2026-12-14', time: '08:30' },
      { date: '2026-12-16', time: '08:00' }
    ])
  })

  it('fits a session ending at the exam or at closing time, but never later', () => {
    const now = new Date(2026, 11, 16, 19)
    expect(studySlots([], exam, now, 60)).toEqual([
      { date: '2026-12-16', time: '19:00' },
      { date: '2026-12-17', time: '08:00' }
    ])
    expect(studySlots([], exam, now, 90)).toEqual([])
    expect(studySlots([], exam, new Date(2026, 11, 18), 30)).toEqual([])
  })
})
