import { describe, expect, it } from 'vitest'
import { confirmationText, DEFAULT_REMINDER, localDay, readReminder, reminderDue, reminderText } from './reminders'

const on = { enabled: true, time: '18:30' }
const at = (hours: number, minutes: number): Date => new Date(2026, 11, 11, hours, minutes)

describe('readReminder', () => {
  it('falls back to the default for anything it cannot read', () => {
    expect(readReminder(undefined)).toEqual(DEFAULT_REMINDER)
    expect(readReminder({ enabled: 'yes', time: '25:00' })).toEqual(DEFAULT_REMINDER)
    expect(readReminder({ enabled: true, time: '07:05' })).toEqual({ enabled: true, time: '07:05' })
  })
})

describe('reminderDue', () => {
  it('is due from the chosen time on', () => {
    expect(reminderDue(on, null, at(18, 29))).toBe(false)
    expect(reminderDue(on, null, at(18, 30))).toBe(true)
    expect(reminderDue(on, null, at(23, 59))).toBe(true)
  })

  it('is due at most once a day', () => {
    expect(reminderDue(on, localDay(at(19, 0)), at(20, 0))).toBe(false)
    expect(reminderDue(on, '2026-12-10', at(20, 0))).toBe(true)
  })

  it('is never due while switched off', () => {
    expect(reminderDue({ ...on, enabled: false }, null, at(20, 0))).toBe(false)
  })
})

describe('confirmationText', () => {
  it('names the chosen time', () => {
    expect(confirmationText('07:30').body).toContain('07:30')
  })
})

describe('reminderText', () => {
  it('says nothing when no card is due', () => {
    expect(reminderText({ cards: 0, decks: 0 })).toBeNull()
  })

  it('counts the due cards and their decks', () => {
    expect(reminderText({ cards: 1, decks: 1 })).toEqual({ title: '1 card to review', body: '1 card in 1 deck is ready for review.' })
    expect(reminderText({ cards: 12, decks: 3 })).toEqual({ title: '12 cards to review', body: '12 cards in 3 decks are ready for review.' })
  })
})
