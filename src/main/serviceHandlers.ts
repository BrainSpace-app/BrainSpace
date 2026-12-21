import type { CardInput, DeckLook, DeckOptions, FolderOptions, GraphPositions, GraphScope } from '../shared/api'
import type { Variant, VariantType, TypedJudgement } from '../shared/cardTypes'
import type { CardsChangedEvent, DecksChangedEvent } from '../shared/plugins'
import type { Rating } from '../shared/scheduler'
import { answerCard, judgeTypedAnswer, suggestVariants } from './coreOps'
import type { Hooks } from './hooks'
import { announce } from './pluginEvents'
import type { Service } from './service'

/** A graph's decks as the window sent them: a deck, a list of decks, or null for all. */
export const graphScope = (scope: unknown): GraphScope =>
  Array.isArray(scope) ? scope.filter((id): id is number => typeof id === 'number') : typeof scope === 'number' ? scope : null

export function graphNoteScope(scope: GraphScope, folder: unknown, showNotes = true): string | undefined {
  if (!showNotes || typeof scope === 'number') return undefined
  if (scope === null) return ''
  if (typeof folder !== 'string' || folder.split('/').some((part) => !part || part === '.' || part === '..' || part.includes('\\'))) return undefined
  return folder
}

/** The main process's API by channel name; the window's `window.api` calls these (see bridge.ts). */
export type Handlers = Record<string, (...args: never[]) => unknown>

/**
 * The handlers that only need the service: decks, cards, studying, statistics and settings. The app's handlers
 * (handlers.ts) are these and what needs the system (files, windows); the plug-in checks (pluginChecks.ts) serve
 * plug-ins from these too, on a scratch database, and the mobile app's database worker (src/mobile/worker.ts) answers
 * with them. No Electrobun or Node import.
 */
export function serviceHandlers(service: Service, hooks: Hooks): Handlers {
  const handlers: Handlers = {}
  const handle = <A extends unknown[], R>(channel: string, fn: (...args: A) => R | Promise<R>): void => {
    handlers[channel] = fn
  }

  const cardsChanged = (kind: CardsChangedEvent['kind'], cardIds: number[], deckId?: number): void => {
    if (cardIds.length) announce(hooks, 'cards.changed', { kind, cardIds, ...(deckId === undefined ? {} : { deckId }) })
  }
  const decksChanged = (kind: DecksChangedEvent['kind'], deckId: number): void => announce(hooks, 'decks.changed', { kind, deckId })

  handle('decks:list', () => service.decks())
  handle('decks:recent', () => service.recentDecks())
  handle('decks:create', (name: string, parentId: number | null) => {
    const deck = service.createDeck(name, parentId)
    decksChanged('created', deck.id)
    return deck
  })
  handle('decks:rename', (id: number, name: string) => {
    service.renameDeck(id, name)
    decksChanged('renamed', id)
  })
  handle('decks:setLook', (id: number, look: DeckLook) => {
    service.setDeckLook(id, look)
    decksChanged('look', id)
  })
  handle('decks:move', (id: number, parentId: number | null) => {
    service.moveDeck(id, parentId)
    decksChanged('moved', id)
  })
  handle('decks:delete', (id: number) => {
    const token = service.deleteDeck(id)
    decksChanged('deleted', id)
    return token
  })
  handle('decks:getOptions', (id: number) => service.getDeckOptions(id))
  handle('decks:setOptions', (id: number, o: DeckOptions) => {
    service.setDeckOptions(id, o)
    decksChanged('options', id)
  })
  handle('decks:forget', (deckId: number) => {
    const token = service.forgetDeck(deckId)
    decksChanged('forgotten', deckId)
    return token
  })

  handle('cards:add', (input: CardInput) => {
    const card = service.addCard(input)
    cardsChanged('added', [card.id], input.deckId)
    return card
  })
  handle('cards:update', (id: number, input: CardInput) => {
    service.updateCard(id, input)
    cardsChanged('updated', [id], input.deckId)
  })
  handle('cards:delete', (ids: number[]) => {
    const token = service.deleteCards(ids)
    cardsChanged('deleted', ids)
    return token
  })
  handle('cards:suspend', (ids: number[], suspended: boolean) => {
    const token = service.setSuspended(ids, suspended)
    cardsChanged('suspended', ids)
    return token
  })
  handle('cards:bookmark', (ids: number[], bookmarked: boolean) => {
    const token = service.setBookmarked(ids, bookmarked)
    cardsChanged('bookmarked', ids)
    return token
  })
  handle('cards:reset', (ids: number[]) => {
    const token = service.resetCards(ids)
    cardsChanged('reset', ids)
    return token
  })
  handle('cards:move', (ids: number[], deckId: number) => {
    const token = service.moveCards(ids, deckId)
    cardsChanged('moved', ids, deckId)
    return token
  })
  handle('cards:print', (deckId: number) => service.printCards(deckId))
  handle('cards:search', (query: string, deckId: GraphScope, limit?: number) => service.searchCards(query, graphScope(deckId), limit))
  handle('cards:get', (id: number) => service.getCard(id))
  handle('cards:intervals', (id: number) => service.cardIntervals(id))
  handle('cards:graphPositions', (scope: GraphScope, method: string, view: string, positions: GraphPositions, noteScope?: string) => {
    const deckId = graphScope(scope)
    service.saveGraphPositions(deckId, method, view, positions, graphNoteScope(deckId, noteScope, noteScope !== undefined))
  })
  handle('cards:strengths', (scope: GraphScope) => service.cardStrengths(graphScope(scope)))
  handle('cards:recent', (scope: GraphScope) => service.recentAnswers(graphScope(scope)))
  handle('cards:setVariants', (id: number, variants: Variant[]) => {
    service.setCardVariants(id, variants)
    cardsChanged('variants', [id])
  })
  handle('cards:addVariants', (id: number, variants: Variant[]) => {
    const all = service.addCardVariants(id, variants)
    if (all) cardsChanged('variants', [id])
    return all
  })
  handle('undo:change', (token: number) => service.undoChange(token))

  handle('study:session', (deckId: number | number[], folder?: string) =>
    service.study(Array.isArray(deckId) ? deckId.filter((id) => typeof id === 'number') : deckId, typeof folder === 'string' ? folder : undefined)
  )
  handle('folders:getOptions', (path: string) => service.getFolderOptions(path))
  handle('folders:getRooms', () => service.folderRooms())
  handle('folders:setOptions', (path: string, options: FolderOptions) => service.setFolderOptions(path, options))
  handle('study:answer', (cardId: number, rating: Rating, takenMs: number) => answerCard(service, hooks, cardId, rating, takenMs))
  handle('study:undo', () => service.undo())
  handle('stats:get', (scope: GraphScope) => service.stats(graphScope(scope)))
  handle('stats:heatmap', (scope: GraphScope) => service.heatmap(graphScope(scope)))
  handle('fsrs:fit', () => service.fsrsFit())
  handle('fsrs:setFitEnabled', (enabled: boolean) => service.setFsrsFitEnabled(enabled))
  handle('fsrs:resetFit', () => service.resetFsrsFit())

  handle('settings:get', () => service.settings())
  handle('settings:set', (key: string, value: unknown) => service.setSetting(key, value))

  // card types, with what plug-ins offer (shared/cardTypes.ts)
  handle('cardTypes:suggest', (front: string, back: string, types: VariantType[]): Promise<Variant[]> => suggestVariants(service, hooks, front, back, types))
  handle('cardTypes:judge', (question: string, expected: string, given: string): Promise<TypedJudgement> => judgeTypedAnswer(service, hooks, question, expected, given))

  return handlers
}
