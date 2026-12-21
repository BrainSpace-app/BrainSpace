import { expect, it } from 'vitest'
import { textOnAccent } from './appearance'

it('puts the text on a custom accent that reads best, black where neither white nor the dark ink is enough', () => {
  expect(textOnAccent('#ffd60a')).toBe('dark-text')
  expect(textOnAccent('#b84215')).toBe('')
  expect(textOnAccent('#374151')).toBe('')
  expect(textOnAccent('#2f7cf6')).toBe('black-text')
  expect(textOnAccent('#808080')).toBe('black-text')
})
