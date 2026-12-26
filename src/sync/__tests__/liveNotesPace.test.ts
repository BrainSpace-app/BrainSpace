import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LiveNotes } from '../liveNotes'

const MINUTE = 60_000
const PER_MINUTE = 120

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

async function sentTimes(isLive: boolean, ms: number): Promise<number[]> {
  const times: number[] = []
  const notes = new LiveNotes({
    clock: Date.now,
    find: () => null,
    source: () => null,
    file: () => null,
    isOpen: () => true,
    isLive: () => isLive,
    canWrite: () => true,
    mayWrite: () => true,
    send: () => Promise.resolve(void times.push(Date.now())),
    changed: () => {},
    keep: () => {}
  })
  const inner = notes as unknown as { next(): unknown; pump(doc: string): void }
  inner.next = () => ({ uid: 'u', message: {} })
  inner.pump('s-1')
  await vi.advanceTimersByTimeAsync(ms)
  notes.stop()
  return times
}

it('sends typing faster over the socket, within what the server takes', async () => {
  const start = Date.now()
  const times = await sentTimes(true, 5 * MINUTE)
  expect(times.filter((at) => at - start < 3000).length).toBeGreaterThan(15)
  let tokens = PER_MINUTE
  let before = start
  for (const at of times) {
    tokens = Math.min(PER_MINUTE, tokens + ((at - before) / MINUTE) * PER_MINUTE) - 1
    before = at
    expect(tokens).toBeGreaterThan(0)
  }
})

it('keeps its pace without the socket', async () => {
  const start = Date.now()
  const times = await sentTimes(false, 6000)
  expect(times.filter((at) => at - start < 6000).length).toBeLessThanOrEqual(11)
})
