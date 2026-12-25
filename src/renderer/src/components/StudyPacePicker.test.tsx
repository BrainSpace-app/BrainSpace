// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { FolderOptions } from '../../../shared/api'
import { StudyPacePicker, type ExamGoal } from './StudyPacePicker'

let root: Root
let host: HTMLElement
let value: FolderOptions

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

function Harness({ start, newCards, exam }: { start: FolderOptions; newCards?: number; exam?: ExamGoal }) {
  const [options, setOptions] = useState(start)
  value = options
  return <StudyPacePicker value={options} onChange={setOptions} newCards={newCards} exam={exam} />
}

const show = (start: FolderOptions, more: { newCards?: number; exam?: ExamGoal } = {}): void => act(() => root.render(<Harness start={start} {...more} />))
const card = (name: string): HTMLButtonElement | undefined => [...host.querySelectorAll<HTMLButtonElement>('[aria-pressed]')].find((b) => b.querySelector('strong')?.textContent === name)
const press = (label: string): void => act(() => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click())
const chosen = (): string[] => [...host.querySelectorAll('[aria-pressed="true"] strong')].map((s) => s.textContent)

it('changes the preset step by step into an own pace, and never below zero', () => {
  show({ newPerDay: 5, reviewsPerDay: 50 })
  expect(chosen()).toEqual(['Gentle'])
  press('More: Max reviews per day')
  expect(value).toEqual({ newPerDay: 5, reviewsPerDay: 60 })
  expect(chosen()).toEqual([])
  press('Fewer: New cards per day')
  expect(value.newPerDay).toBe(0)
  expect(host.querySelector<HTMLButtonElement>('button[aria-label="Fewer: New cards per day"]')!.disabled).toBe(true)
})

it('has nothing to add to a day without a limit', () => {
  show({ newPerDay: null, reviewsPerDay: 100 })
  expect(host.querySelector<HTMLButtonElement>('button[aria-label="More: New cards per day"]')!.disabled).toBe(true)
  expect(host.querySelector<HTMLButtonElement>('button[aria-label="More: Max reviews per day"]')!.disabled).toBe(false)
})

it('says when a pace makes sense, how long it takes a day and when every new card is started', () => {
  show({ newPerDay: 10, reviewsPerDay: 100 }, { newCards: 59 })
  expect(host.textContent).toContain('Good for a whole semester.')
  expect(host.textContent).toContain('About 15 min a day. All 59 new cards are started in 6 days.')
})

it('offers the pace that is in time for the exam, only when there is one', () => {
  show({ newPerDay: null, reviewsPerDay: null })
  expect(card('On time for the exam')).toBeUndefined()
  act(() => root.unmount())
  root = createRoot(host)
  show({ newPerDay: null, reviewsPerDay: null }, { exam: { title: 'Algebra', daysLeft: 28, newPerDay: 3 } })
  act(() => card('On time for the exam')!.click())
  expect(value).toEqual({ newPerDay: 3, reviewsPerDay: null })
  expect(chosen()).toEqual(['On time for the exam'])
})
