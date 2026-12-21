// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Scene } from './scene'
import { createStage } from './stage'

/** A 2D context that draws nothing and records what is cleared. */
function fakeContext(cleared: number[][]): CanvasRenderingContext2D {
  return new Proxy({} as CanvasRenderingContext2D, {
    get: (_, key) =>
      key === 'clearRect'
        ? (...box: number[]) => void cleared.push(box)
        : key === 'measureText'
          ? () => ({ width: 0 })
          : () => undefined,
    set: () => true
  })
}

const scene = (overlay?: Scene['overlay']): Scene =>
  ({
    bounds: { left: 0, top: 0, right: 100, bottom: 100 },
    draw: () => {},
    hit: () => null,
    describe: () => '',
    target: () => null,
    topicColor: () => '',
    ...(overlay ? { overlay } : {})
  })

describe('stage', () => {
  const overlayCleared: number[][] = []
  beforeEach(() => {
    overlayCleared.length = 0
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      return fakeContext(this.dataset.overlay !== undefined ? overlayCleared : [])
    })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('clears what moved over the scene before when a scene without an overlay is shown', () => {
    const [canvas, overlay] = [document.createElement('canvas'), document.createElement('canvas')]
    overlay.dataset.overlay = ''
    const stage = createStage(canvas, { onOpenCard: () => {}, onOpenNote: () => {}, tip: document.createElement('div'), overlay })
    stage.show(scene(() => true))
    overlayCleared.length = 0
    stage.show(scene())
    expect(overlayCleared).toContainEqual([0, 0, overlay.width, overlay.height])
    stage.destroy()
  })
})
