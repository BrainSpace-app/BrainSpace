// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { CalendarEvent } from '../../../shared/calendar'
import { readSpaces } from '../../../shared/spaces'
import { loadSettings } from '../settings'
import { clearUndo, runUndo } from '../undo'
import type { Notify } from '../util'
import { CalendarPage } from './CalendarPage'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLElement
let saved: CalendarEvent[]
let notify: Mock<Notify>
const spaces = readSpaces({ 'Uni/Math': { color: 'mint', pattern: 'dots', groups: [] } })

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
  act(() => root.render(<CalendarPage spaces={spaces} notify={notify} />))
}

const click = (element: Element): void => act(() => (element as HTMLElement).click())
const type = (input: HTMLInputElement, value: string): void =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
const dayOfMonth = (n: number): Element => [...host.querySelectorAll('td:not([data-outside]) button')].find((b) => b.firstChild?.textContent === String(n))!
const button = (text: string, within: ParentNode = document): Element => [...within.querySelectorAll('button')].find((b) => b.textContent.trim() === text)!
const hasLecture = (n: number): boolean => dayOfMonth(n).getAttribute('aria-label')!.includes(', lecture: Analysis')
const rows = (): string[] => [...host.querySelectorAll('[aria-label="Plan of the day"] li')].map((li) => li.textContent)

beforeEach(() => {
  clearUndo()
  notify = vi.fn<Notify>()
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

describe('CalendarPage', () => {
  it('adds a weekly lecture that shows on every week until its last one', async () => {
    await render([])
    click(dayOfMonth(14))
    click(button('Add'))
    const dialog = document.querySelector('[role="dialog"]')!
    type(dialog.querySelector<HTMLInputElement>('input:not([type])')!, 'Analysis')
    const [, lastWeek] = dialog.querySelectorAll<HTMLInputElement>('input[type="date"]')
    type(lastWeek, '2027-01-04')
    click(button('Add', dialog))
    expect(saved).toMatchObject([{ kind: 'lecture', title: 'Analysis', date: '2026-12-14', time: '10:00', minutes: 90, repeat: { until: '2027-01-04', skipped: [] }, space: null }])
    expect([7, 14, 21, 28].map(hasLecture)).toEqual([false, true, true, true])
    expect(rows()).toEqual(['10:00–11:30 · Analysis'])
    click(host.querySelector('[aria-label="Go to the Next Month"]')!)
    expect([4, 11].map(hasLecture)).toEqual([true, false])
  })

  it('names the subject of an event, and counts down to the next exam and deadline of all of them', async () => {
    await render([
      { id: 'e', kind: 'exam', title: 'Algebra', date: '2026-12-18', time: '09:00', room: 'Audimax', space: 'Uni/Math' },
      { id: 'd', kind: 'deadline', title: 'Essay', date: '2026-12-11', time: '18:00', done: false, space: null }
    ])
    expect(host.querySelector('.dash-title')!.textContent).toContain('Algebra in 7 days')
    expect(host.querySelector('.dash-title')!.textContent).toContain('Essay due today')
    expect(rows()).toEqual(['due 18:00 · Essay'])
    click(dayOfMonth(18))
    expect(rows()).toEqual(['09:00 · Algebra · AudimaxMath'])
  })

  it('undoes an added, a changed and a deleted event', async () => {
    const exam: CalendarEvent = { id: 'e', kind: 'exam', title: 'Algebra', date: '2026-12-11', time: null, room: '', space: null }
    await render([exam])
    click(host.querySelector('[aria-label="Remove “Algebra”"]')!)
    expect(saved).toEqual([])
    expect(notify).toHaveBeenCalledWith('Deleted “Algebra”', 'ok', expect.any(Function))
    await act(async () => {
      await notify.mock.calls[0][2]?.()
    })
    expect(saved).toEqual([exam])
    click(host.querySelector('[aria-label="Edit “Algebra”"]')!)
    const dialog = document.querySelector('[role="dialog"]')!
    type(dialog.querySelector<HTMLInputElement>('input:not([type])')!, 'Linear Algebra')
    click(button('Save', dialog))
    expect(saved).toMatchObject([{ id: 'e', title: 'Linear Algebra' }])
    await act(async () => void (await runUndo()))
    expect(saved).toEqual([exam])
    click(button('Add'))
    type(document.querySelector<HTMLInputElement>('[role="dialog"] input:not([type])')!, 'Analysis')
    click(button('Add', document.querySelector('[role="dialog"]')!))
    expect(saved).toHaveLength(2)
    await act(async () => void (await runUndo()))
    expect(saved).toEqual([exam])
  })
})
