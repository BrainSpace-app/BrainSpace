import type { DeckOpenedEvent, StudyEndedEvent } from '../shared/plugins'
import type { Hooks } from './hooks'
import { announce } from './pluginEvents'

// What the window reports to plug-ins over `app:event`: only the events that happen in the window, checked, and sent on
// without waiting. No Electrobun import.

const isDeckId = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

function deckOpened(payload: unknown): DeckOpenedEvent {
  if (!isRecord(payload) || (payload.deckId !== null && !isDeckId(payload.deckId))) throw new Error('deck.opened needs a deckId (a deck’s id, or null for all decks)')
  return { deckId: payload.deckId }
}

function studyEnded(payload: unknown): StudyEndedEvent {
  if (!isRecord(payload) || !isDeckId(payload.deckId) || !Number.isInteger(payload.answered) || (payload.answered as number) < 0) {
    throw new Error('study.ended needs a deckId and the number of cards answered')
  }
  return { deckId: payload.deckId, answered: payload.answered as number }
}

const EVENTS = { 'deck.opened': deckOpened, 'study.ended': studyEnded } as const

/** Passes an event of the window to the plug-ins; throws for a name that is not allowed or a payload that is not valid. */
export function windowEvent(hooks: Hooks, name: unknown, payload: unknown): void {
  if (typeof name !== 'string' || !Object.hasOwn(EVENTS, name)) throw new Error(`The window may not report ${String(name)}`)
  const point = name as keyof typeof EVENTS
  announce(hooks, point, { ...EVENTS[point](payload) })
}
