import { afterEach, expect, it, vi } from 'vitest'
import { quitAfterShutdown, type QuitEvent } from '../shutdown'

afterEach(() => vi.useRealTimers())

it('holds the quit until the shutdown has finished, then quits', async () => {
  let finish!: () => void
  const steps: string[] = []
  const onQuit = quitAfterShutdown(() => new Promise<void>((resolve) => (finish = resolve)).then(() => void steps.push('closed')), () => {
    steps.push('quit')
    const again: QuitEvent = {}
    onQuit(again)
    steps.push(again.response?.allow === false ? 'held' : 'allowed')
  })
  const first: QuitEvent = {}
  onQuit(first)
  expect(first.response).toEqual({ allow: false })
  const second: QuitEvent = {}
  onQuit(second)
  expect(second.response).toEqual({ allow: false })
  expect(steps).toEqual([])
  finish()
  await vi.waitFor(() => expect(steps).toEqual(['closed', 'quit', 'allowed']))
})

it('quits after the limit when the shutdown hangs', async () => {
  vi.useFakeTimers()
  const quit = vi.fn()
  quitAfterShutdown(() => new Promise<void>(() => {}), quit, 1000)({})
  await vi.advanceTimersByTimeAsync(999)
  expect(quit).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(quit).toHaveBeenCalledOnce()
})

it('quits also when a step of the shutdown fails', async () => {
  const quit = vi.fn()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  quitAfterShutdown(() => Promise.reject(new Error('busy')), quit)({})
  await vi.waitFor(() => expect(quit).toHaveBeenCalledOnce())
})
