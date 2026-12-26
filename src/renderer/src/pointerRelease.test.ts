// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'
import { onPointerRelease } from './pointerRelease'

it('reports the next release, once', () => {
  const release = vi.fn()
  onPointerRelease(release)
  window.dispatchEvent(new MouseEvent('mouseup'))
  window.dispatchEvent(new MouseEvent('mouseup'))
  expect(release).toHaveBeenCalledTimes(1)
})

it.each(['pointercancel', 'dragend', 'pointerdown'])('forgets a press that ends in %s', (type) => {
  const release = vi.fn()
  onPointerRelease(release)
  window.dispatchEvent(new Event(type))
  window.dispatchEvent(new MouseEvent('mouseup'))
  expect(release).not.toHaveBeenCalled()
})
