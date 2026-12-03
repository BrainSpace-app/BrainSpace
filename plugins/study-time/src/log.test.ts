import { describe, expect, it } from 'vitest'
import { duration, saveDays, toMarkdown, totalMs, type Log } from './log'

describe('saveDays', () => {
  it('adds the days of a scope, and replaces a day the app still knows', () => {
    let log: Log = saveDays({}, 'decks:1,2', 'Spanish', [{ day: '2026-12-01', count: 3, ms: 9000 }])
    log = saveDays(log, 'decks:1,2', 'Spanish', [{ day: '2026-12-01', count: 5, ms: 15000 }, { day: '2026-12-02', count: 1, ms: 2000 }])
    expect(log['decks:1,2'].days).toEqual({ '2026-12-01': [5, 15000], '2026-12-02': [1, 2000] })
    expect(totalMs(log['decks:1,2'].days)).toBe(17000)
  })

  it('keeps a day the app has forgotten, and keeps scopes apart', () => {
    let log = saveDays({}, 'all', 'All decks', [{ day: '2026-11-01', count: 2, ms: 4000 }])
    log = saveDays(log, 'decks:3', 'Maths', [{ day: '2026-12-01', count: 1, ms: 1000 }])
    log = saveDays(log, 'all', 'All decks', [])
    expect(log.all.days).toEqual({ '2026-11-01': [2, 4000] })
    expect(Object.keys(log)).toEqual(['all', 'decks:3'])
  })

  it('leaves out days that are not a date or have no time', () => {
    const log = saveDays({}, 'all', 'All', [{ day: 'today', count: 1, ms: 1 }, { day: '2026-12-01', count: 1 }, { day: '2026-12-02', count: 2, ms: 3000 }])
    expect(log.all.days).toEqual({ '2026-12-02': [2, 3000] })
  })

  it('forgets the oldest scopes beyond 200', () => {
    let log: Log = {}
    for (let i = 0; i < 205; i++) log = saveDays(log, `decks:${i}`, `S${i}`, [])
    expect(Object.keys(log)).toHaveLength(200)
    expect(log['decks:0']).toBeUndefined()
    expect(log['decks:204']).toBeDefined()
  })
})

describe('duration', () => {
  it('says seconds, minutes, or hours and minutes', () => {
    expect([duration(45_000), duration(12 * 60_000), duration(65 * 60_000)]).toEqual(['45 s', '12 min', '1 h 05 min'])
  })
})

describe('toMarkdown', () => {
  it('lists each scope with its total and its days, newest first', () => {
    const log = saveDays({}, 'decks:1', 'Spanish', [{ day: '2026-12-01', count: 3, ms: 90_000 }, { day: '2026-12-02', count: 1, ms: 30_000 }])
    expect(toMarkdown(log)).toBe(
      '# Study time\n\n## Spanish\n\nTotal: 2 min\n\n| Day | Answers | Time |\n| --- | ---: | ---: |\n| 2026-12-02 | 1 | 30 s |\n| 2026-12-01 | 3 | 2 min |\n'
    )
  })

  it('says when nothing is saved', () => {
    expect(toMarkdown({})).toBe('# Study time\n\nNothing saved yet.\n')
  })
})
