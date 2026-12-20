import { createWriteStream, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ImportResult } from '../shared/api'
import { SPACE_EXTENSION, isImportable, type ImportedIntoFolder } from '../shared/spaceFile'
import { EXTENSION, readDeckFile } from './deckFile'
import type { MediaStore } from './media'
import type { Notes } from './notes'
import type { FolderImport, Service } from './service'
import { applySpaceFile, readSpaceFile } from './spaceFile'

export interface ImportIntoArguments {
  /** The file on this computer: a deck file, a space file, or an Anki package. */
  path: string
  /** The folder the decks and folders go into ('' for the top level). */
  into: string
  service: Service
  media: MediaStore
  notes: Notes
  importAnki: (file: string) => Promise<ImportResult>
}

/**
 * Imports a file into a folder, whatever it is: a deck file puts its deck in the folder, a space file makes a folder (and
 * a space) in it, an Anki package puts the decks it makes in it. No Electrobun import.
 */
export async function importIntoFolder({ path, into, service, media, notes, importAnki }: ImportIntoArguments): Promise<ImportedIntoFolder> {
  if (into) notes.ensureFolder(into)
  const extension = extname(path).slice(1).toLowerCase()

  if (extension === SPACE_EXTENSION) {
    return applySpaceFile({ file: readSpaceFile(readFileSync(path)), into, service, media, notes })
  }
  if (extension === EXTENSION) {
    const { file } = readDeckFile(readFileSync(path))
    const done: FolderImport = { decks: [], folder: null }
    const result = await service.importDeckInto(media, file, into || null, () => notes.tree(), done)
    const name = service.decks().find((d) => d.id === result.deckId)?.name ?? file.decks[0]?.name ?? 'the deck'
    return { kind: 'deck', name, into, folder: null, isSpace: false, deckIds: [result.deckId], cards: result.added, stayed: result.stayed ? 1 : 0, undoToken: service.rememberFolderImport(done), skipped: [] }
  }
  if (extension === 'apkg' || extension === 'colpkg') {
    const before = new Set(service.decks().map((d) => d.id))
    const result = await importAnki(path)
    const made = service.decks().filter((d) => !before.has(d.id))
    // subdecks stay below their decks, which become folders where they are filed (Service.foldersFromSubdecks)
    for (const deck of made) if (deck.parentId === null) service.moveDeckToFolder(deck.id, into || null, notes.tree())
    return { kind: 'anki', name: path.split(/[/\\]/).at(-1) ?? 'the package', into, folder: null, isSpace: false, deckIds: made.map((d) => d.id), cards: result.added, stayed: 0, undoToken: null, skipped: [] }
  }
  throw new Error(`BrainSpace cannot import “${path.split(/[/\\]/).at(-1) ?? path}”: it takes deck files (.bsdeck), space files (.bsspace) and Anki packages`)
}

/** A file that arrives as a stream (one dropped into the window): written to a temporary folder, imported, and removed again. */
export async function importFromStream(args: Omit<ImportIntoArguments, 'path'> & { name: string; body: Readable }): Promise<ImportedIntoFolder> {
  const name = basename(args.name.replace(/\\/g, '/'))
  if (!isImportable(name)) throw new Error(`BrainSpace cannot import “${name}”: it takes deck files (.bsdeck), space files (.bsspace) and Anki packages`)
  const folder = mkdtempSync(join(tmpdir(), 'brainspace-import-'))
  try {
    const path = join(folder, name)
    await pipeline(args.body, createWriteStream(path))
    return await importIntoFolder({ ...args, path })
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}
