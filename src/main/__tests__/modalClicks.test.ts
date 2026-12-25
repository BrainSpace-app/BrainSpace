import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const read = (file: string): string => readFileSync(join(import.meta.dirname, '../../renderer/src', file), 'utf8')
const css = read('styles.css')
const layer = (source: string, selector: string): number =>
  Number(new RegExp(`(?:^|\\n)\\${selector} \\{[^}]*z-index: (\\d+)`).exec(source)![1])

it('keeps the app’s modals and messages clickable over a dialog that makes the rest of the page inert', () => {
  expect(css).toMatch(/\.backdrop \{[^}]*pointer-events: auto/)
  expect(css).toMatch(/\.toast-region \{[^}]*pointer-events: auto/)
})

it('keeps every dialog on one layer, so that the one opened last is in front, below the messages', () => {
  const dialog = read('css/dialog.module.css')
  expect(layer(css, '.backdrop')).toBe(layer(dialog, '.content'))
  expect(layer(dialog, '.overlay')).toBe(layer(dialog, '.content'))
  expect(layer(css, '.toast-region')).toBeGreaterThan(layer(dialog, '.content'))
})
