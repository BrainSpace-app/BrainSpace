import type { NoteEntry } from '../../shared/notes'
import { isWithin } from '../../shared/notes'

// Taking back what a space made: what was made is only taken away while nothing was put into it since, so undo
// never throws away work. What goes, goes to the Trash (decks: deleted, which their own Undo can take back).

const findEntry = (list: readonly NoteEntry[], path: string): NoteEntry | undefined => {
  for (const entry of list) {
    if (entry.path === path) return entry
    if (entry.kind === 'folder' && isWithin(path, entry.path)) return findEntry(entry.children, path)
  }
  return undefined
}

const nameOf = (path: string): string => path.split('/').at(-1)?.replace(/\.md$/, '') ?? path

/** Moves a folder that was made to the Trash, unless something is in it now. */
export async function removeMadeFolder(path: string): Promise<void> {
  const [tree, files, decks] = await Promise.all([window.api.noteTree(), window.api.noteFiles(path), window.api.decks()])
  const entry = findEntry(tree, path)
  if (!entry) return
  const used = (entry.kind === 'folder' && entry.children.length > 0) || files.length > 0 || decks.some((d) => typeof d.folderPath === 'string' && isWithin(d.folderPath, path))
  if (used) throw new Error(`“${nameOf(path)}” has things in it now, so it stays`)
  await window.api.deleteNote(path)
}

/** Moves a note that was made to the Trash, unless something was written in it. */
export async function removeMadeNote(path: string): Promise<void> {
  let text: string
  try {
    text = await window.api.readNote(path)
  } catch {
    return
  }
  if (text.trim()) throw new Error(`“${nameOf(path)}” has text in it now, so it stays`)
  await window.api.deleteNote(path)
}

/** Deletes a deck that was made, unless it has cards or subdecks now. */
export async function removeMadeDeck(id: number): Promise<void> {
  const decks = await window.api.decks()
  const deck = decks.find((d) => d.id === id)
  if (!deck) return
  if (deck.total > 0 || decks.some((d) => d.parentId === id)) throw new Error(`“${deck.name}” has cards now, so it stays`)
  await window.api.deleteDeck(id)
}

/** Moves files and folders that were copied in to the Trash; they are copies, the originals are where they were. */
export async function removeCopies(paths: readonly string[]): Promise<void> {
  const results = await Promise.allSettled(paths.map((path) => window.api.deleteNote(path)))
  const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')
  if (failed) throw failed.reason instanceof Error ? failed.reason : new Error(String(failed.reason))
}
