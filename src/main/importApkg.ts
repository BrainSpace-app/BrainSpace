import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import type { ImportProgress, ImportResult } from '../shared/api'
import { AnkiPackageError, readCollection, readMediaFiles } from './apkg'
import type { Store } from './db'
import { renameMediaRefs, type MediaStore } from './media'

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
  file: string,
  store: Store,
  media: MediaStore,
  onProgress: (progress: ImportProgress) => void
): Promise<ImportResult> {
  try {
    return await importPackage(file, store, media, onProgress)
  } catch (e) {
    if (e instanceof AnkiPackageError) throw new Error(e.messageFor(basename(file)), { cause: e })
    throw e
  }
}

async function importPackage(
  file: string,
  store: Store,
  media: MediaStore,
  onProgress: (progress: ImportProgress) => void
): Promise<ImportResult> {
  onProgress({ phase: 'reading', done: 0, total: 1 })
  await pause()
  const data = readFileSync(file)
  const { rows, skipped, media: wanted } = readCollection(data)
  onProgress({ phase: 'reading', done: 1, total: 1 })
  await pause()

  // images first, so the cards can refer to the names they were stored under
  const entries = [...wanted]
  const renamed = new Map<string, string>()
  for (let i = 0; i < entries.length; i += IMAGE_BATCH) {
    for (const image of readMediaFiles(data, new Map(entries.slice(i, i + IMAGE_BATCH)))) {
      const stored = media.save(image.name, image.data)
      if (stored !== image.name) renamed.set(image.name, stored)
    }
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
