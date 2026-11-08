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
