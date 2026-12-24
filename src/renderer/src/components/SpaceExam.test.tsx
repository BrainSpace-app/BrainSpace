// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DeckInfo } from '../../../shared/api'
import type { CalendarEvent } from '../../../shared/calendar'
import type { SpaceModule } from '../../../shared/spaces'
import { loadSettings } from '../settings'
import { SpaceExam } from './SpaceExam'
import type { SpaceLook } from './SpaceExamScene'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const deck = (fresh: number, more: Partial<DeckInfo> = {}): DeckInfo => ({
  id: 1,
  name: 'Algebra',
  parentId: null,
  folderPath: 'Uni/Math',
  path: 'Algebra',
  depth: 0,
  showQuestionWithAnswer: true,
  icon: null,
  cover: null,
  description: '',
  dashboard: null,
  progress: { new: fresh, learning: 0, young: 4, mature: 0, suspended: 6 },
  counts: { new: Math.min(fresh, 20), learning: 0, review: 3 },
  total: fresh + 10,
  ...more
})

let root: Root
let host: HTMLElement
let folderNew: number | null
let calendar: CalendarEvent[]
let look: SpaceLook
const onChange = vi.fn()
const onLimitsChanged = vi.fn()
const setFolderOptions = vi.fn(() => Promise.resolve())

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))
async function render(date: string | null, decks: DeckInfo[] = [deck(100)], title = 'Analysis', more: { eventId?: string } = {}): Promise<void> {
  const module = { id: 'm', kind: 'exam', title, date, w: 2, collapsed: false, ...more } as Extract<SpaceModule, { kind: 'exam' }>
  act(() =>
    root.render(
      <SpaceExam module={module} space="Uni/Math" look={look} decks={decks} allDecks={decks} version={0} notify={() => {}} onChange={onChange} onLimitsChanged={onLimitsChanged} onDeleteDeck={() => {}} />
    )
  )
  await settle()
}
const button = (text: string): HTMLButtonElement | undefined => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === text)
const click = async (text: string): Promise<void> => {
  act(() => button(text)!.click())
  await settle()
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 24, 10))
  vi.clearAllMocks()
  folderNew = null
  calendar = []
  look = { color: 'sky', pattern: 'dots', playful: true }
  window.api = {
    settings: () => Promise.resolve({ calendar: [] }),
    setSetting: vi.fn((_key: string, value: unknown) => {
      calendar = value as CalendarEvent[]
      return Promise.resolve()
    }),
    getDeckOptions: () => Promise.resolve({ newPerDay: 20, reviewsPerDay: 200, learnSteps: [], relearnSteps: [] }),
    getFolderOptions: (path: string) => Promise.resolve({ newPerDay: path === 'Uni/Math' ? folderNew : null, reviewsPerDay: null }),
    setFolderOptions
  } as unknown as typeof window.api
  await loadSettings()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
})

