import type { DeckInfo } from '../shared/api'
import { readReminder, REMINDER_SENT_SETTING, REMINDER_SETTING, localDay, reminderDue, reminderText, type DueSummary, type ReminderText } from '../shared/reminders'

export function dueSummary(decks: readonly DeckInfo[]): DueSummary {
  const due = decks.filter((deck) => deck.parentId === null).map((deck) => deck.counts.learning + deck.counts.review)
  return { cards: due.reduce((sum, n) => sum + n, 0), decks: due.filter((n) => n > 0).length }
}

interface ReminderDeps {
  settings: () => Record<string, unknown>
  setSetting: (key: string, value: unknown) => void
  decks: () => DeckInfo[]
  notify: (text: ReminderText) => void
  now?: () => Date
}

/**
 * Shows the daily reminder when it is due and cards are waiting. Safe to call as often as wanted: it shows at most
 * once a day, and a day with nothing due counts as reminded.
 */
export function remindIfDue({ settings, setSetting, decks, notify, now = () => new Date() }: ReminderDeps): void {
  const at = now()
  const stored = settings()
  if (!reminderDue(readReminder(stored[REMINDER_SETTING]), stored[REMINDER_SENT_SETTING], at)) return
  setSetting(REMINDER_SENT_SETTING, localDay(at))
  const text = reminderText(dueSummary(decks()))
  if (text) notify(text)
}

/** What the Settings' test button shows: the reminder as it would be now, even with nothing due. */
export function sampleReminder(decks: readonly DeckInfo[]): ReminderText {
  return reminderText(dueSummary(decks)) ?? { title: 'Nothing to review right now', body: 'BrainSpace will remind you here when cards are ready for review.' }
}
