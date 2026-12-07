// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import type { CardRecord, DeckInfo } from '../../../shared/api'
import { sectionsOf } from './PrintDialog'

const deck = (id: number, path: string, parentId: number | null = null): DeckInfo =>
  ({ id, name: path.split('::').at(-1)!, path, parentId, depth: path.split('::').length - 1, total: 1 }) as DeckInfo
const card = (id: number, deckId: number): CardRecord => ({ id, deckId, front: `q${id}`, back: 'a' }) as CardRecord

const decks = [deck(1, 'Biology'), deck(2, 'Biology::Cells', 1), deck(3, 'Biology::Cells::Mitosis', 2), deck(4, 'Spanish'), deck(5, 'Other')]
const cards = [card(1, 1), card(2, 3), card(3, 4), card(4, 5)]

const shown = (sections: ReturnType<typeof sectionsOf>) => sections.map((s) => [s.deck.name, s.under.join(' › '), s.cards.map((c) => c.id)])

it('prints a deck with its subdecks, each under where it sits below the deck', () => {
  expect(shown(sectionsOf(decks, { deck: decks[0] }, cards))).toEqual([
    ['Biology', '', [1]],
    ['Mitosis', 'Cells', [2]]
  ])
})

it('prints each deck of a folder with its subdecks, and only those', () => {
  const folder = { path: 'School/Year 1', name: 'Year 1', decks: [decks[0], decks[3]] }
  expect(shown(sectionsOf(decks, { folder }, cards))).toEqual([
    ['Biology', '', [1]],
    ['Mitosis', 'Biology › Cells', [2]],
    ['Spanish', '', [3]]
  ])
})
