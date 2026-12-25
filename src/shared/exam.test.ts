import { describe, expect, it } from 'vitest'
import type { CalendarEvent } from './calendar'
import { examCountdown, examsToChoose, examToAdd, foldersAround, limitShortfall, linkJoinedExams, shownExam, unlinkExams, withOwnExamDate, type ExamDeck, type ExamModule } from './exam'
import { newModule, readSpaces, type Space } from './spaces'

const deck = (id: number, newCards: number, newPerDay: number, more: Partial<ExamDeck> = {}): ExamDeck => ({
  id,
  folder: 'Uni/Math',
  newCards,
  counts: { new: Math.min(newCards, newPerDay), learning: 0, review: 0 },
  newPerDay,
  reviewsPerDay: 200,
  ...more
})

describe('examCountdown', () => {
  it('counts today as a study day and the exam day not', () => {
    expect(examCountdown('2026-12-24', '2026-12-25', 7)).toEqual({ state: 'ahead', daysLeft: 1, newPerDay: 7 })
    expect(examCountdown('2026-12-24', '2027-01-03', 91)).toEqual({ state: 'ahead', daysLeft: 10, newPerDay: 10 })
  })

  it('counts calendar days across the changes to and from summer time, and a leap day', () => {
    expect(examCountdown('2027-03-27', '2027-03-29', 0)).toMatchObject({ daysLeft: 2 })
    expect(examCountdown('2027-10-30', '2027-11-01', 0)).toMatchObject({ daysLeft: 2 })
    expect(examCountdown('2028-02-28', '2028-03-01', 0)).toMatchObject({ daysLeft: 2 })
  })

  it('knows the exam day, a past exam and that nothing is left to start', () => {
    expect(examCountdown('2026-12-24', '2026-12-24', 5)).toEqual({ state: 'today' })
    expect(examCountdown('2026-12-24', '2026-12-21', 5)).toEqual({ state: 'past', daysAgo: 3 })
    expect(examCountdown('2026-12-24', '2026-12-30', 0)).toMatchObject({ newPerDay: 0 })
  })
})

describe('limitShortfall', () => {
  it('is nothing when the limits leave room for every new card', () => {
    expect(limitShortfall([deck(1, 100, 10)], {}, {}, 10)).toBeNull()
    expect(limitShortfall([], {}, {}, 10)).toBeNull()
  })

  it('names the deck whose own limit is too low, though the limits together look high enough', () => {
    expect(limitShortfall([deck(1, 5, 50), deck(2, 100, 5)], {}, {}, 10)).toEqual({ startable: 55, perDay: 5, decks: [2], folders: [] })
  })

  it('names the folder whose limit is too low, also one around the space', () => {
    const limits = { Uni: { newPerDay: 4, reviewsPerDay: null } }
    expect(limitShortfall([deck(1, 100, 20)], limits, { Uni: { new: 4, review: null } }, 10)).toEqual({ startable: 40, perDay: 4, decks: [], folders: ['Uni'] })
  })

  it('takes a review limit into account, which new cards use up too', () => {
    expect(limitShortfall([deck(1, 100, 20, { reviewsPerDay: 5, counts: { new: 5, learning: 0, review: 0 } })], {}, {}, 10)).toMatchObject({ startable: 50, decks: [1] })
    expect(limitShortfall([deck(1, 100, 20)], { 'Uni/Math': { newPerDay: null, reviewsPerDay: 3 } }, { 'Uni/Math': { new: null, review: 3 } }, 10)).toMatchObject({ startable: 30, folders: ['Uni/Math'] })
  })

  it('counts only what is left of today', () => {
    const used = { counts: { new: 0, learning: 0, review: 0 } }
    expect(limitShortfall([deck(1, 90, 10, used)], {}, {}, 10)).toBeNull()
    expect(limitShortfall([deck(1, 10, 20, used)], {}, {}, 1)).toEqual({ startable: 0, perDay: 0, decks: [1], folders: [] })
    expect(limitShortfall([deck(1, 10, 20)], { Uni: { newPerDay: 20, reviewsPerDay: null } }, { Uni: { new: 0, review: null } }, 1)).toMatchObject({ startable: 0, decks: [], folders: ['Uni'] })
  })
})

it('lists every folder around the decks once', () => {
  expect(foldersAround(['Uni/Math', 'Uni/Stats', null, undefined])).toEqual(['Uni', 'Uni/Math', 'Uni/Stats'])
})

