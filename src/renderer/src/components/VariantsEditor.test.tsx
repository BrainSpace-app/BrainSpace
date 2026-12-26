// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BrainSpaceApi } from '../../../shared/api'
import type { Variant } from '../../../shared/cardTypes'
import type { PluginInfo } from '../../../shared/plugins'
import { setPluginInfos } from '../plugins/info'
import { registry } from '../plugins/registry'
import { VariantsEditor } from './VariantsEditor'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLElement
let root: Root
const onChange = vi.fn<(variants: Variant[]) => void>()

beforeEach(() => {
  onChange.mockClear()
  window.api = {
    plugins: () => Promise.resolve([]),
    onPluginsChanged: () => () => {}
  } as unknown as BrainSpaceApi
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root.render(<VariantsEditor front="f" back="b" variants={[]} onChange={onChange} notify={() => {}} />))
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  registry.clear()
})

const click = (label: string): void => {
  const button = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)
  if (!button) throw new Error(`no button ${label} in: ${host.textContent}`)
  act(() => button.click())
}

const fill = (placeholder: string, value: string, at = 0): void => {
  const input = host.querySelectorAll<HTMLInputElement>(`input[placeholder="${placeholder}"]`)[at]
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it('adds a multiple choice without the option left empty', () => {
  click('Multiple choice')
  fill('Option 1', 'Rome')
  fill('Option 2', 'Milan')
  click('Add')
  expect(onChange).toHaveBeenCalledExactlyOnceWith([
    { type: 'choice', question: '', options: [{ text: 'Rome', correct: true }, { text: 'Milan', correct: false }] }
  ])
})

it('still asks for a second option', () => {
  click('Multiple choice')
  fill('Option 1', 'Rome')
  click('Add')
  expect(onChange).not.toHaveBeenCalled()
  expect(host.textContent).toContain('Multiple choice options needs at least 2')
})

it('adds matching pairs without the empty one, but not a half-filled one', () => {
  click('Matching')
  fill('Term', 'a')
  fill('belongs to', '1')
  fill('Term', 'b', 1)
  fill('belongs to', '2', 1)
  fill('Term', 'c', 2)
  click('Add')
  expect(onChange).not.toHaveBeenCalled()
  expect(host.textContent).toContain('Pair 3, right cannot be empty')
  fill('Term', '', 2)
  click('Add')
  expect(onChange).toHaveBeenCalledExactlyOnceWith([
    { type: 'matching', prompt: '', pairs: [{ left: 'a', right: '1' }, { left: 'b', right: '2' }] }
  ])
})

it('scrolls each card type that is opened into view, but not while typing in it', () => {
  const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => {})
  click('Multiple choice')
  expect(scroll).toHaveBeenCalledTimes(1)
  fill('Option 1', 'Rome')
  fill('Option 2', 'Milan')
  expect(scroll).toHaveBeenCalledTimes(1)
  click('Matching')
  expect(scroll).toHaveBeenCalledTimes(2)
  scroll.mockRestore()
})

it('says why the card type of a plug-in is missing, and nothing while the plug-in starts', () => {
  const quiz: Variant = { type: 'plugin', plugin: 'quiz', kind: 'map', data: {} }
  const showWith = (...infos: Partial<PluginInfo>[]): void => act(() => setPluginInfos(infos as PluginInfo[]))
  const running: Partial<PluginInfo> = { id: 'quiz', name: 'Quiz maps', enabled: true, status: 'ok', hasUi: true, cardTypes: [], extends: [] }
  act(() => root.render(<VariantsEditor front="f" back="b" variants={[quiz]} onChange={onChange} notify={() => {}} />))
  act(() => host.querySelector<HTMLButtonElement>('button[aria-label^="Open"]')!.click())
  showWith()
  expect(host.textContent).toContain('This card type is from “Quiz”. This plug-in is not installed here.')
  showWith({ ...running, enabled: false, status: 'disabled' })
  expect(host.textContent).toContain('This card type is from “Quiz maps”. This plug-in is turned off.')
  showWith(running)
  expect(host.textContent).not.toContain('This card type is from')
  act(() => registry.markLoaded('quiz'))
  expect(host.textContent).toContain('This version of the plug-in does not have this card type.')
})
