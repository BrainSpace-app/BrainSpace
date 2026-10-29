import { dayStart } from './study'

export interface CardStatRow {
  kind: 'new' | 'learning' | 'review' | 'relearning'
  scheduledDays: number | null
  suspended: boolean
  due: number
}

export interface ReviewStatRow {
  reviewedAt: number
  rating: number
  /** Kind of the card before it was answered. */
  kind: CardStatRow['kind']
}

export interface HeatmapRow {
  reviewedAt: number
  takenMs: number
}

export interface Heatmap {
  /** Days with answers, oldest first. */
  days: DayCount[]
  today: { count: number; ms: number }
  /** Answers per day on the days that had any. */
  dailyAverage: number
  /** Share of days since the first answer that had answers, 0 to 1. */
  daysLearned: number
  longestStreak: number
  /** Days in a row with answers, up to today (or yesterday, while today has none yet). */
  currentStreak: number
}

export interface DayCount {
  /** Local date, YYYY-MM-DD. */
  day: string
  count: number
  /** Answers other than Again. */
  correct: number
  /** Time spent answering; only filled in for the heatmap. */
  ms?: number
}

export interface Stats {
  total: number
  newCards: number
  learning: number
  young: number
  mature: number
  suspended: number
  reviewsToday: number
  /** Share of review-card answers in the last 30 days that were not Again, or null with no data. */
  retention: number | null
  /** Last 30 days, oldest first. */
  history: DayCount[]
  /** Review cards due per day for the next 30 days, index 0 is today (including overdue). */
  forecast: number[]
}

export const MATURE_DAYS = 21
const DAY_MS = 86_400_000
const DAYS = 30

const pad = (n: number): string => String(n).padStart(2, '0')
const localDate = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

export function computeStats(
  cards: readonly CardStatRow[],
  reviews: readonly ReviewStatRow[],
  now: number,
  rolloverHour: number
): Stats {
  const todayStart = dayStart(now, rolloverHour)
  const dayKey = (ms: number): string => localDate(new Date(dayStart(ms, rolloverHour)))

  const stats: Stats = {
    total: cards.length,
    newCards: 0,
    learning: 0,
    young: 0,
    mature: 0,
    suspended: 0,
    reviewsToday: 0,
    retention: null,
    history: [],
    forecast: new Array<number>(DAYS).fill(0)
  }

  for (const c of cards) {
    if (c.suspended) {
      stats.suspended++
      continue
    }
    if (c.kind === 'new') stats.newCards++
    else if (c.kind === 'review') {
      if ((c.scheduledDays ?? 0) >= MATURE_DAYS) stats.mature++
      else stats.young++
      const offset = Math.round((dayStart(c.due, rolloverHour) - todayStart) / DAY_MS)
      if (offset < DAYS) stats.forecast[Math.max(offset, 0)]++
    } else stats.learning++
  }

  const byDay = new Map<string, DayCount>()
  for (let i = DAYS - 1; i >= 0; i--) {
    const d = new Date(todayStart)
    d.setDate(d.getDate() - i)
    const entry = { day: localDate(d), count: 0, correct: 0 }
    byDay.set(entry.day, entry)
    stats.history.push(entry)
  }

  let reviewAnswers = 0
  let reviewPassed = 0
  for (const r of reviews) {
    const entry = byDay.get(dayKey(r.reviewedAt))
    if (entry) {
      entry.count++
      if (r.rating > 1) entry.correct++
    }
    if (r.reviewedAt >= todayStart) stats.reviewsToday++
    if (r.kind === 'review') {
      reviewAnswers++
      if (r.rating > 1) reviewPassed++
    }
  }
  if (reviewAnswers > 0) stats.retention = reviewPassed / reviewAnswers
  return stats
}

/** Days since the epoch for a YYYY-MM-DD key, to find consecutive days. */
const dayNumber = (key: string): number => {
  const [y, m, d] = key.split('-').map(Number)
  return Date.UTC(y, m - 1, d) / DAY_MS
}

/** Answers per study day, with streaks, like Anki's Review Heatmap add-on. */
export function computeHeatmap(rows: readonly HeatmapRow[], now: number, rolloverHour: number): Heatmap {
  const dayKey = (ms: number): string => localDate(new Date(dayStart(ms, rolloverHour)))
  const byDay = new Map<string, DayCount>()
  for (const r of rows) {
    const key = dayKey(r.reviewedAt)
    const entry = byDay.get(key) ?? { day: key, count: 0, correct: 0, ms: 0 }
    entry.count++
    entry.ms! += r.takenMs
    byDay.set(key, entry)
  }
  const days = [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day))
  const today = dayNumber(dayKey(now))

  let longestStreak = 0
  let run = 0
  let previous = -Infinity
  for (const d of days) {
    const n = dayNumber(d.day)
    run = n === previous + 1 ? run + 1 : 1
    longestStreak = Math.max(longestStreak, run)
    previous = n
  }
  const last = days.length ? dayNumber(days[days.length - 1].day) : -Infinity
  const currentStreak = last >= today - 1 ? run : 0

  const total = days.reduce((sum, d) => sum + d.count, 0)
  const span = days.length ? today - dayNumber(days[0].day) + 1 : 0
  const todayEntry = byDay.get(dayKey(now))
  return {
    days,
    today: { count: todayEntry?.count ?? 0, ms: todayEntry?.ms ?? 0 },
    dailyAverage: days.length ? Math.round(total / days.length) : 0,
    daysLearned: span ? days.length / span : 0,
    longestStreak,
    currentStreak
  }
}
