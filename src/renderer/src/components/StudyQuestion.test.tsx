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

const show = (checked: boolean): void =>
  act(() =>
    root.render(
      <StudyQuestion
        shown={{ type: 'cloze', text: 'The {{heart}} pumps {{blood}} through the {{body}}.', index: 0 }}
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
