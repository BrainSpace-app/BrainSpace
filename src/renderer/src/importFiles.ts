import type { ImportedIntoFolder } from '../../shared/spaceFile'
import { isImportable } from '../../shared/spaceFile'
import { plural, errorMessage, type Notify } from './util'

type DroppedItem = { file: File | null; entry: FileSystemEntry | null }

/** What was dropped, split: the files BrainSpace imports (deck files, space files, Anki packages) and everything else. */
export function splitImportable<T extends DroppedItem>(items: readonly T[]): { imports: File[]; rest: T[] } {
  const imports: File[] = []
  const rest: T[] = []
  for (const item of items) {
    if (item.file && !item.entry?.isDirectory && isImportable(item.file.name)) imports.push(item.file)
    else rest.push(item)
  }
  return { imports, rest }
}

const SKIPPED_SHOWN = 3

/** Says what an import made, for the message after it. */
export function importedMessage(result: ImportedIntoFolder): string {
  const where = result.into ? ` into “${result.into.split('/').at(-1)}”` : ''
  const stayed = result.stayed ? `; ${plural(result.stayed, 'deck')} ${result.stayed === 1 ? 'was here already and stays where it is' : 'were here already and stay where they are'}` : ''
  const more = result.skipped.length - SKIPPED_SHOWN
  const skipped = result.skipped.length
    ? `; ${plural(result.skipped.length, 'thing')} did not come in: ${result.skipped.slice(0, SKIPPED_SHOWN).join(', ')}${more > 0 ? ` and ${more} more` : ''}`
    : ''
  if (result.kind === 'space') {
    const noun = result.isSpace ? 'space' : 'folder'
    return `Imported the ${noun} “${result.name}” with ${plural(result.deckIds.length, 'deck')} and ${plural(result.cards, 'card')}${where}${stayed}${skipped}`
  }
  if (result.kind === 'anki') return `Imported ${plural(result.cards, 'card')} from “${result.name}”${where}${skipped}`
  if (result.stayed) return `“${result.name}” was here already and stays where it is (${plural(result.cards, 'new card')})${skipped}`
  return `Imported the deck “${result.name}” (${plural(result.cards, 'card')})${where}${skipped}`
}

/** Imports dropped files into a folder one after the other; each result goes to `onImported`, a failure becomes an error message. */
export async function importDropped(files: readonly File[], into: string, onImported: (result: ImportedIntoFolder) => void, notify: Notify): Promise<void> {
  for (const file of files) {
    try {
      onImported(await window.api.importFileInto(file, file.name, into))
    } catch (e) {
      notify(`Could not import “${file.name}”: ${errorMessage(e)}`, 'error')
    }
  }
}
