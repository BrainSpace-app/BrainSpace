// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BrainSpaceApi, CardRecord } from '../../../shared/api'
import { SameFrontNote } from './SameFrontNote'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLElement
let root: Root
const sameFront = vi.fn((front: string) => Promise.resolve(front === 'cell' ? ({ id: 7, front: 'Cell', back: 'the smallest unit' } as CardRecord) : null))

beforeEach(() => {
  vi.useFakeTimers()
  sameFront.mockClear()
  window.api = { sameFront } as unknown as BrainSpaceApi
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
})

const show = (front: string): void => act(() => root.render(<SameFrontNote front={front} deckId={1} exceptId={3} />))
const wait = (): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(300)))

it('looks once typing pauses, shows the card on request, and goes away with the match', async () => {
  show('ce')
  show('cell')
  await wait()
  expect(sameFront).toHaveBeenCalledExactlyOnceWith('cell', 1, 3)
  expect(host.querySelector('[role="status"]')!.textContent).toContain('already has a card with this front')
  expect(host.textContent).not.toContain('the smallest unit')
  act(() => host.querySelector('button')!.click())
  expect(host.textContent).toContain('the smallest unit')
  show('cells')
  await wait()
  expect(host.textContent).toBe('')
})
