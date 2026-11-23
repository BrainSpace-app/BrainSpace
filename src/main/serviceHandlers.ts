import type { CardInput, DeckLook, DeckOptions } from '../shared/api'
import type { Variant, VariantType, TypedJudgement } from '../shared/cardTypes'
import type { Rating } from '../shared/scheduler'
import type { SpacePatch } from '../shared/spaces'
import { answerCard, judgeTypedAnswer, suggestVariants } from './coreOps'
import type { Hooks } from './hooks'
import type { Service } from './service'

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
  handle('decks:create', (name: string, parentId: number | null, spaceId?: number | null) => service.createDeck(name, parentId, spaceId ?? null))
  handle('spaces:update', (id: number, patch: SpacePatch) => service.updateSpace(id, patch))
  handle('spaces:delete', (id: number) => service.deleteSpace(id))
  handle('spaces:moveDeck', (deckId: number, spaceId: number | null) => service.moveDeckToSpace(deckId, spaceId))
  handle('spaces:moveToCollection', (spaceId: number, collectionId: number | null) => service.moveSpaceToCollection(spaceId, collectionId))
  handle('collections:list', () => service.collections())
  handle('collections:create', (name: string) => service.createCollection(name))
  handle('collections:rename', (id: number, name: string) => service.renameCollection(id, name))
  handle('collections:delete', (id: number) => service.deleteCollection(id))
  handle('decks:rename', (id: number, name: string) => service.renameDeck(id, name))
  handle('decks:setLook', (id: number, look: DeckLook) => service.setDeckLook(id, look))
  handle('decks:setDashboard', (id: number, layout: unknown) => service.setDeckDashboard(id, layout))
  handle('decks:move', (id: number, parentId: number | null) => service.moveDeck(id, parentId))
  handle('decks:delete', (id: number) => service.deleteDeck(id))
  handle('decks:getOptions', (id: number) => service.getDeckOptions(id))
  handle('decks:setOptions', (id: number, o: DeckOptions) => service.setDeckOptions(id, o))
  handle('decks:forget', (deckId: number) => service.forgetDeck(deckId))

  handle('cards:add', (input: CardInput) => service.addCard(input))
  handle('cards:update', (id: number, input: CardInput) => service.updateCard(id, input))
  handle('cards:delete', (ids: number[]) => service.deleteCards(ids))
  handle('cards:suspend', (ids: number[], suspended: boolean) => service.setSuspended(ids, suspended))
  handle('cards:reset', (ids: number[]) => service.resetCards(ids))
  handle('cards:move', (ids: number[], deckId: number) => service.moveCards(ids, deckId))
  handle('cards:print', (deckId: number) => service.printCards(deckId))
  handle('cards:search', (query: string, deckId: number | null, limit?: number) => service.searchCards(query, deckId, limit))
  handle('cards:get', (id: number) => service.getCard(id))
  handle('cards:intervals', (id: number) => service.cardIntervals(id))
  handle('cards:setVariants', (id: number, variants: Variant[]) => service.setCardVariants(id, variants))
  handle('cards:addVariants', (id: number, variants: Variant[]) => service.addCardVariants(id, variants))
  handle('undo:change', (token: number) => service.undoChange(token))

  handle('study:session', (deckId: number) => service.study(deckId))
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
