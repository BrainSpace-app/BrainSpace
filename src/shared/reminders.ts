/** The setting that holds the daily study reminder. */
export const REMINDER_SETTING = 'studyReminder'
/** The local day ("2026-12-11") the reminder was last shown on, so it shows at most once a day. */
export const REMINDER_SENT_SETTING = 'studyReminderSentOn'

export interface StudyReminder {
  enabled: boolean
  /** Local time of day, "HH:MM". */
  time: string
}

export const DEFAULT_REMINDER: StudyReminder = { enabled: false, time: '18:00' }

export function isTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
}

export function readReminder(stored: unknown): StudyReminder {
  const { enabled, time } = (stored ?? {}) as Partial<StudyReminder>
  return {
    enabled: typeof enabled === 'boolean' ? enabled : DEFAULT_REMINDER.enabled,
    time: typeof time === 'string' && isTime(time) ? time : DEFAULT_REMINDER.time
  }
}

export function localDay(at: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
}

function minuteOfDay(time: string): number {
  const [hours, minutes] = time.split(':').map(Number)
  return hours * 60 + minutes
}

/** Whether today's reminder time has passed and it was not shown yet today; a computer that slept through it catches up. */
export function reminderDue(reminder: StudyReminder, sentOn: unknown, now: Date): boolean {
  if (!reminder.enabled || sentOn === localDay(now)) return false
  return now.getHours() * 60 + now.getMinutes() >= minuteOfDay(reminder.time)
}

export interface DueSummary {
  cards: number
  decks: number
}

export interface ReminderText {
  title: string
  body: string
}

/** Shown when the reminder is switched on; the first notification is what makes macOS ask for permission. */
export function confirmationText(time: string): ReminderText {
  return { title: 'Study reminders are on', body: `Every day from ${time}, BrainSpace tells you here when cards are due.` }
}

export function reminderText({ cards, decks }: DueSummary): ReminderText | null {
  if (cards === 0) return null
  const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`
  return {
    title: cards === 1 ? '1 card is due' : `${cards} cards are due`,
    body: `${plural(cards, 'card')} in ${plural(decks, 'deck')} ${cards === 1 ? 'is' : 'are'} ready for review.`
  }
}
