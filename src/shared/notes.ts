import type { ConfirmQuestion } from './api'

export type NoteEntry = NoteFolder | NoteFile

export interface NoteFolder {
  kind: 'folder'
  path: string
  name: string
  children: NoteEntry[]
}

export interface NoteFile {
  kind: 'note'
  path: string
  name: string
}

export const NOTE_EXTENSION = '.md'

export const noteName = (fileName: string): string =>
  fileName.toLowerCase().endsWith(NOTE_EXTENSION) ? fileName.slice(0, -NOTE_EXTENSION.length) : fileName

export const parentPath = (path: string): string => path.slice(0, Math.max(path.lastIndexOf('/'), 0))

export const isWithin = (path: string, folder: string): boolean => path === folder || path.startsWith(folder + '/')

export const movedPath = (path: string, from: string, to: string): string =>
  isWithin(path, from) ? to + path.slice(from.length) : path

export const allNotes = (entries: NoteEntry[]): NoteFile[] =>
  entries.flatMap((entry) => (entry.kind === 'note' ? [entry] : allNotes(entry.children)))

export const noteCount = (entry: NoteEntry): number =>
  entry.kind === 'note' ? 1 : entry.children.reduce((sum, child) => sum + noteCount(child), 0)

/** The question before a note or folder goes to the Trash, for the system's alert. */
export function trashNoteQuestion(entry: NoteEntry): ConfirmQuestion {
  const notes = noteCount(entry)
  const inside = notes === 0 ? 'The folder is empty.' : `The folder goes with the ${notes === 1 ? 'note' : `${notes} notes`} in it.`
  return {
    message: `Move “${entry.name}” to the Trash?`,
    detail: `${entry.kind === 'folder' ? `${inside} ` : ''}You can put it back from the Trash.`,
    confirmLabel: 'Move to Trash'
  }
}

/** A note that links to another, with the line the link is on. */
export interface NoteBacklink {
  path: string
  name: string
  line: string
}

/** A note found by a search: by its name (`line` null) or by a line of its text (`line` counts from 1). */
export interface NoteMatch {
  path: string
  name: string
  line: number | null
  snippet: string
}

/** A `[[link]]`: the note, then an optional `#heading` and `|shown text`. */
const WIKI_LINK = /\[\[([^[\]|#\n]+)((?:#[^[\]|\n]*)?(?:\|[^[\]\n]*)?)\]\]/g

export const linkTargets = (text: string): string[] => [...text.matchAll(WIKI_LINK)].map((match) => match[1].trim())

/** The note a `[[link]]` means: the one at that path in the notes folder, or else one by that name. */
export const linkedNote = (notes: NoteFile[], link: string): NoteFile | undefined => {
  const wanted = noteName(link.trim()).toLowerCase()
  return notes.find((n) => noteName(n.path).toLowerCase() === wanted) ?? notes.find((n) => n.name.toLowerCase() === wanted)
}

/**
 * `text` with its links following the notes that got a new path. `before` is the notes as they were, and `moved`
 * gives a note's path now. A link by name stays a link by name, one by path stays one by path.
 */
export function relink(text: string, before: NoteFile[], moved: (path: string) => string): string {
  return text.replace(WIKI_LINK, (link, target: string, rest: string) => {
    const note = linkedNote(before, target)
    if (!note) return link
    const to = moved(note.path)
    if (to === note.path) return link
    const next = noteName(target.includes('/') ? to : to.split('/').at(-1)!)
    return next.toLowerCase() === noteName(target.trim()).toLowerCase() ? link : `[[${next}${rest}]]`
  })
}

/** Where a note's relative address (an image beside it) is in the notes folder; null when it leaves the folder. */
export function resolveNotePath(notePath: string, relative: string): string | null {
  const parts = parentPath(notePath).split('/').filter(Boolean)
  for (const part of relative.split('/')) {
    if (part === '' || part === '.') continue
    if (part !== '..') parts.push(part)
    else if (parts.pop() === undefined) return null
  }
  return parts.join('/')
}

export const NOTE_IMAGE_TYPES: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp'
}
export const NOTE_IMAGE_BYTES = 15 * 1024 * 1024

export const wordCount = (text: string): number => text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0
