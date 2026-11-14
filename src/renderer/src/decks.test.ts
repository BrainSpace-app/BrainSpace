import { describe, expect, it } from 'vitest'
import type { DeckInfo } from '../../shared/api'
import { alertQuestion, deleteDeckQuestion, forgetDeckQuestion } from './decks'

const deck = (id: number, depth: number, total: number, fresh = total): DeckInfo =>
  ({ id, name: `Deck ${id}`, depth, parentId: depth ? id - 1 : null, total, progress: { new: fresh } }) as DeckInfo

describe('the questions before deleting and forgetting a deck', () => {
  it('says what goes with a deleted deck', () => {
    const decks = [deck(1, 0, 5), deck(2, 1, 3), deck(3, 0, 0)]
    expect(alertQuestion(deleteDeckQuestion(decks[0], decks))).toEqual({
      message: 'Delete “Deck 1”?',
      detail: 'This also deletes 1 subdeck and 5 cards, with their review history. You can undo this right afterwards.',
      confirmLabel: 'Delete'
    })
    expect(alertQuestion(deleteDeckQuestion(decks[1], decks)).detail).toMatch(/^This also deletes 3 cards,/)
    expect(alertQuestion(deleteDeckQuestion(decks[2], decks)).detail).toBe('The deck is empty. You can undo this right afterwards.')
  })

  it('emphasizes what is lost in the window’s own dialog', () => {
    const decks = [deck(1, 0, 5), deck(2, 1, 3)]
    expect(deleteDeckQuestion(decks[0], decks).detail[1]).toBe('1 subdeck and 5 cards')
    expect(forgetDeckQuestion(decks[0]).detail[1]).toBe('5 cards')
  })

  it('says how many cards of a forgotten deck were studied', () => {
    expect(alertQuestion(forgetDeckQuestion(deck(1, 0, 5, 2)))).toEqual({
      message: 'Forget “Deck 1” and relearn it?',
      detail:
        'All 5 cards of this deck and its subdecks start again as new cards (3 of them have been studied). ' +
        'Their review history stays for the statistics. You can undo this right afterwards.',
      confirmLabel: 'Forget and relearn'
    })
  })
})
