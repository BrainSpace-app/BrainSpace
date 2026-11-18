// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BRAIN_PARTS } from '../graph/brainOutline'
import { BrainLoader } from './BrainLoader'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLElement

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

describe('BrainLoader', () => {
  it('says what is being done, as a status, beside a brain of all its parts', () => {
    act(() => root.render(<BrainLoader text="Comparing cards…" />))
    const status = host.querySelector('[role="status"]')!
    expect(status.textContent).toBe('Comparing cards…')
    expect(host.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true')
    // each part as tissue and as outline; nothing filled while it is not known how far the work is
    expect(host.querySelectorAll('path')).toHaveLength(2 * BRAIN_PARTS.length)
    expect(host.querySelector('g')).toBeNull()
  })

  it('fills the brain as far as the work is done', () => {
    act(() => root.render(<BrainLoader text="Comparing cards… 30 of 120" share={0.25} />))
    expect(host.querySelectorAll('path')).toHaveLength(3 * BRAIN_PARTS.length)
    const clip = host.querySelector('clipPath')!
    expect(clip.querySelector('rect')!.getAttribute('width')).toBe('25')
    expect(host.querySelector('g')!.getAttribute('clip-path')).toBe(`url(#${clip.id})`)

    act(() => root.render(<BrainLoader text="…" share={3} />))
    expect(host.querySelector('clipPath rect')!.getAttribute('width')).toBe('100')
  })
})
