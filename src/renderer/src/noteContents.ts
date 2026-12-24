import { useEffect, useMemo, useState } from 'react'
import type { NoteEntry } from '../../shared/notes'
import type { PdfFile } from '../../shared/pdfs'
import { isAttachmentPath } from './dragItem'
import { notesChanged, onNotesChanged } from './noteSession'
import { useSharedSpaces, withPlaceNames } from './sharedSpaces'

export interface NoteContents {
  notes: NoteEntry[]
  pdfs: PdfFile[]
  /** The other files in the notes folder, without the notes' attachments. */
  files: { path: string; name: string; bytes: number }[]
}

/** How often a page that asks for it looks for files changed outside the app. */
const POLL_MS = 4000

let current: NoteContents | null = null
let generation = 0
let running: Promise<void> | null = null
let queued: Promise<void> | null = null
const listeners = new Set<(contents: NoteContents | null) => void>()
let pollers = 0
let stopWatching: (() => void) | null = null
let stopPolling: (() => void) | null = null

const sameOr = <T>(before: T | undefined, after: T): T => (before !== undefined && JSON.stringify(before) === JSON.stringify(after) ? before : after)

const read = <T>(call: () => Promise<T>, otherwise: T): Promise<T> => Promise.resolve().then(call).catch(() => otherwise)

async function load(): Promise<void> {
  const at = generation
  const [notes, pdfs, files] = await Promise.all([
    read(() => window.api.noteTree(), current?.notes ?? []),
    read(() => window.api.pdfList(''), current?.pdfs ?? []),
    read(() => window.api.noteFiles(''), current?.files ?? [])
  ])
  if (at !== generation) return
  const next: NoteContents = {
    notes: sameOr(current?.notes, notes),
    pdfs: sameOr(current?.pdfs, pdfs),
    files: sameOr(current?.files, files.filter((file) => !isAttachmentPath(file.path)))
  }
  if (current && next.notes === current.notes && next.pdfs === current.pdfs && next.files === current.files) return
  current = next
  for (const listener of listeners) listener(next)
}

/**
 * Reads the notes, PDFs and files of the notes folder again, once for everything that shows them. A call while a
 * read runs makes one more read after it, as what changed may have come too late for the running one.
 */
export function reloadNoteContents(): Promise<void> {
  const at = generation
  if (!running) {
    running = load().finally(() => {
      if (at === generation) running = null
    })
    return running
  }
  queued ??= running.then(() => {
    if (at !== generation) return
    queued = null
    return reloadNoteContents()
  })
  return queued
}

function watch(): void {
  const reload = (): void => void reloadNoteContents()
  const stopChanges = onNotesChanged(reload)
  window.addEventListener('focus', reload)
  stopWatching = () => {
    stopChanges()
    window.removeEventListener('focus', reload)
  }
  reload()
}

function poll(): void {
  const look = (): void => {
    if (document.visibilityState === 'visible') void reloadNoteContents()
  }
  document.addEventListener('visibilitychange', look)
  const timer = setInterval(look, POLL_MS)
  stopPolling = () => {
    document.removeEventListener('visibilitychange', look)
    clearInterval(timer)
  }
}

function resetContents(): void {
  generation++
  current = null
  running = null
  queued = null
}

export function notesFolderChanged(): void {
  resetContents()
  for (const listener of listeners) listener(null)
  notesChanged()
}

/**
 * The notes, PDFs and other files of the notes folder, read once for all components that show them and again when
 * notes change or the window comes back; null until first read. `poll` also looks every few seconds, for files
 * changed in Finder or another editor.
 */
export function useNoteContents({ poll: polls = false } = {}): NoteContents | null {
  const [contents, setContents] = useState(current)
  useEffect(() => {
    listeners.add(setContents)
    if (!stopWatching) watch()
    else setContents(current)
    return () => {
      listeners.delete(setContents)
      if (!listeners.size) {
        stopWatching?.()
        stopWatching = null
        resetContents()
      }
    }
  }, [])
  useEffect(() => {
    if (!polls) return
    if (pollers++ === 0) poll()
    return () => {
      if (--pollers === 0) {
        stopPolling?.()
        stopPolling = null
      }
    }
  }, [polls])
  const { spaces } = useSharedSpaces()
  return useMemo(() => (contents && spaces.length ? { ...contents, notes: withPlaceNames(contents.notes, spaces) } : contents), [contents, spaces])
}
