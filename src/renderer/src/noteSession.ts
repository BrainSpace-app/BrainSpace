/**
 * The note that is open, for the sidebar: renaming or moving notes rewrites the links in other notes' files, so
 * the open note's typing is saved first and its text read again afterwards.
 */
export interface OpenNote {
  save(): Promise<void>
  reread(): Promise<void>
}

let open: OpenNote | null = null

/** Returns the function that closes it again. */
export function setOpenNote(note: OpenNote): () => void {
  open = note
  return () => {
    if (open === note) open = null
  }
}

export const saveOpenNote = (): Promise<void> => open?.save() ?? Promise.resolve()
export const rereadOpenNote = (): Promise<void> => open?.reread() ?? Promise.resolve()

const CHANGED = 'brainspace:notes-changed'

/** A note was renamed outside the sidebar's tree, which lists the notes again. */
export const notesChanged = (): void => void window.dispatchEvent(new Event(CHANGED))
export function onNotesChanged(listener: () => void): () => void {
  window.addEventListener(CHANGED, listener)
  return () => window.removeEventListener(CHANGED, listener)
}

/** Notes were changed behind the window's back (a plug-in): the tree lists them again and the open note is read again, unless it holds unsaved typing. */
export function notesChangedElsewhere(): void {
  notesChanged()
  void rereadOpenNote().catch(() => {})
}

/** How often a window that shows looks for notes and files changed outside the app. */
const LOOK_MS = 4000

/**
 * Calls `listener` whenever notes or files may have changed: in the app (`notesChanged`), when the window comes back,
 * and every few seconds while it shows, for what changes in Finder or another editor next to it (the notes folder
 * is not watched: a recursive watcher fails when the folder is moved, and is not there everywhere). Returns how to
 * stop.
 */
export function onNotesMaybeChanged(listener: () => void, every = LOOK_MS): () => void {
  const look = (): void => {
    if (document.visibilityState === 'visible') listener()
  }
  window.addEventListener(CHANGED, listener)
  window.addEventListener('focus', look)
  document.addEventListener('visibilitychange', look)
  const timer = setInterval(look, every)
  return () => {
    window.removeEventListener(CHANGED, listener)
    window.removeEventListener('focus', look)
    document.removeEventListener('visibilitychange', look)
    clearInterval(timer)
  }
}

/** The value read anew, or the one there was when nothing in it changed, so that what shows it is not drawn again. */
export const unlessSame = <T,>(next: T) => (now: T): T => (JSON.stringify(now) === JSON.stringify(next) ? now : next)