it('asks for the exam first, and saves the name once and not with every key', async () => {
  await render(null, [deck(100)], '')
  expect(host.textContent).toContain('Enter the date of your exam')
  expect(button('Pick a date')).toBeDefined()
  const input = host.querySelector('input')!
  act(() => {
    input.focus()
    for (const value of ['A', 'An', 'Ana']) {
      input.value = value
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
  })
  expect(onChange).not.toHaveBeenCalled()
  act(() => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  expect(onChange.mock.calls).toEqual([[{ title: 'Ana' }]])
})

it('puts the picked day into the calendar and counts down to it', async () => {
  await render(null)
  await click('Pick a date')
  act(() => [...document.querySelectorAll<HTMLButtonElement>('td:not([data-outside]) button')].find((b) => b.firstChild?.textContent === '31')!.click())
  expect(calendar).toEqual([{ id: 'exam-m', kind: 'exam', title: 'Analysis', date: '2026-12-31', time: null, room: '', space: 'Uni/Math' }])
  expect(onChange).not.toHaveBeenCalled()
  expect(host.textContent).toContain('7 days left')
  expect(host.querySelector('[aria-label="In the calendar"]')).not.toBeNull()
})

it('shows the days left, the new cards a day and what is due today, without a warning when the limits suffice', async () => {
  await render('2027-01-03')
  expect(host.textContent).toContain('10 days left')
  expect(host.textContent).toContain('10 new cards a day')
  expect(host.textContent).toContain('all 100 new cards')
  expect(host.textContent).toContain('3 to repeat today')
  expect(host.textContent).not.toContain('too low')
})

it('says that the limit of the folder is too low, and changes it only in its dialog', async () => {
  folderNew = 5
  await render('2027-01-03')
  expect(host.textContent).toContain('start only 65 of the 100 new cards before the exam, about 6 a day')
  expect(setFolderOptions).not.toHaveBeenCalled()
  await click('Daily limits of Math')
  expect(document.querySelector('.modal')?.textContent).toContain('Daily limits of Math')
  await click('Save')
  expect(setFolderOptions).toHaveBeenCalledWith('Uni/Math', { newPerDay: 5, reviewsPerDay: null })
  expect(onLimitsChanged).toHaveBeenCalledOnce()
})

it('points at the options of the deck when its own limit is too low', async () => {
  await render('2026-12-26')
  expect(host.textContent).toContain('start only 40 of the 100 new cards')
  await click('Options of Algebra')
  expect(document.querySelector('.modal')?.textContent).toContain('Deck options')
})

it('knows the exam day, a past exam, no new cards, no cards and no decks', async () => {
  await render('2026-12-24')
  expect(host.textContent).toContain('Exam today')
  expect(host.textContent).not.toContain('a day')
  await render('2026-12-23')
  expect(host.textContent).toContain('The exam was yesterday')
  await click('New exam…')
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('New event')
  await click('Cancel')
  await render('2026-12-30', [deck(0)])
  expect(host.textContent).toContain('No new cards left to start')
  await render('2026-12-30', [deck(0, { total: 0 })])
  expect(host.textContent).toContain('have no cards yet')
  await render('2026-12-30', [])
  expect(host.textContent).toContain('This space has no decks yet')
})

const exam = (id: string, date: string, more: Partial<Extract<CalendarEvent, { kind: 'exam' }>> = {}): CalendarEvent => ({ id, kind: 'exam', title: id, date, time: null, room: '', space: 'Uni/Math', ...more })

async function withCalendar(events: CalendarEvent[]): Promise<void> {
  window.api.settings = () => Promise.resolve({ calendar: events })
  await loadSettings()
}

it('takes a date it had on its own into the calendar', async () => {
  await render('2027-01-03')
  await click('Add to calendar')
  expect(calendar).toEqual([exam('exam-m', '2027-01-03', { title: 'Analysis' })])
  expect(host.querySelector('[aria-label="In the calendar"]')).not.toBeNull()
})

it('does not take over the exam of another space with the same widget id, and links its own', async () => {
  const other = exam('exam-m', '2027-05-05', { space: 'Uni/Stats' })
  await withCalendar([other])
  await render('2027-01-03')
  expect(host.textContent).toContain('Add to calendar')
  await click('Add to calendar')
  expect(calendar).toEqual([other, exam('exam-m@Uni/Math', '2027-01-03', { title: 'Analysis' })])
  expect(onChange).toHaveBeenCalledWith({ eventId: 'exam-m@Uni/Math' })
})

it('keeps a date it had on its own in the calendar when a new exam is made', async () => {
  await render('2026-12-23')
  await click('New exam…')
  await click('Add')
  expect(calendar.map((e) => e.date)).toContain('2026-12-23')
  expect(calendar).toHaveLength(2)
  expect(onChange).toHaveBeenLastCalledWith({ eventId: calendar.find((e) => e.date !== '2026-12-23')!.id })
})

it('shows the next exam of its space by itself, with time and room, and not one of another space', async () => {
  await withCalendar([exam('Other', '2026-12-26', { space: 'Uni/Stats' }), exam('Later', '2027-02-01'), exam('Next', '2027-01-03', { time: '09:00', room: 'Audimax' })])
  await render(null)
  expect(host.textContent).toContain('10 days left')
  expect(host.textContent).toContain('09:00 · Audimax')
  expect(host.querySelector('input')).toBeNull()
})

it('shows the exam it was given, and falls back to the next one when that is deleted', async () => {
  await withCalendar([exam('Later', '2027-02-02'), exam('Next', '2027-01-03')])
  await render(null, undefined, '', { eventId: 'Later' })
  expect(host.textContent).toContain('40 days left')
  await render(null, undefined, '', { eventId: 'Gone' })
  expect(host.textContent).toContain('10 days left')
})

it('changes the exam in the calendar itself', async () => {
  await withCalendar([exam('Next', '2027-01-03', { time: '09:00' })])
  await render(null)
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="Change the exam"]')!.click())
  await settle()
  const room = [...document.querySelectorAll<HTMLInputElement>('[role="dialog"] input')].at(-1)!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(room, 'Hall 1')
    room.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await click('Save')
  expect(calendar).toEqual([exam('Next', '2027-01-03', { time: '09:00', room: 'Hall 1' })])
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  expect(onChange).not.toHaveBeenCalled()
})

it('takes its look from the space, and stays calm when playing is off', async () => {
  look = { color: 'lilac', pattern: 'grid', playful: true }
  await render('2027-01-03')
  expect(host.querySelector('[class*="color-lilac"][class*="pattern-grid"]')).not.toBeNull()
  expect(host.querySelector('.lucide-rocket')).not.toBeNull()
  expect(host.textContent).toContain('Keep it rolling!')
  look = { ...look, color: 'mint', playful: false }
  await render('2027-01-03')
  expect(host.querySelector('.lucide-rocket, .lucide-turtle')).toBeNull()
  expect(host.textContent).not.toContain('Keep it rolling!')
})

it('moves along the way with the cards that were started, and arrives only with all of them', async () => {
  const bar = () => host.querySelector('[role="progressbar"]')!
  await render('2027-01-03')
  expect(bar().getAttribute('aria-valuetext')).toBe('4 of 104 cards started')
  expect(host.querySelector('.lucide-plane')).not.toBeNull()
  await render('2027-01-03', [deck(0)])
  expect(bar().getAttribute('aria-valuetext')).toBe('4 of 4 cards started')
  expect(host.querySelector('.lucide-plane')).toBeNull()
})
