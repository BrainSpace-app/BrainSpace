import { afterEach, describe, expect, it, vi } from 'vitest'
import { SMOKE_MODE_FLAG } from '../../shared/smoke'

const original = console.error

/** Loads the module afresh in a window with or without the check's flag. */
async function load(flag: boolean) {
  const logger = vi.fn()
  console.error = logger
  const addEventListener = vi.fn<(type: string, listener: (event: unknown) => void) => void>()
  vi.stubGlobal('window', { addEventListener, ...(flag ? { [SMOKE_MODE_FLAG]: true } : {}) })
  vi.resetModules()
  return { logger, addEventListener, ...(await import('./smokeCapture')) }
}

afterEach(() => {
  console.error = original
  vi.unstubAllGlobals()
})

describe('smokeCapture', () => {
  it('changes nothing outside the check', async () => {
    const { logger, addEventListener, smokeMode } = await load(false)
    expect(smokeMode).toBe(false)
    expect(console.error).toBe(logger)
    expect(addEventListener).not.toHaveBeenCalled()
  })

  it('collects console.error in the check and always calls the original logger', async () => {
    const { logger, smokeErrors } = await load(true)
    const circular: Record<string, unknown> = {}
    circular.self = circular
    const throwing = {
      toJSON: () => {
        throw new Error('no')
      }
    }
    console.error('failed', circular)
    console.error(1n, throwing)
    expect(logger.mock.calls).toEqual([
      ['failed', circular],
      [1n, throwing]
    ])
    expect(smokeErrors).toEqual([
      'console.error: failed {"self":"[seen above]"}',
      'console.error: 1 [object Object]'
    ])
  })

  it('collects uncaught errors and rejections in the check', async () => {
    const { addEventListener, smokeErrors } = await load(true)
    const listener = (type: string) => addEventListener.mock.calls.find(([t]) => t === type)![1]
    const circular: Record<string, unknown> = {}
    circular.self = circular
    listener('error')({ error: 'boom', filename: 'a.js', lineno: 3 })
    listener('unhandledrejection')({ reason: circular })
    expect(smokeErrors).toEqual(['uncaught: boom (a.js:3)', 'unhandled rejection: {"self":"[seen above]"}'])
  })
})
