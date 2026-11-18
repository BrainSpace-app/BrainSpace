import type { CardInput, DeckLook, DeckOptions, GraphPositions } from '../shared/api'
import type { Variant } from '../shared/cardTypes'
import type { Rating } from '../shared/scheduler'
import type { Service } from './service'

// The handlers that only need the service, without Electrobun or Node: the desktop's main process (handlers.ts) and
// the mobile app's database worker (src/mobile/worker.ts) both answer these channels with them.

/** The main process's API by channel name; the window's `window.api` calls these (see bridge.ts). */
export type Handlers = Record<string, (...args: never[]) => unknown>

/** `privateSettings`: settings the window must not see, e.g. an API key that only the main process uses. */
export function serviceHandlers(service: Service, privateSettings: readonly string[] = []): Handlers {
  const handlers: Handlers = {}
  const handle = <A extends unknown[], R>(channel: string, fn: (...args: A) => R | Promise<R>): void => {
    handlers[channel] = fn
  }

  handle('decks:list', () => service.decks())
  handle('decks:recent', () => service.recentDecks())
  handle('decks:create', (name: string, parentId: number | null) => service.createDeck(name, parentId))
  handle('decks:rename', (id: number, name: string) => service.renameDeck(id, name))
  handle('decks:setLook', (id: number, look: DeckLook) => service.setDeckLook(id, look))
  handle('decks:setDashboard', (id: number, layout: unknown) => service.setDeckDashboard(id, layout))
  handle('decks:move', (id: number, parentId: number | null) => service.moveDeck(id, parentId))
  handle('decks:delete', (id: number) => service.deleteDeck(id))
  handle('decks:getOptions', (id: number) => service.getDeckOptions(id))
  handle('decks:setOptions', (id: number, o: DeckOptions) => service.setDeckOptions(id, o))

  handle('cards:add', (input: CardInput) => service.addCard(input))
  handle('cards:update', (id: number, input: CardInput) => service.updateCard(id, input))
  handle('cards:setVariants', (id: number, variants: Variant[]) => service.setCardVariants(id, variants))
  handle('cards:addVariants', (id: number, variants: Variant[]) => service.addCardVariants(id, variants))
  handle('cards:delete', (ids: number[]) => service.deleteCards(ids))
  handle('cards:suspend', (ids: number[], suspended: boolean) => service.setSuspended(ids, suspended))
  handle('cards:reset', (ids: number[]) => service.resetCards(ids))
  handle('cards:move', (ids: number[], deckId: number) => service.moveCards(ids, deckId))
  handle('decks:forget', (deckId: number) => service.forgetDeck(deckId))
  handle('undo:change', (token: number) => service.undoChange(token))
  handle('cards:print', (deckId: number) => service.printCards(deckId))
  handle('cards:get', (id: number) => service.getCard(id))
  handle('cards:intervals', (id: number) => service.cardIntervals(id))
  handle('cards:graphPositions', (deckId: number | null, method: string, positions: GraphPositions) =>
    service.saveGraphPositions(deckId, method, positions)
  )
  handle('cards:search', (query: string, deckId: number | null, limit?: number) => service.searchCards(query, deckId, limit))

  handle('study:session', (deckId: number) => service.study(deckId))
  handle('study:answer', (cardId: number, rating: Rating, takenMs: number) => service.answer(cardId, rating, takenMs))
  handle('study:undo', () => service.undo())
  handle('stats:get', (deckId: number | null) => service.stats(deckId))
  handle('stats:heatmap', (deckId: number | null) => service.heatmap(deckId))
  handle('fsrs:fit', () => service.fsrsFit())
  handle('fsrs:setFitEnabled', (enabled: boolean) => service.setFsrsFitEnabled(enabled))
  handle('fsrs:resetFit', () => service.resetFsrsFit())
  handle('settings:get', () => {
    const settings = service.settings()
    for (const key of privateSettings) delete settings[key]
    return settings
  })
  handle('settings:set', (key: string, value: unknown) => service.setSetting(key, value))

  return handlers
}
