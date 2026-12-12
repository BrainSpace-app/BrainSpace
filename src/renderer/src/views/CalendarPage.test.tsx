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
const dayCell = (iso: string): Element => host.querySelector(`[role="gridcell"][data-date="${iso}"]`)!
const button = (text: string, within: ParentNode = document): Element => [...within.querySelectorAll('button')].find((b) => b.textContent.trim() === text)!
const cellHas = (iso: string, title: string): boolean => dayCell(iso).textContent.includes(title)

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
  it('reviews a free study slot, saves it under the exam subject and undoes it', async () => {
    await render([
      { id: 'e', kind: 'exam', title: 'Algebra', date: '2026-12-18', time: '09:00', room: '', space: 'Uni/Math' },
      { id: 'l', kind: 'lecture', title: 'Lab', date: '2026-12-11', time: '10:00', minutes: 60, repeat: null, room: '', space: null }
    ])
    click(button('Plan study'))
    click(button('60 min'))
    click(button('Today11:00–12:00'))
    expect(saved).toHaveLength(2)
    click(button('Add', document.querySelector('[role="dialog"]')!))
    expect(saved[2]).toMatchObject({
      kind: 'block', title: 'Study for Algebra', date: '2026-12-11', time: '11:00', minutes: 60, space: 'Uni/Math', done: false
    })
    click(button('Week', host))
    expect(host.textContent).toContain('Study this week · 0 min of 1 h done')
    await act(async () => void (await runUndo()))
    expect(host.textContent).not.toContain('Study this week')
    expect(saved).toHaveLength(2)
  })

  it('offers a shorter session when the exam is less than 45 minutes away', async () => {
    await render([{ id: 'e', kind: 'exam', title: 'Algebra', date: '2026-12-11', time: '10:30', room: '', space: null }])
    click(button('Plan study'))
    expect(document.body.textContent).toContain('No free slot')
    click(button('25 min'))
    expect(document.body.textContent).toContain('10:00–10:25')
    expect(saved).toHaveLength(1)
  })

  it('searches each month by room, respects skipped weeks and completes work from the agenda', async () => {
    await render([
      { id: 'l', kind: 'lecture', title: 'Math', date: '2026-12-14', time: '10:00', minutes: 60, repeat: { until: '2027-01-04', skipped: ['2026-12-21'] }, room: 'Hall B', space: null },
      { id: 'd', kind: 'deadline', title: 'Essay', date: '2026-12-11', time: '18:00', done: false, space: null }
    ])
    click(button('Agenda', host))
    const list = host.querySelector('[aria-label="Monthly agenda"]')!
    click(list.querySelector('[aria-label="Deadline done"]')!)
    expect(saved[1]).toMatchObject({ done: true })
    type(list.querySelector('input')!, 'hall b')
    expect(list.textContent).not.toContain('Essay')
    expect(list.querySelectorAll('li')).toHaveLength(2)
    click(host.querySelector('[aria-label="Next month"]')!)
    expect(list.querySelectorAll('li')).toHaveLength(1)
    click(list.querySelector('header button')!)
    expect(host.querySelector('[aria-label="Day calendar"]')?.textContent).toContain('Math')
  })

  it('adds a weekly lecture on a day cell and shows it every week until its last one', async () => {
    await render([])
    click(dayCell('2026-12-14'))
    const dialog = document.querySelector('[role="dialog"]')!
    type(dialog.querySelector<HTMLInputElement>('input:not([type])')!, 'Analysis')
    click(dialog.querySelector('[aria-label="Last week"]')!)
    const popover = document.querySelector('[data-slot="popover-content"]')!
    click(popover.querySelector('[aria-label="Go to the Previous Month"]')!)
    click(popover.querySelector('[aria-label="Go to the Previous Month"]')!)
    const jan4 = [...popover.querySelectorAll('td:not([data-outside]) button')].find((b) => b.textContent.trim() === '4')!
    click(jan4)
    click(button('Add', dialog))
    expect(saved).toMatchObject([
      { kind: 'lecture', title: 'Analysis', date: '2026-12-14', time: '10:00', minutes: 90, repeat: { until: '2027-01-04', skipped: [] }, space: null }
    ])
    expect(['2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28'].map((d) => cellHas(d, 'Analysis'))).toEqual([false, true, true, true])
    click(host.querySelector('[aria-label="Next month"]')!)
    expect(['2027-01-04', '2027-01-11'].map((d) => cellHas(d, 'Analysis'))).toEqual([true, false])
  })

  it('shows exam and deadline countdowns, opens event details in a popover and ticks off deadlines', async () => {
    await render([
      { id: 'e', kind: 'exam', title: 'Algebra', date: '2026-12-18', time: '09:00', room: 'Audimax', space: 'Uni/Math' },
      { id: 'd', kind: 'deadline', title: 'Essay', date: '2026-12-11', time: '18:00', done: false, space: null }
    ])
    expect(host.textContent).toContain('Algebra in 7 days')
    expect(host.textContent).toContain('Essay due today')

    click(dayCell('2026-12-18').querySelector('[data-event-id="e"]')!)
    const examCard = document.querySelector('[data-slot="popover-content"]')!
    expect(examCard.textContent).toContain('Algebra')
    expect(examCard.textContent).toContain('Audimax')
    expect(examCard.textContent).toContain('Math')
    click(examCard.querySelector('[aria-label="Close"]')!)

    click(dayCell('2026-12-11').querySelector('[data-event-id="d"]')!)
    const deadlineCard = document.querySelector('[data-slot="popover-content"]')!
    click(deadlineCard.querySelector('[aria-label="Deadline done"]')!)
    expect(saved.find((e) => e.id === 'd')).toMatchObject({ done: true })
  })

  it('switches between Month, Week and Day views and jumps to a day when clicking its number', async () => {
    await render([
      { id: 'l', kind: 'lecture', title: 'Analysis', date: '2026-12-11', time: '10:00', minutes: 90, room: 'H1', repeat: null, space: 'Uni/Math' },
      { id: 'd', kind: 'deadline', title: 'Sheet 5', date: '2026-12-11', time: '23:59', done: false, space: null }
    ])
    click(button('Week', host))
    expect(host.querySelector('[aria-label="Week calendar"]')).not.toBeNull()
    expect(host.querySelector('[data-allday="2026-12-11"]')?.textContent).toContain('Sheet 5')
    expect(host.querySelector('[data-event-id="l"]')?.textContent).toContain('Analysis')

    click(button('Month', host))
    click(dayCell('2026-12-11').querySelector('button')!)
    expect(host.querySelector('[aria-label="Day calendar"]')).not.toBeNull()
    expect(host.querySelector('[data-event-id="l"]')?.textContent).toContain('Analysis')

    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w' })))
    expect(host.querySelector('[aria-label="Week calendar"]')).not.toBeNull()
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'm' })))
    expect(host.querySelector('[aria-label="Month calendar"]')).not.toBeNull()
  })

  it('asks whether to remove only one day or every week of a repeating event', async () => {
    await render([
      {
        id: 'l',
        kind: 'lecture',
        title: 'Analysis',
        date: '2026-12-14',
        time: '10:00',
        minutes: 90,
        room: 'H1',
        repeat: { until: '2026-12-28', skipped: [] },
        space: null
      }
    ])
    click(dayCell('2026-12-21').querySelector('[data-event-id="l"]')!)
    click(document.querySelector('[aria-label="Remove “Analysis”"]')!)
    click(button('Only this day'))
    expect(['2026-12-14', '2026-12-21', '2026-12-28'].map((d) => cellHas(d, 'Analysis'))).toEqual([true, false, true])
  })

  it('undoes an added, a changed and a deleted event', async () => {
    const exam: CalendarEvent = { id: 'e', kind: 'exam', title: 'Algebra', date: '2026-12-11', time: null, room: '', space: null }
    await render([exam])

    click(dayCell('2026-12-11').querySelector('[data-event-id="e"]')!)
    click(document.querySelector('[aria-label="Remove “Algebra”"]')!)
    expect(saved).toEqual([])
    expect(notify).toHaveBeenCalledWith('Deleted “Algebra”', 'ok', expect.any(Function))
    await act(async () => {
      await notify.mock.calls[0][2]?.()
    })
    expect(saved).toEqual([exam])

    click(dayCell('2026-12-11').querySelector('[data-event-id="e"]')!)
    click(document.querySelector('[aria-label="Edit “Algebra”"]')!)
    const dialog = document.querySelector('[role="dialog"]')!
    type(dialog.querySelector<HTMLInputElement>('input:not([type])')!, 'Linear Algebra')
    click(button('Save', dialog))
    expect(saved).toMatchObject([{ id: 'e', title: 'Linear Algebra' }])
    await act(async () => void (await runUndo()))
    expect(saved).toEqual([exam])

    click(button('Add', host))
    type(document.querySelector<HTMLInputElement>('[role="dialog"] input:not([type])')!, 'Analysis')
    click(button('Add', document.querySelector('[role="dialog"]')!))
    expect(saved).toHaveLength(2)
    await act(async () => void (await runUndo()))
    expect(saved).toEqual([exam])
  })
})
