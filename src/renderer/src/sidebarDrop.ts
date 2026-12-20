import { importDropped, splitImportable } from './importFiles'
import type { ImportedIntoFolder } from '../../shared/spaceFile'
import { countFiles, readDropped, writeDropped, type Dropped, type Failed, type Writer } from './droppedFiles'
import { notesChanged } from './noteSession'
import { removeCopies } from './undoFiles'
import { plural, type Notify } from './util'

export interface CopyTracker {
  start(name: string, files: number): { step(n: number): void; end(): void }
}

const folderLabel = (folder: string): string => (folder ? `“${folder.split('/').at(-1)!}”` : 'Contents')

const itemLabel = (path: string): string => path.split('/').at(-1) ?? path

function reportFailed(failed: readonly Failed[], notify: Notify): void {
  if (!failed.length) return
  const first = `${failed[0].name}: ${failed[0].error}`
  notify(failed.length === 1 ? first : `${plural(failed.length, 'file')} could not be copied, e.g. ${first}`, 'error')
}

export async function copyDroppedFiles(
  dropped: readonly { file: File | null; entry: FileSystemEntry | null }[],
  targetFolder: string,
  opts: {
    copy: CopyTracker
    notify: Notify
    onDone?: (made: string[]) => Promise<void> | void
    onRemoved?: (removed: string[]) => void
    /** Deck files, space files and Anki packages are imported into the folder, not copied; this says what they made. */
    onImported?: (result: ImportedIntoFolder) => void
  }
): Promise<string[]> {
  const { imports, rest } = splitImportable(dropped)
  if (imports.length) {
    await importDropped(imports, targetFolder, opts.onImported ?? (() => {}), opts.notify)
    dropped = rest
  }
  let items: Dropped[]
  try {
    items = await readDropped(dropped)
  } catch (e) {
    opts.notify(e instanceof Error ? e.message : String(e), 'error')
    return []
  }
  if (!items.length) return []

  const writer: Writer = {
    createFolder: (parent, name) => window.api.createNoteFolder(parent, name),
    saveFile: (into, name, base64) => window.api.saveNoteFile(into, name, base64)
  }
  const job = opts.copy.start(items.length === 1 ? items[0].name : `${items.length} items`, countFiles(items))
  const failed: Failed[] = []
  const made: string[] = []

  try {
    for (const item of items) {
      const path = await writeDropped(item, targetFolder, writer, (n) => job.step(n), failed)
      if (path !== null) made.push(path)
    }
    reportFailed(failed, opts.notify)
    if (!made.length) return []

    notesChanged()
    await opts.onDone?.(made)

    const what = made.length === 1 ? `“${itemLabel(made[0])}”` : `${made.length} items`
    const suffix = failed.length ? ` (${plural(failed.length, 'file')} failed)` : ''
    opts.notify(`Added ${what} to ${folderLabel(targetFolder)}${suffix}`, 'ok', async () => {
      await removeCopies(made)
      opts.onRemoved?.(made)
      notesChanged()
      await opts.onDone?.([])
    })
    return made
  } finally {
    job.end()
  }
}
