/**
 * The notes that are open (one in each pane of the split view), for the sidebar: renaming or moving notes rewrites
 * the links in other notes' files, so their typing is saved first and their text read again afterwards.
 */
export interface OpenNote {
  save(): Promise<void>
  reread(): Promise<void>
}

const open = new Set<OpenNote>()

/** Returns the function that closes it again. */
export function setOpenNote(note: OpenNote): () => void {
  open.add(note)
  return () => void open.delete(note)
}

export const saveOpenNote = async (): Promise<void> => void (await Promise.all([...open].map((note) => note.save())))
export const rereadOpenNote = async (): Promise<void> => void (await Promise.all([...open].map((note) => note.reread())))

/** Typing that could not be saved when its note was left (#207), shown again when the note opens. */
const unsaved = new Map<string, string>()
export const keepUnsaved = (path: string, text: string): void => void unsaved.set(path, text)
export function takeUnsaved(path: string): string | null {
  const text = unsaved.get(path) ?? null
  unsaved.delete(path)
  return text
}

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
