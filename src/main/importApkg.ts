import type { ImportProgress, ImportResult } from '../shared/api'
import { NotAnAnkiPackageError, readCollection, readMediaFiles, type OpenCollection } from './apkg'
import type { Store } from './db'
import { renameMediaRefs, type MediaFiles } from './media'

const IMAGE_BATCH = 100
const CARD_BATCH = 500

/** Lets the event loop run, so progress messages go out and the window stays responsive. */
const pause = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

/**
 * Imports an Anki package in steps, reporting progress after each batch. A package can hold
 * thousands of cards and hundreds of MB of images; done in one go, the app would freeze.
 * Cards are added in batches of their own, so a failure can leave part of a package imported;
 * importing it again skips the cards that are already there.
 */
export async function importApkgFile(
  data: Uint8Array,
  store: Store,
  media: MediaFiles,
  onProgress: (progress: ImportProgress) => void,
  { name, open, beforeImages, afterImages }: {
    name?: string
    open?: OpenCollection
    /** Called with the names of each batch of images before they are saved, e.g. to load the files of those names
     * that are there already, to compare them (mobile/src). */
    beforeImages?: (names: string[]) => Promise<void>
    /** Called after each batch of images, e.g. to write the ones `media` keeps in memory (mobile/src). */
    afterImages?: () => Promise<void>
  } = {}
): Promise<ImportResult> {
  onProgress({ phase: 'reading', done: 0, total: 1 })
  await pause()
  const { rows, skipped, media: wanted } = readNamedCollection(data, name, open)
  onProgress({ phase: 'reading', done: 1, total: 1 })
  await pause()

  // images first, so the cards can refer to the names they were stored under
  const entries = [...wanted]
  const renamed = new Map<string, string>()
  for (let i = 0; i < entries.length; i += IMAGE_BATCH) {
    const batch = new Map(entries.slice(i, i + IMAGE_BATCH))
    await beforeImages?.([...batch.values()])
    for (const image of readMediaFiles(data, batch)) {
      const stored = media.save(image.name, image.data)
      if (stored !== image.name) renamed.set(image.name, stored)
    }
    await afterImages?.()
    onProgress({ phase: 'images', done: Math.min(i + IMAGE_BATCH, entries.length), total: entries.length })
    await pause()
  }
  const fixed = renamed.size
    ? rows.map((row) => ({ ...row, front: renameMediaRefs(row.front, renamed), back: renameMediaRefs(row.back, renamed) }))
    : rows

  const result: ImportResult = { added: 0, updated: 0, duplicates: 0, decksCreated: 0, skipped }
  const now = Date.now()
  for (let i = 0; i < fixed.length; i += CARD_BATCH) {
    const r = store.importCards(fixed.slice(i, i + CARD_BATCH), 0, now)
    result.added += r.added
    result.updated += r.updated
    result.duplicates += r.duplicates
    result.decksCreated += r.decksCreated
    onProgress({ phase: 'cards', done: Math.min(i + CARD_BATCH, fixed.length), total: fixed.length })
    await pause()
  }
  return result
}

function readNamedCollection(data: Uint8Array, name: string | undefined, open: OpenCollection | undefined): ReturnType<typeof readCollection> {
  try {
    return readCollection(data, open)
  } catch (e) {
    if (name && e instanceof NotAnAnkiPackageError) throw new Error(`“${name}” is not an Anki package, or it is damaged. Export it from Anki again.`, { cause: e })
    throw e
  }
}
