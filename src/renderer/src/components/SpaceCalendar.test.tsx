// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CalendarEvent } from '../../../shared/calendar'
import { loadSettings } from '../settings'
import { SpaceCalendar } from './SpaceCalendar'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLElement
let saved: CalendarEvent[]

async function render(calendar: CalendarEvent[]): Promise<void> {
  saved = calendar
  window.api = {
    settings: () => Promise.resolve({ calendar }),
    setSetting: vi.fn((key: string, value: unknown) => {
      if (key === 'calendar') saved = value as CalendarEvent[]
      return Promise.resolve()
    })
  } as unknown as typeof window.api
  await loadSettings()
  act(() => root.render(<SpaceCalendar space="Uni/Math" notify={() => {}} />))
}

const click = (element: Element): void => act(() => (element as HTMLElement).click())
const type = (input: HTMLInputElement, value: string): void =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
const dayOfMonth = (n: number): Element => [...host.querySelectorAll('td:not([data-outside]) button')].find((b) => b.firstChild?.textContent === String(n))!
const button = (text: string, within: ParentNode = document): Element => [...within.querySelectorAll('button')].find((b) => b.textContent.trim() === text)!
const rows = (): string[] => [...host.querySelectorAll('[aria-label="Plan of the day"] li')].map((li) => li.textContent)
const next = (): string => host.querySelector('p')!.textContent

const exam = (id: string, date: string, space: string | null): CalendarEvent => ({ id, kind: 'exam', title: id, date, time: null, room: '', space })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 11, 10))
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
})

describe('SpaceCalendar', () => {
  it('shows only the events of its space, and counts down to its own next exam', async () => {
    await render([exam('Statistics', '2026-12-15', 'Uni/Stats'), exam('Analysis', '2026-12-23', 'Uni/Math')])
    expect(next()).toBe('Analysis in 12 days')
    click(dayOfMonth(15))
    expect(rows()).toEqual([])
  })

  it('adds an exam on the chosen day to its space, and shows it and its countdown', async () => {
    await render([])
    expect(next()).toBe('No exam ahead')
    click(dayOfMonth(23))
    click(button('Add to this day'))
    const dialog = document.querySelector('[role="dialog"]')!
    click(button('Exam', dialog))
    type(dialog.querySelector<HTMLInputElement>('input:not([type])')!, 'Linear Algebra')
    click(button('Add', dialog))
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(rows()).toEqual(['Linear Algebra'])
    expect(next()).toBe('Linear Algebra in 12 days')
    expect(saved).toMatchObject([{ kind: 'exam', title: 'Linear Algebra', date: '2026-12-23', time: null, space: 'Uni/Math' }])
    expect(dayOfMonth(23).getAttribute('aria-label')).toMatch(/, exam: Linear Algebra$/)
  })

  it('lists a day by time, with blocks and deadlines that tick off', async () => {
    await render([
      { id: 'b', kind: 'block', title: 'Chapter 3', date: '2026-12-11', time: '09:00', minutes: 90, done: false, space: 'Uni/Math' },
      { id: 'd', kind: 'deadline', title: 'Sheet 5', date: '2026-12-11', time: '23:59', done: false, space: 'Uni/Math' },
      { id: 'l', kind: 'lecture', title: 'Analysis', date: '2026-12-04', time: '10:00', minutes: 90, room: 'H1', repeat: { until: '2027-02-05', skipped: [] }, space: 'Uni/Math' }
    ])
    expect(rows()).toEqual(['09:00–10:30 · Chapter 3', '10:00–11:30 · Analysis · H1', 'due 23:59 · Sheet 5'])
    click(host.querySelector('[aria-label="Deadline done"]')!)
    expect(saved.find((e) => e.id === 'd')).toMatchObject({ done: true })
    expect(next()).toBe('No exam ahead')
  })
})
