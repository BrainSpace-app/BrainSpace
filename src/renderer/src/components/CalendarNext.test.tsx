// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import type { EventOf } from '../../../shared/calendar'
import { CalendarNext } from './CalendarNext'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('opens an overdue day and keeps the next unfinished deadline visible', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const today = '2026-12-14'
  const deadline = (title: string, time: string): EventOf<'deadline'> => ({
    id: title, title, time, kind: 'deadline', date: today, done: false, space: null
  })
  const events = [
    { ...deadline('Essay', '23:59'), date: '2026-12-13' },
    { ...deadline('Homework', '08:00'), done: true },
    deadline('Lab', '09:59'),
    deadline('Project', '10:00')
  ]
  const open = vi.fn()
  try {
    act(() => root.render(<CalendarNext events={events} today={today} now={new Date(2026, 11, 14, 10)} onOpenDay={open} />))
    expect(host.textContent).toContain('Project due today')
    expect(host.textContent).toContain('2 overdue')
    act(() => host.querySelector('button')!.click())
    const dialog = document.querySelector('[role="dialog"]')!
    expect(dialog.textContent).toContain('Lab')
    expect(dialog.textContent).not.toContain('Homework')
    const essay = [...dialog.querySelectorAll('button')].find((button) => button.textContent.includes('Essay'))!
    act(() => essay.click())
    expect(open).toHaveBeenCalledWith('2026-12-13')
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  } finally {
    act(() => root.unmount())
    host.remove()
  }
})
