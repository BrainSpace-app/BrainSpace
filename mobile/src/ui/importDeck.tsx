import { useState, type ReactNode } from 'react'
import type { DeckFilePreview, DeckInfo } from '../../../src/shared/api'
import { ImportDeckFileDialog } from '../../../src/renderer/src/components/DeckFileDialogs'
import { errorMessage, plural, type Notify } from '../../../src/renderer/src/util'

/**
 * Importing a deck from the Files app: an Anki package goes in at once; a BrainSpace deck file first shows what it
 * brings, in the desktop's dialog.
 */
export function useImport(decks: DeckInfo[], notify: Notify, onImported: () => Promise<void>): { importDeck: () => void; dialog: ReactNode } {
  const [preview, setPreview] = useState<DeckFilePreview | null>(null)
  const importDeck = (): void => {
    window.api
      .openDeckFile()
      .then(async (opened) => {
        if (!opened) return
        if ('anki' in opened) {
          await onImported()
          notify(`Imported ${plural(opened.anki.added, 'card')}`)
        } else if ('token' in opened) setPreview(opened)
      })
      .catch((e: unknown) => notify(errorMessage(e), 'error'))
  }
  const dialog = preview && (
    <ImportDeckFileDialog
      preview={preview}
      decks={decks}
      notify={notify}
      onClose={() => setPreview(null)}
      onImported={async () => {
        setPreview(null)
        await onImported()
      }}
      onUndone={onImported}
    />
  )
  return { importDeck, dialog }
}
