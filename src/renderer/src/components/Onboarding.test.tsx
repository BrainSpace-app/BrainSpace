// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SCENE_MS, SCENES } from '../onboarding'
import { Onboarding } from './Onboarding'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLElement
beforeEach(() => {
  vi.useFakeTimers()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
})

const title = (): string | null | undefined => document.querySelector('[role="dialog"] h2')?.textContent
const button = (label: string): HTMLButtonElement =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === label || b.getAttribute('aria-label') === label)!
const click = (label: string): void => act(() => button(label).click())
const key = (name: string): void =>
  act(() => void document.querySelector('[role="dialog"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })))

describe('Onboarding', () => {
  it('waits for a click before it plays, and can be skipped right away', () => {
    const onClose = vi.fn()
    act(() => root.render(<Onboarding onClose={onClose} />))
    expect(title()).toBe('Welcome to BrainSpace')
    expect(button('Play the introduction')).toBeDefined()
    click('Skip the introduction')
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('moves on to the next scene by itself, and stays on the last one', () => {
    act(() => root.render(<Onboarding onClose={() => {}} />))
    click('Play the introduction')
    expect(title()).toBe(SCENES[0].title)
    act(() => void vi.advanceTimersByTime(SCENE_MS))
    expect(title()).toBe(SCENES[1].title)
    for (let i = 0; i < SCENES.length; i++) act(() => void vi.advanceTimersByTime(SCENE_MS))
    expect(title()).toBe(SCENES[SCENES.length - 1].title)
    expect(button('Show me around')).toBeDefined()
  })

  it('steps with the arrow keys and the progress bar, and holds while paused', () => {
    act(() => root.render(<Onboarding onClose={() => {}} />))
    click('Play the introduction')
    key('ArrowRight')
    expect(title()).toBe(SCENES[1].title)
    key('ArrowLeft')
    key('ArrowLeft')
    expect(title()).toBe(SCENES[0].title)
    click(`Scene 3: ${SCENES[2].title}`)
    expect(title()).toBe(SCENES[2].title)
    click('Pause')
    act(() => void vi.advanceTimersByTime(SCENE_MS * 2))
    expect(title()).toBe(SCENES[2].title)
  })

  it('can be left on the last scene without the tour', () => {
    const onClose = vi.fn()
    const onFinish = vi.fn()
    act(() => root.render(<Onboarding onClose={onClose} onFinish={onFinish} />))
    click('Play the introduction')
    click(`Scene ${SCENES.length}: ${SCENES[SCENES.length - 1].title}`)
    click('Skip the tour')
    expect(onClose).toHaveBeenCalledOnce()
    expect(onFinish).not.toHaveBeenCalled()
  })

  it('goes on to the tour from the last scene', () => {
    const onClose = vi.fn()
    const onFinish = vi.fn()
    act(() => root.render(<Onboarding onClose={onClose} onFinish={onFinish} />))
    click('Play the introduction')
    click(`Scene ${SCENES.length}: ${SCENES[SCENES.length - 1].title}`)
    click('Show me around')
    expect(onFinish).toHaveBeenCalledOnce()
    expect(onClose).not.toHaveBeenCalled()
  })
})
