import { App } from '@capacitor/app'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import type { DeckFileOptions, DeckFilePreview, ExportResult, ImportResult } from '../shared/api'
import { extensionOf } from '../shared/mediaNames'
import type { PackedDeck } from './fileHandlers'
import { toBase64 } from './media'

// Deck files and Anki packages in the mobile app's window: picking a file to import and sharing a deck file. The
// database work runs in the worker (fileHandlers.ts), which gets the files' bytes.

type ToWorker = (channel: string, args: unknown[]) => Promise<unknown>

const ANKI_EXTENSIONS = ['apkg', 'colpkg']

/** A file the user picks with the system's file picker, or null when cancelled. */
function pickFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    // no `accept`: Android knows no MIME type for .bsdeck and .apkg, and would grey them out
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null))
    input.addEventListener('cancel', () => resolve(null))
    input.click()
  })
}

/** The picked file's bytes, or null when cancelled; throws for a file of another type. */
async function pickBytes(extensions: string[], kind: string): Promise<{ name: string; bytes: Uint8Array } | null> {
  const file = await pickFile()
  if (!file) return null
  const extension = extensionOf(file.name).toLowerCase().slice(1)
  if (!extensions.includes(extension)) throw new Error(`Choose ${kind} (${extensions.map((e) => `.${e}`).join(', ')})`)
  return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }
}

const isAnkiPackage = (name: string): boolean => ANKI_EXTENSIONS.includes(extensionOf(name).toLowerCase().slice(1))

const safeFileName = (name: string): string => name.replace(/[/\\:*?"<>|]/g, '-').trim() || 'BrainSpace'

async function appVersion(): Promise<string> {
  try {
    return (await App.getInfo()).version
  } catch {
    return ''
  }
}

const isCancel = (e: unknown): boolean => e instanceof Error && /cancel/i.test(e.message)

/** The `data:` channels the window answers itself. */
export function fileChannels(toWorker: ToWorker) {
  const importApkg = (bytes: Uint8Array): Promise<ImportResult> => toWorker('mobile:importApkg', [bytes]) as Promise<ImportResult>

  return {
    'data:openDeckFile': async (fromFinder?: boolean): Promise<DeckFilePreview | { anki: ImportResult } | null> => {
      if (fromFinder) return null
      // Import deck file takes Anki packages too, as on the desktop
      const picked = await pickBytes(['bsdeck', ...ANKI_EXTENSIONS], 'a deck file')
      if (!picked) return null
      if (isAnkiPackage(picked.name)) return { anki: await importApkg(picked.bytes) }
      return (await toWorker('mobile:openDeckFile', [picked.bytes, picked.name])) as DeckFilePreview
    },

    'data:exportDeckFile': async (deckId: number, options: DeckFileOptions): Promise<ExportResult | null> => {
      const packed = (await toWorker('mobile:packDeck', [deckId, options, await appVersion()])) as PackedDeck
      const name = options.cardIds?.length ? `${packed.deckName} (${options.cardIds.length === 1 ? 'card' : 'cards'})` : packed.deckName
      const path = `${safeFileName(name)}.bsdeck`
      const { uri } = await Filesystem.writeFile({ path, data: toBase64(packed.bytes), directory: Directory.Cache })
      try {
        await Share.share({ title: name, files: [uri] })
      } catch (e) {
        if (isCancel(e)) return null
        throw e
      }
      return { count: packed.count, path }
    },

    'data:importApkg': async (): Promise<ImportResult | null> => {
      const picked = await pickBytes(ANKI_EXTENSIONS, 'an Anki package')
      return picked ? importApkg(picked.bytes) : null
    }
  }
}
