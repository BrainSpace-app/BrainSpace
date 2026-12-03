/** The days a scope (`all`, or `decks:` and the ids of the decks of a space) was studied: day (YYYY-MM-DD) → [answers, milliseconds]. */
export type Days = Record<string, [number, number]>
export type Log = Record<string, { label: string; days: Days }>

export interface Day {
  day: string
  count: number
  ms?: number
}

const MAX_SCOPES = 200
const DAY = /^\d{4}-\d{2}-\d{2}$/

/** The saved log with the days of one scope laid over it. A day the app still knows replaces the saved one; a day it has forgotten stays. */
export function saveDays(log: Log, scope: string, label: string, days: readonly Day[]): Log {
  const known = log[scope]?.days ?? {}
  const merged: Days = { ...known }
  for (const { day, count, ms } of days) {
    if (!DAY.test(day) || !Number.isFinite(count) || !Number.isFinite(ms ?? NaN)) continue
    merged[day] = [Math.max(0, Math.round(count)), Math.max(0, Math.round(ms!))]
  }
  const next: Log = { ...log, [scope]: { label: label.slice(0, 120), days: merged } }
  const scopes = Object.keys(next)
  for (const stale of scopes.slice(0, Math.max(0, scopes.length - MAX_SCOPES))) delete next[stale]
  return next
}

export const totalMs = (days: Days): number => Object.values(days).reduce((sum, [, ms]) => sum + ms, 0)

/** "1 h 05 min", "12 min", "45 s". */
export function duration(ms: number): string {
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds} s`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`
}

/** The times of every saved scope as Markdown, newest day first. */
export function toMarkdown(log: Log): string {
  const parts = Object.values(log).map(({ label, days }) => {
    const rows = Object.entries(days)
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([day, [count, ms]]) => `| ${day} | ${count} | ${duration(ms)} |`)
    return [`## ${label.replace(/[\r\n#]/g, ' ')}`, '', `Total: ${duration(totalMs(days))}`, '', '| Day | Answers | Time |', '| --- | ---: | ---: |', ...rows].join('\n')
  })
  return ['# Study time', ...(parts.length ? parts : ['Nothing saved yet.'])].join('\n\n') + '\n'
}
