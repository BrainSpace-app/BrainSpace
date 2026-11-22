import { expect, it } from 'vitest'
import { menuPosition } from './RowMenu'

const screen = { width: 1200, height: 800 }
const main = { left: 280, top: 0, right: 1200, bottom: 800 }
const menu = { width: 240, height: 200 }
const button = (left: number, top = 100) => ({ left, top, right: left + 32, bottom: top + 32 })

it('ends the menu at the button when there is room on its left', () => {
  expect(menuPosition(button(900), menu, main, screen)).toEqual({ left: 692, top: 136 })
})

it('starts the menu at the button when ending there would reach into the sidebar (#76)', () => {
  // the deck page's ⋯ right of the edit button, near the sidebar
  expect(menuPosition(button(420), menu, main, screen).left).toBe(420)
})

it('opens upwards when there is no room below, and stays inside the window', () => {
  expect(menuPosition(button(900, 700), menu, main, screen).top).toBe(700 - 4 - 200)
  expect(menuPosition(button(1180), menu, main, screen).left).toBe(1200 - 240 - 8)
})
