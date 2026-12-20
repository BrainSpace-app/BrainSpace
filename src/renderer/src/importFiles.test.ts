import { expect, it } from 'vitest'
import type { ImportedIntoFolder } from '../../shared/spaceFile'
import { importedMessage } from './importFiles'

const result: ImportedIntoFolder = { kind: 'space', name: 'Course', into: 'Uni', folder: 'Uni/Course', isSpace: true, deckIds: [1, 2, 3], cards: 1, stayed: 0, undoToken: 1, skipped: [] }

it('says what came in, and which decks stayed where they are', () => {
  expect(importedMessage(result)).toBe('Imported the space “Course” with 3 decks and 1 card into “Uni”')
  expect(importedMessage({ ...result, stayed: 2 })).toContain('2 decks were here already and stay where they are')
  expect(importedMessage({ ...result, kind: 'deck', name: 'Nouns', folder: null, deckIds: [1], cards: 0, stayed: 1 })).toBe('“Nouns” was here already and stays where it is (0 new cards)')
})

it('names what did not come in, the first few of many', () => {
  expect(importedMessage({ ...result, skipped: ['a.pdf: too long'] })).toContain('; 1 thing did not come in: a.pdf: too long')
  expect(importedMessage({ ...result, skipped: ['a', 'b', 'c', 'd', 'e'] })).toContain('; 5 things did not come in: a, b, c and 2 more')
})
