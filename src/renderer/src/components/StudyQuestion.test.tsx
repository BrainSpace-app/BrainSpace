// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import styles from '../css/CardTypes.module.css'
import { StudyQuestion } from './StudyQuestion'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLElement
let root: Root

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const TEXT = 'The {{heart}} pumps {{blood}} through the {{body}}.'

const show = (checked: boolean, text = TEXT): void =>
  act(() =>
    root.render(
      <StudyQuestion
        shown={{ type: 'cloze', text, index: 0 }}
        front=""
        seed="1"
        checked={checked}
        onCheck={() => {}}
        checkRef={{ current: null }}
      />
    )
  )

const fill = (gap: number, value: string): void => {
  const input = host.querySelector<HTMLInputElement>(`input[aria-label="Gap ${gap}"]`)!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it('marks the gaps of a cloze that were wrong or left empty', () => {
  show(false)
  fill(1, 'Heart')
  fill(2, 'air')
  show(true)
  const gaps = [...host.querySelectorAll(`.${styles.gapAnswer}`)]
  expect(gaps.map((gap) => gap.textContent)).toEqual(['heart', 'air blood', 'body'])
  expect(gaps.map((gap) => gap.classList.contains(styles.missed))).toEqual([false, true, true])
  expect(host.querySelector('s')?.textContent).toBe('air')
})

it('shows a gap that a checked cloze gains as missed', () => {
  show(false)
  fill(1, 'heart')
  show(true)
  show(true, `${TEXT} It has four {{chambers}}.`)
  const gaps = [...host.querySelectorAll(`.${styles.gapAnswer}`)]
  expect(gaps.map((gap) => gap.textContent)).toEqual(['heart', 'blood', 'body', 'chambers'])
  expect(gaps.map((gap) => gap.classList.contains(styles.missed))).toEqual([false, true, true, true])
})
