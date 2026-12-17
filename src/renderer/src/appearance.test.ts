import { expect, it } from 'vitest'
import { readsBetterInDarkText } from './appearance'

it('puts dark text on a light custom accent and white on a dark one', () => {
  expect(readsBetterInDarkText('#ffd60a')).toBe(true)
  expect(readsBetterInDarkText('#ff7a45')).toBe(true)
  expect(readsBetterInDarkText('#b84215')).toBe(false)
  expect(readsBetterInDarkText('#374151')).toBe(false)
})
