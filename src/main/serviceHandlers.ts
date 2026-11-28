import type { CardInput, DeckLook, DeckOptions, GraphScope } from '../shared/api'
import type { Variant, VariantType, TypedJudgement } from '../shared/cardTypes'
import type { Rating } from '../shared/scheduler'
import { answerCard, judgeTypedAnswer, suggestVariants } from './coreOps'
import type { Hooks } from './hooks'
import type { Service } from './service'

/** A graph's decks as the window sent them: a deck, a list of decks, or null for all. */
export const graphScope = (scope: unknown): GraphScope =>
  Array.isArray(scope) ? scope.filter((id): id is number => typeof id === 'number') : typeof scope === 'number' ? scope : null

/** The main process's API by channel name; the window's `window.api` calls these (see bridge.ts). */
export type Handlers = Record<string, (...args: never[]) => unknown>

/**
 * The handlers that only need the service: decks, cards, studying, statistics and settings. The app's handlers
 * (handlers.ts) are these and what needs the system (files, windows); the plug-in checks (pluginChecks.ts) serve
 * plug-ins from these too, on a scratch database. No Electrobun import.
 */
export function serviceHandlers(service: Service, hooks: Hooks): Handlers {
  const handlers: Handlers = {}
  const handle = <A extends unknown[], R>(channel: string, fn: (...args: A) => R | Promise<R>): void => {
    handlers[channel] = fn
  }

  handle('decks:list', () => service.decks())
  handle('decks:recent', () => service.recentDecks())
  handle('decks:create', (name: string, parentId: number | null) => service.createDeck(name, parentId))
  handle('decks:rename', (id: number, name: string) => service.renameDeck(id, name))
  handle('decks:setLook', (id: number, look: DeckLook) => service.setDeckLook(id, look))
  handle('decks:move', (id: number, parentId: number | null) => service.moveDeck(id, parentId))
  handle('decks:delete', (id: number) => service.deleteDeck(id))
  handle('decks:getOptions', (id: number) => service.getDeckOptions(id))
  handle('decks:setOptions', (id: number, o: DeckOptions) => service.setDeckOptions(id, o))
  handle('decks:forget', (deckId: number) => service.forgetDeck(deckId))

  handle('cards:add', (input: CardInput) => service.addCard(input))
  handle('cards:update', (id: number, input: CardInput) => service.updateCard(id, input))
  handle('cards:delete', (ids: number[]) => service.deleteCards(ids))
  handle('cards:suspend', (ids: number[], suspended: boolean) => service.setSuspended(ids, suspended))
  handle('cards:bookmark', (ids: number[], bookmarked: boolean) => service.setBookmarked(ids, bookmarked))
  handle('cards:reset', (ids: number[]) => service.resetCards(ids))
  handle('cards:move', (ids: number[], deckId: number) => service.moveCards(ids, deckId))
  handle('cards:print', (deckId: number) => service.printCards(deckId))
  handle('cards:search', (query: string, deckId: number | null, limit?: number) => service.searchCards(query, deckId, limit))
  handle('cards:get', (id: number) => service.getCard(id))
  handle('cards:intervals', (id: number) => service.cardIntervals(id))
  handle('cards:strengths', (scope: GraphScope) => service.cardStrengths(graphScope(scope)))
  handle('cards:recent', (scope: GraphScope) => service.recentAnswers(graphScope(scope)))
  handle('cards:setVariants', (id: number, variants: Variant[]) => service.setCardVariants(id, variants))
  handle('cards:addVariants', (id: number, variants: Variant[]) => service.addCardVariants(id, variants))
  handle('undo:change', (token: number) => service.undoChange(token))

  handle('study:session', (deckId: number | number[]) => service.study(Array.isArray(deckId) ? deckId.filter((id) => typeof id === 'number') : deckId))
  handle('study:answer', (cardId: number, rating: Rating, takenMs: number) => answerCard(service, hooks, cardId, rating, takenMs))
  handle('study:undo', () => service.undo())
  handle('stats:get', (deckId: number | null) => service.stats(deckId))
  handle('stats:heatmap', (deckId: number | null) => service.heatmap(deckId))

  handle('settings:get', () => service.settings())
  handle('settings:set', (key: string, value: unknown) => service.setSetting(key, value))

  // card types, with what plug-ins offer (shared/cardTypes.ts)
  handle('cardTypes:suggest', (front: string, back: string, types: VariantType[]): Promise<Variant[]> => suggestVariants(service, hooks, front, back, types))
  handle('cardTypes:judge', (question: string, expected: string, given: string): Promise<TypedJudgement> => judgeTypedAnswer(service, hooks, question, expected, given))

  return handlers
}
