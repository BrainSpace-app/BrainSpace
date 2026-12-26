import { useSyncExternalStore } from 'react'
import { errorMessage } from './util'

// One history of what can be undone, for the whole window: the changes made in spaces, and what a toast offers to
// undo (a deleted or forgotten deck, an assistant's change) while the toast shows, since those put cards back as
// they were then. The undo shortcut and a toast's Undo both take from it, so nothing is undone twice; the newest is
// undone first.

export interface Undoable {
  /** What was done, as a toast says it: "Moved “Verbs” into “Week 1”". */
  label: string
  undo: () => Promise<void> | void
  /** The folder of the space the change was made in; the shortcut undoes it only there. */
  space?: string
}

const LIMIT = 100
let history: readonly Undoable[] = []
const listeners = new Set<() => void>()

const set = (next: readonly Undoable[]): void => {
  history = next
  listeners.forEach((listener) => listener())
}

export function pushUndo(entry: Undoable): Undoable {
  set([...history, entry].slice(-LIMIT))
  return entry
}

export const latestUndo = (): Undoable | undefined => history.at(-1)

/** Takes an entry off the history without undoing it. */
export function dropUndo(entry: Undoable): void {
  if (history.includes(entry)) set(history.filter((e) => e !== entry))
}

/** Takes an entry off the history and undoes it, the newest by default; undefined when it is not there (any more). */
export async function runUndo(entry: Undoable | undefined = latestUndo()): Promise<Undoable | undefined> {
  if (!entry || !history.includes(entry)) return undefined
  set(history.filter((e) => e !== entry))
  await entry.undo()
  return entry
}

export function clearUndo(): void {
  set([])
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** The change the undo shortcut would take back now. */
export const useLatestUndo = (): Undoable | undefined => useSyncExternalStore(subscribe, latestUndo)

/** Undoes the newest change and says so, or why it could not be undone. */
export async function undoLatest(notify: (message: string, kind?: 'ok' | 'error') => void): Promise<void> {
  try {
    const done = await runUndo()
    if (done) notify(`Undone: ${done.label}`)
  } catch (e) {
    notify(errorMessage(e), 'error')
  }
}
