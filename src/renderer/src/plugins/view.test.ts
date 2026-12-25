import { expect, it } from 'vitest'
import { hostView } from './view'

const card = { id: 7, answerShown: false, reversed: false }

it('names the deck, folder, note or PDF that is open, and its space', () => {
  expect(hostView({ page: 'deck', id: 3 }, 'Biology', null)).toEqual({ kind: 'deck', deckId: 3, path: null, space: 'Biology', card: null })
  expect(hostView({ page: 'folder', path: 'Biology/Cells' }, 'Biology', null)).toEqual({ kind: 'folder', deckId: null, path: 'Biology/Cells', space: 'Biology', card: null })
  expect(hostView({ page: 'note', path: 'Biology/Mitosis.md' }, 'Biology', null)).toMatchObject({ kind: 'note', path: 'Biology/Mitosis.md' })
  expect(hostView({ page: 'pdf', path: 'Biology/Slides.pdf' }, 'Biology', null)).toMatchObject({ kind: 'pdf', path: 'Biology/Slides.pdf' })
  expect(hostView({ page: 'calendar' }, null, null)).toEqual({ kind: 'other', deckId: null, path: null, space: null, card: null })
})

it('has the studied card only on a study page', () => {
  expect(hostView({ page: 'study', id: 3 }, null, card).card).toEqual(card)
  expect(hostView({ page: 'studyFolder', path: 'Biology', ids: [3] }, 'Biology', card).card).toEqual(card)
  expect(hostView({ page: 'deck', id: 3 }, null, card).card).toBeNull()
})