describe('the stored widget', () => {
  const read = (module: object) => readSpaces({ Math: { groups: [{ id: 'g', modules: [{ id: 'm', ...module }] }] } }).Math.groups[0].modules

  it('starts at half the width and reads back as it was', () => {
    const made = newModule({ kind: 'exam', title: 'Analysis', date: '2027-02-10' })
    expect(made.w).toBe(2)
    expect(read(made)).toEqual([made])
  })

  it('stays without its date when the date is broken', () => {
    for (const date of ['2027-02-30', 'soon', 5, undefined, null]) expect(read({ kind: 'exam', title: 4, date })).toEqual([{ kind: 'exam', title: '', date: null, id: 'm', w: 2, collapsed: false }])
  })
})

describe('the exam of the calendar', () => {
  const today = '2026-12-24'
  const event = (id: string, date: string, space: string | null = 'Math'): CalendarEvent => ({ id, kind: 'exam', title: id, date, time: null, room: '', space })
  const module = (more: Partial<ExamModule> = {}): ExamModule => ({ id: 'm', kind: 'exam', title: 'Mine', date: null, w: 2, collapsed: false, ...more })
  const shown = (m: ExamModule, events: CalendarEvent[]) => {
    const found = shownExam(m, 'Math', events, today)
    return found && [found.event.id, found.event.date, found.inCalendar]
  }

  it('is the chosen one, else its own, else the next of the space', () => {
    const events = [event('next', '2027-01-01'), event('exam-m', '2027-02-01'), event('chosen', '2027-03-01', null)]
    expect(shown(module({ eventId: 'chosen' }), events)).toEqual(['chosen', '2027-03-01', true])
    expect(shown(module(), events)).toEqual(['exam-m', '2027-02-01', true])
    expect(shown(module(), events.slice(0, 1))).toEqual(['next', '2027-01-01', true])
    expect(shown(module(), [event('past', '2026-12-01'), event('else', '2027-01-01', 'Mathematics')])).toBeNull()
  })

  it('keeps a stored date that is not in the calendar, and joins an exam of that day', () => {
    expect(shown(module({ date: '2027-01-05' }), [event('next', '2027-01-01')])).toEqual(['exam-m', '2027-01-05', false])
    expect(shown(module({ date: '2027-01-05' }), [event('same', '2027-01-05')])).toEqual(['same', '2027-01-05', true])
  })

  it('does not take the own-id exam of another space, and does not overwrite it', () => {
    const elsewhere = [event('exam-m', '2027-02-01', 'Stats')]
    expect(shown(module(), elsewhere)).toBeNull()
    expect(shown(module({ date: '2027-01-05' }), elsewhere)).toEqual(['exam-m', '2027-01-05', false])
    expect(examToAdd(module(), '2027-01-05', 'Math', elsewhere).id).toBe('exam-m@Math')
    expect(examToAdd(module(), '2027-01-05', 'Math', [event('exam-m', '2027-02-01')]).id).toBe('exam-m')
    expect(examToAdd(module(), '2027-01-05', 'Math', []).id).toBe('exam-m')
  })

  it('gets an id of its own when an exam of the space has the next one', () => {
    const taken = [event('exam-m', '2027-02-01', 'Stats'), event('exam-m@Math', '2026-01-01')]
    expect(examToAdd(module(), '2027-01-05', 'Math', taken).id).toBe('exam-m@Math~2')
  })

  it('is linked to the countdowns that only had its day, and unlinked again', () => {
    const page = (m: ExamModule): Space => ({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: '', collapsed: false, modules: [m] }] })
    const spaces = { Math: page(module({ date: '2027-01-05' })), Stats: page(module({ id: 's', date: '2027-01-05' })), Bio: page(module({ id: 'b' })) }
    const { spaces: linked, links } = linkJoinedExams(spaces, [event('same', '2027-01-05')])
    expect(linked).toEqual({ ...spaces, Math: page(module({ eventId: 'same' })) })
    expect(unlinkExams(linked, links)).toEqual(spaces)
    expect(linkJoinedExams(linked, [event('same', '2027-01-08')]).spaces).toBe(linked)
  })

  it('is not an event that became something else', () => {
    const lecture: CalendarEvent = { id: 'exam-m', kind: 'other', title: '', date: '2027-01-01', time: null, minutes: null, room: '', space: 'Math', repeat: null }
    expect(shown(module({ eventId: 'exam-m' }), [lecture])).toBeNull()
  })

  it('goes along with a shared space without the link', () => {
    expect(withOwnExamDate(module({ eventId: 'chosen' }), 'Math', [event('chosen', '2027-03-01')], today)).toEqual(module({ title: 'chosen', date: '2027-03-01' }))
  })

  it('offers the coming exams of the space in order', () => {
    expect(examsToChoose('Math', [event('b', '2027-02-01'), event('a', '2027-01-01'), event('past', '2026-01-01'), event('x', '2027-01-01', null)], today).map((e) => e.id)).toEqual(['a', 'b'])
  })
})
