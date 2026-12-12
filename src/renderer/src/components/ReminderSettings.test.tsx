// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { REMINDER_SETTING } from '../../../shared/reminders'
import { loadSettings } from '../settings'
import { ReminderSettings } from './ReminderSettings'

let root: Root
let host: HTMLElement
let api: Record<string, ReturnType<typeof vi.fn>>

const flush = (): Promise<void> => act(async () => {
  await Promise.resolve()
  await Promise.resolve()
})
const timeInput = (): HTMLInputElement | null => host.querySelector<HTMLInputElement>('input[type="time"]')
const typeTime = async (value: string): Promise<void> => {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(timeInput(), value)
    timeInput()!.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await flush()
}

async function render(stored: Record<string, unknown>): Promise<void> {
  api = {
    settings: vi.fn(() => Promise.resolve(stored)),
    setSetting: vi.fn(() => Promise.resolve()),
    testReminder: vi.fn(() => Promise.resolve()),
    confirmReminder: vi.fn(() => Promise.resolve())
  }
  ;(window as unknown as { api: unknown }).api = api
  await loadSettings()
  act(() => root.render(<ReminderSettings notify={() => {}} />))
  await flush()
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

describe('ReminderSettings', () => {
  it('is off at first, and switching it on saves it and shows its time', async () => {
    await render({})
    expect(timeInput()).toBeNull()
    act(() => host.querySelector<HTMLButtonElement>('[role="switch"]')!.click())
    await flush()
    expect(api.setSetting).toHaveBeenCalledWith(REMINDER_SETTING, { enabled: true, time: '18:00' })
    expect(timeInput()?.value).toBe('18:00')
    expect(api.confirmReminder).toHaveBeenCalledWith('18:00')
  })

  it('saves a new time, and ignores a time being typed', async () => {
    await render({ [REMINDER_SETTING]: { enabled: true, time: '18:00' } })
    await typeTime('')
    expect(api.setSetting).not.toHaveBeenCalled()
    await typeTime('07:30')
    expect(api.setSetting).toHaveBeenCalledWith(REMINDER_SETTING, { enabled: true, time: '07:30' })
  })

  it('sends a test notification', async () => {
    await render({ [REMINDER_SETTING]: { enabled: true, time: '18:00' } })
    act(() => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Send a test notification')!.click())
    await flush()
    expect(api.testReminder).toHaveBeenCalled()
  })
})
