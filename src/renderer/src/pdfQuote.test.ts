import { expect, it } from 'vitest'
import { flowingText } from './pdfQuote'

it.each([
  ['joins the lines of a sentence', 'annotate by hand in the lecture. The\nright column', 'annotate by hand in the lecture. The right column'],
  ['puts a hyphenated word back together', 'the cell mem-\nbrane', 'the cell membrane'],
  ['keeps the hyphen of a shortened German word', 'Vor-\nund Nachteile', 'Vor- und Nachteile'],
  ['keeps the hyphen before a capital letter', 'Michaelis-\nMenten', 'Michaelis-Menten'],
  ['keeps list items on their own lines', 'Phases:\n• lag\nphase\n• log phase\n2. rest', 'Phases:\n• lag phase\n• log phase\n2. rest'],
  ['joins Japanese without a space', '本契約の各条\n件に従い', '本契約の各条件に従い'],
  ['has nothing for blank text', ' \n ', '']
])('%s', (_, raw, text) => {
  expect(flowingText(raw)).toBe(text)
})
