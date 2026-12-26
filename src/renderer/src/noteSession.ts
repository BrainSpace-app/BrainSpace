import { isWithin, movedPath } from '../../shared/notes'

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

/**
 * Typing that could not be saved when its note was left (#207), shown again when the note opens. Keyed by the notes
 * folder and the note's path, as another notes folder can have a note of the same name. Each save has a number, so a
 * failed save never brings back text older than one that was saved since, by this or another view of the note.
 */
export interface KeptTyping {
  text: string
  /** The note's text the typing was made on, to tell whether the file changed since. */
  base: string
}

const unsaved = new Map<string, KeptTyping & { save: number }>()
const lastSaved = new Map<string, number>()
let saves = 0

export const noteKey = (folder: string, path: string): string => `${folder}\n${path}`
export const nextSave = (): number => ++saves

export function savedNote(key: string, save: number): void {
  if (save > (lastSaved.get(key) ?? 0)) lastSaved.set(key, save)
  const kept = unsaved.get(key)
  if (kept && kept.save < save) unsaved.delete(key)
}

export function keepUnsaved(key: string, typing: KeptTyping, save: number): void {
  const kept = unsaved.get(key)
  if (save > (lastSaved.get(key) ?? 0) && save > (kept?.save ?? 0)) unsaved.set(key, { ...typing, save })
}

export function takeUnsaved(key: string): KeptTyping | null {
  const kept = unsaved.get(key)
  unsaved.delete(key)
  return kept ? { text: kept.text, base: kept.base } : null
}

/**
 * Kept typing whose note changed since, which could not be saved as a note of its own either. It never goes over the
 * note, so it is kept apart from the numbered saves, which would drop it once the note saves again.
 */
const setAside = new Map<string, KeptTyping[]>()

export function keepSetAside(key: string, typing: KeptTyping): void {
  setAside.set(key, [...(setAside.get(key) ?? []), typing])
}

export function takeSetAside(key: string): KeptTyping[] {
  const waiting = setAside.get(key) ?? []
  setAside.delete(key)
  return waiting
}

/** A note or folder of the notes folder `folder` was renamed or moved: typing kept for the notes in it goes with them. */
export function notesMoved(folder: string, from: string, to: string): void {
  rekey(unsaved, folder, from, to)
  rekey(setAside, folder, from, to)
  rekey(lastSaved, folder, from, to)
}

function rekey<T>(map: Map<string, T>, folder: string, from: string, to: string): void {
  const inFolder = noteKey(folder, '')
  const moved = [...map].filter(([key]) => key.startsWith(inFolder) && isWithin(key.slice(inFolder.length), from))
  for (const [key] of moved) map.delete(key)
  for (const [key, value] of moved) map.set(noteKey(folder, movedPath(key.slice(inFolder.length), from, to)), value)
}

const CHANGED = 'brainspace:notes-changed'

/** A note was renamed outside the sidebar's tree, which lists the notes again. */
export const notesChanged = (): void => void window.dispatchEvent(new Event(CHANGED))
const notesWritten = (): void => void window.dispatchEvent(new CustomEvent(CHANGED, { detail: 'written' }))
export function onNotesWritten(listener: () => void): () => void {
  window.addEventListener(CHANGED, listener)
  return () => window.removeEventListener(CHANGED, listener)
}
export function onNotesChanged(listener: () => void): () => void {
  const heard = (event: Event): void => {
    if (!(event instanceof CustomEvent && event.detail === 'written')) listener()
  }
  window.addEventListener(CHANGED, heard)
  return () => window.removeEventListener(CHANGED, heard)
}

/** Notes were changed behind the window's back (a plug-in): the tree lists them again and the open note is read again, unless it holds unsaved typing. */
export function notesChangedElsewhere(isTreeSame = false): void {
  if (isTreeSame) notesWritten()
  else notesChanged()
  void rereadOpenNote().catch(() => {})
}

const LOOK_MS = 4000
const READ_ANYWAY_MS = 60_000

type Reader = () => unknown

function readerOfChanges(read: Reader): { look: () => Promise<void>; readNow: () => void } {
  let seen: number | null = null
  let readAt = 0
  const readNow = (): void => {
    readAt = Date.now()
    void Promise.resolve(read()).then((done) => {
      if (done === false) seen = null
    })
  }
  const look = async (): Promise<void> => {
    const version = await Promise.resolve()
      .then(() => window.api.notesVersion())
      .catch(() => null)
    if (version !== null && version === seen && Date.now() - readAt < READ_ANYWAY_MS) return
    seen = version
    readNow()
  }
  return { look, readNow }
}

export function lookForNoteChanges(read: Reader, every = LOOK_MS): () => void {
  let isStopped = false
  const { look, readNow } = readerOfChanges(() => (isStopped ? undefined : read()))
  const isVisible = (): boolean => document.visibilityState === 'visible'
  const onShown = (): void => {
    if (isVisible()) readNow()
  }
  document.addEventListener('visibilitychange', onShown)
  const timer = setInterval(() => {
    if (isVisible()) void look()
  }, every)
  return () => {
    isStopped = true
    document.removeEventListener('visibilitychange', onShown)
    clearInterval(timer)
  }
}

export function onNotesMaybeChanged(listener: Reader, every = LOOK_MS): () => void {
  const onFocus = (): void => {
    if (document.visibilityState === 'visible') listener()
  }
  const off = onNotesWritten(listener)
  const stopLooking = lookForNoteChanges(listener, every)
  window.addEventListener('focus', onFocus)
  return () => {
    off()
    stopLooking()
    window.removeEventListener('focus', onFocus)
  }
}

/** The value read anew, or the one there was when nothing in it changed, so that what shows it is not drawn again. */
export const unlessSame = <T,>(next: T) => (now: T): T => (JSON.stringify(now) === JSON.stringify(next) ? now : next)
