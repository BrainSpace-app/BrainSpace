import type { ImportProgress, ImportResult } from '../shared/api'
import { AnkiPackageError, readCollection, readMediaFiles, type OpenCollection } from './apkg'
import type { Store } from './db'
import { renameMediaRefs, type MediaFiles } from './media'

const IMAGE_BATCH = 100
const CARD_BATCH = 500
const MAX_UNWRITTEN_IMAGE_BYTES = 64 * 1024 * 1024

interface ImportOptions {
  open?: OpenCollection
  /** Called with the names of each batch of images before they are saved, e.g. to load the files of those names
   * that are there already, to compare them (mobile/src). */
  beforeImages?: (names: string[]) => Promise<void>
  /** Called after each batch of images, e.g. to write the ones `media` keeps in memory (mobile/src). */
  afterImages?: () => Promise<void>
}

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
  { name, ...options }: ImportOptions & { name?: string } = {}
): Promise<ImportResult> {
  try {
    return await importPackage(data, store, media, onProgress, options)
  } catch (e) {
    if (name && e instanceof AnkiPackageError) throw new Error(e.messageFor(name), { cause: e })
    throw e
  }
}

async function importPackage(
  data: Uint8Array,
  store: Store,
  media: MediaFiles,
  onProgress: (progress: ImportProgress) => void,
  { open, beforeImages, afterImages }: ImportOptions
): Promise<ImportResult> {
  onProgress({ phase: 'reading', done: 0, total: 1 })
  await pause()
  const { rows, skipped, media: wanted } = readCollection(data, open)
  onProgress({ phase: 'reading', done: 1, total: 1 })
  await pause()

  // images first, so the cards can refer to the names they were stored under
  const entries = [...wanted]
  const renamed = new Map<string, string>()
  for (let i = 0; i < entries.length; i += IMAGE_BATCH) {
    const batch = new Map(entries.slice(i, i + IMAGE_BATCH))
    await beforeImages?.([...batch.values()])
    let unwrittenBytes = 0
    for (const image of readMediaFiles(data, batch)) {
      const stored = media.save(image.name, image.data)
      if (stored !== image.name) renamed.set(image.name, stored)
      unwrittenBytes += image.data.length
      if (unwrittenBytes >= MAX_UNWRITTEN_IMAGE_BYTES) {
        await afterImages?.()
        unwrittenBytes = 0
      }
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
