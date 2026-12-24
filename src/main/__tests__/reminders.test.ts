import { describe, expect, it, vi } from 'vitest'
import type { DeckInfo } from '../../shared/api'
import { REMINDER_SENT_SETTING, REMINDER_SETTING } from '../../shared/reminders'
import { remindIfDue } from '../reminders'

const deck = (id: number, parentId: number | null, learning: number, review: number): DeckInfo =>
  ({ id, parentId, counts: { new: 5, learning, review } }) as DeckInfo

function setup(decks: DeckInfo[], hour = 19) {
  const stored: Record<string, unknown> = { [REMINDER_SETTING]: { enabled: true, time: '18:00' } }
  const notify = vi.fn()
  const tick = (): void =>
    remindIfDue({
      settings: () => stored,
      setSetting: (key, value) => void (stored[key] = value),
      decks: () => decks,
      notify,
      now: () => new Date(2026, 11, 11, hour, 0)
    })
  return { stored, notify, tick }
}

describe('remindIfDue', () => {
  it('reminds once a day of the due cards of the top-level decks, without new cards', () => {
    const { notify, tick } = setup([deck(1, null, 1, 2), deck(2, 1, 1, 2), deck(3, null, 0, 0), deck(4, null, 0, 4)])
    tick()
    tick()
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalledWith({ title: '7 cards to review', body: '7 cards in 2 decks are ready for review.' })
  })

  it('stays quiet when nothing is due, and does not ask again that day', () => {
    const { notify, stored, tick } = setup([deck(1, null, 0, 0)])
    tick()
    expect(notify).not.toHaveBeenCalled()
    expect(stored[REMINDER_SENT_SETTING]).toBe('2026-12-11')
  })

  it('waits for the chosen time', () => {
    const { notify, stored, tick } = setup([deck(1, null, 0, 3)], 17)
    tick()
    expect(notify).not.toHaveBeenCalled()
    expect(stored[REMINDER_SENT_SETTING]).toBeUndefined()
  })
})
