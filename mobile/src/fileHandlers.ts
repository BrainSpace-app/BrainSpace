import type { DeckFileChoices, DeckFileOptions, DeckFilePreview, DeckFileResult, ImportProgress, ImportResult } from '../../src/shared/api'
import type { OpenCollection } from '../../src/main/apkg'
import type { Store } from '../../src/main/db'
import { deckFilePreview, fileInfo, planImport, readDeckFile, writeDeckFile, type DeckFile } from '../../src/main/deckFile'
import { importApkgFile } from '../../src/main/importApkg'
import type { Service } from '../../src/main/service'
import type { Handlers } from '../../src/main/serviceHandlers'
import { MemoryMedia } from './memoryMedia'

/** What the database worker asks the window for (mobile/src/bridge.ts answers it). */
export interface MediaHost {
  /** The files in the media folder: name -> size in bytes. */
  list(): Promise<Map<string, number>>
  read(names: string[]): Promise<Map<string, Uint8Array>>
  write(files: Map<string, Uint8Array>): Promise<void>
}

/** What `mobile:packDeck` gives the window to share. */
export interface PackedDeck {
  bytes: Uint8Array
  count: number
  deckName: string
}

/**
 * The worker's handlers for deck files and Anki packages. The window picks and shares the files and gives the worker
 * their bytes; the worker reads and writes the database, with the media folder through `host`.
 */
export function fileHandlers(
  { service, store, host, emit, openCollection }: {
    service: Service
    store: Store
    host: MediaHost
    emit: (event: string, payload: unknown) => void
    /** Opens Anki's collection from its bytes, with SQLite-WASM (sqliteWasm.ts). */
    openCollection: OpenCollection
  }
): Handlers {
  /** Runs a step that only reads; if it read images that were not loaded, loads them and runs it again. */
  const withImages = async <T>(step: (media: MemoryMedia) => T): Promise<{ value: T; loaded: string[] }> => {
    const existing = await host.list()
    const first = new MemoryMedia(existing)
    const value = step(first)
    const loaded = [...first.wanted]
    if (loaded.length === 0) return { value, loaded }
    return { value: step(new MemoryMedia(existing, await host.read(loaded))), loaded }
  }

  const pack = (deckId: number, options: DeckFileOptions, app: string) => withImages((media) => service.packDeck(media, deckId, options, app))

  let opened: { token: number; file: DeckFile; images: string[] } | null = null
  let lastToken = 0
  let importingAnki = false

  return {
    'data:deckFileInfo': async (deckId: number, options: DeckFileOptions) => {
      const { value: file } = await pack(deckId, options, '')
      return fileInfo(file, writeDeckFile(file).length)
    },

    'mobile:packDeck': async (deckId: number, options: DeckFileOptions, app: string): Promise<PackedDeck> => {
      const deck = service.decks().find((d) => d.id === deckId)
      if (!deck) throw new Error('That deck does not exist')
      const { value: file } = await pack(deckId, options, app)
      return { bytes: writeDeckFile(file), count: file.cards.length, deckName: deck.name }
    },

    'mobile:openDeckFile': async (bytes: Uint8Array, fileName: string): Promise<DeckFilePreview> => {
      const { file, skipped } = readDeckFile(bytes)
      // the import reads the same images of the cards here as the plan
      const { value: plan, loaded } = await withImages((media) => planImport(store, media, file))
      opened = { token: ++lastToken, file, images: loaded }
      return deckFilePreview(opened.token, fileName, file, skipped, plan)
    },

    'data:importDeckFile': async (token: number, choices: DeckFileChoices): Promise<DeckFileResult> => {
      if (!opened || opened.token !== token) throw new Error('Open the deck file again to import it')
      const { file, images } = opened
      const media = new MemoryMedia(await host.list(), await host.read(images))
      const result = await service.importDeckFile(media, file, choices, (progress) => emit('deckFile:progress', progress))
      try {
        await host.write(media.takeWritten())
      } catch (e) {
        // the cards would show missing images
        service.undoChange(result.undoToken)
        throw new Error(`The deck was not imported: its images could not be saved (${e instanceof Error ? e.message : String(e)})`, { cause: e })
      }
      if (opened?.token === token) opened = null
      return result
    },

    'mobile:importApkg': async (bytes: Uint8Array): Promise<ImportResult> => {
      if (importingAnki) throw new Error('An Anki package is being imported already. Wait until it is done.')
      importingAnki = true
      const send = (progress: ImportProgress): void => emit('import:progress', progress)
      try {
        const media = new MemoryMedia(await host.list())
        const beforeImages = async (names: string[]): Promise<void> => {
          const unloaded = media.unloaded(names)
          if (unloaded.length) media.load(await host.read(unloaded))
        }
        // each batch of images is written before the next is read, so a large package is not held in memory twice
        const afterImages = (): Promise<void> => host.write(media.takeWritten())
        return await importApkgFile(bytes, store, media, send, { open: openCollection, beforeImages, afterImages })
      } finally {
        importingAnki = false
        send({ phase: 'done', done: 1, total: 1 })
      }
    }
  }
}
