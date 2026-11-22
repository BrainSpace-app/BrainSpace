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
