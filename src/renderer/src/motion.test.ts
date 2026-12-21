// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apply, DEFAULT_APPEARANCE, readAppearance } from './appearance'
import { prefersReducedMotion, scrollBehavior, watchReducedMotion } from './motion'

const systemReduces = (matches: boolean): void => {
  vi.spyOn(window, 'matchMedia').mockReturnValue({ matches, addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList)
}

afterEach(() => {
  vi.restoreAllMocks()
  delete document.documentElement.dataset.motion
})

describe('the Animations setting', () => {
  it('follows the system by default, also for appearances saved before it existed', () => {
    expect(DEFAULT_APPEARANCE.motion).toBe('system')
    expect(readAppearance({ density: 'compact' }).motion).toBe('system')
    expect(readAppearance({ motion: 'reduce' }).motion).toBe('reduce')
  })

  it('is set on the root, where the style sheet turns animations off', () => {
    apply({ ...DEFAULT_APPEARANCE, motion: 'reduce' })
    expect(document.documentElement.dataset.motion).toBe('reduce')
    apply(DEFAULT_APPEARANCE)
    expect(document.documentElement.dataset.motion).toBe('system')
  })
})

describe('prefersReducedMotion', () => {
  it('is true when the app turns animations off or the system asks for less motion', () => {
    systemReduces(false)
    expect(prefersReducedMotion()).toBe(false)
    expect(scrollBehavior()).toBe('smooth')
    document.documentElement.dataset.motion = 'reduce'
    expect(prefersReducedMotion()).toBe(true)
    expect(scrollBehavior()).toBe('auto')
    document.documentElement.dataset.motion = 'system'
    systemReduces(true)
    expect(prefersReducedMotion()).toBe(true)
  })

  it('is false in a window without a document or media queries', () => {
    expect(prefersReducedMotion({} as Window)).toBe(false)
  })

  it('tells when the app’s setting changes', async () => {
    const onChange = vi.fn()
    const stop = watchReducedMotion(onChange)
    document.documentElement.dataset.motion = 'reduce'
    await new Promise((resolve) => setTimeout(resolve))
    expect(onChange).toHaveBeenCalled()
    stop()
  })
})
