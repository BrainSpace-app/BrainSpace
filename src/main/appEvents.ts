import type { DeckOpenedEvent, FolderOpenedEvent, StudyEndedEvent } from '../shared/plugins'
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

function folderOpened(payload: unknown): FolderOpenedEvent {
  if (!isRecord(payload) || typeof payload.path !== 'string' || payload.path === '' || typeof payload.space !== 'boolean') {
    throw new Error('folder.opened needs a path and whether it is a space')
  }
  return { path: payload.path, space: payload.space }
}

function studyEnded(payload: unknown): StudyEndedEvent {
  if (
    !isRecord(payload) ||
    (payload.deckId !== null && !isDeckId(payload.deckId)) ||
    !Array.isArray(payload.deckIds) ||
    !payload.deckIds.every(isDeckId) ||
    !Number.isInteger(payload.answered) ||
    (payload.answered as number) < 0
  ) {
    throw new Error('study.ended needs a deckId (null for a list of decks), the deckIds studied and the number of cards answered')
  }
  return { deckId: payload.deckId, deckIds: payload.deckIds, answered: payload.answered as number }
}

const EVENTS = { 'deck.opened': deckOpened, 'folder.opened': folderOpened, 'study.ended': studyEnded } as const

/** Passes an event of the window to the plug-ins; throws for a name that is not allowed or a payload that is not valid. */
export function windowEvent(hooks: Hooks, name: unknown, payload: unknown): void {
  if (typeof name !== 'string' || !Object.hasOwn(EVENTS, name)) throw new Error(`The window may not report ${String(name)}`)
  const point = name as keyof typeof EVENTS
  announce(hooks, point, { ...EVENTS[point](payload) })
}
