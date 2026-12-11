// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CalendarEvent } from '../../../shared/calendar'
import { SpaceCalendar } from './SpaceCalendar'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLElement
let saved: CalendarEvent[]

function Harness({ initial }: { initial: CalendarEvent[] }) {
  const [events, setEvents] = useState(initial)
  return (
    <SpaceCalendar
      events={events}
      onChange={(next) => {
        saved = next
        setEvents(next)
      }}
    />
  )
}

const render = (events: CalendarEvent[] = []): void => act(() => root.render(<Harness initial={events} />))
const click = (element: Element): void => act(() => (element as HTMLElement).click())
const type = (label: string, value: string): void => {
  const input = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const dayOfMonth = (n: number): Element =>
  [...host.querySelectorAll('td:not([data-outside]) button')].find((b) => b.textContent === String(n))!
const button = (text: string): Element => [...host.querySelectorAll('button')].find((b) => b.textContent === text)!
const countdown = (): string => host.querySelector('p')!.textContent
const agenda = (): string => host.querySelector('[aria-label="Plan of the day"] ul')!.textContent

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 11, 10))
  saved = []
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
  it('shows an exam added on a day in that day’s plan, and counts down to it', () => {
    render()
    expect(countdown()).toBe('No exam ahead')
    click(dayOfMonth(23))
    click(button('Exam'))
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Time"]')!.value).toBe('')
    type('Title', 'Linear Algebra')
    click(button('Add'))
    expect(agenda()).toContain('Linear Algebra')
    expect(countdown()).toBe('Linear Algebra in 12 days')
    expect(saved).toMatchObject([{ kind: 'exam', title: 'Linear Algebra', date: '2026-12-23', time: null }])
    expect(dayOfMonth(23).closest('td')!.className).toMatch(/examDay/)
  })

  it('starts a study block at 9 again after the form was switched to an exam', () => {
    render()
    click(button('Exam'))
    click(button('Study block'))
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Time"]')!.value).toBe('09:00')
  })

  it('lists a day with its exams first and its blocks as time boxes that tick off', () => {
    render([
      { id: 'b', kind: 'block', title: 'Chapter 3', date: '2026-12-11', time: '09:00', minutes: 90, done: false },
      { id: 'e', kind: 'exam', title: 'Oral', date: '2026-12-11', time: '14:00' },
      { id: 'u', kind: 'block', title: '', date: '2026-12-11', time: '18:00', minutes: 25, done: false }
    ])
    expect(countdown()).toBe('Oral today')
    expect(dayOfMonth(11).getAttribute('aria-label')).toMatch(/, exam: Oral, 2 study blocks$/)
    expect(dayOfMonth(12).getAttribute('aria-label')).toMatch(/2026$/)
    expect(host.querySelector('[aria-label="Plan of the day"] > h3')!.textContent).toContain('1 h 55 min planned')
    expect([...host.querySelectorAll('[aria-label="Plan of the day"] li')].map((li) => li.textContent)).toEqual(['14:00 · Oral', '09:00–10:30 · Chapter 3', '18:00–18:25 · Study'])
    click(host.querySelector('[aria-label="Plan of the day"] [role="checkbox"]')!)
    expect(saved.find((e) => e.id === 'b')).toMatchObject({ done: true })
    click(host.querySelector('[aria-label="Remove “Oral”"]')!)
    click(host.querySelector('[aria-label="Remove “Study”"]')!)
    expect(saved.map((e) => e.id)).toEqual(['b'])
    expect(countdown()).toBe('No exam ahead')
  })
})
