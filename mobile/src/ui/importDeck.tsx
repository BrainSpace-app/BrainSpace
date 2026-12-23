import { useCallback, useRef, useState, type ReactNode } from 'react'
import type { DeckFilePreview, DeckInfo } from '../../../src/shared/api'
import { ImportDeckFileDialog } from '../../../src/renderer/src/components/DeckFileDialogs'
import { ImportProgressOverlay } from '../../../src/renderer/src/components/ImportProgress'
import { errorMessage, plural, type Notify } from '../../../src/renderer/src/util'

interface DeckImport {
  importDeck: () => void
  opening: boolean
  dialog: ReactNode
  handleBack: () => boolean
}

/**
 * Importing a deck from the Files app: an Anki package goes in at once; a BrainSpace deck file first shows what it
 * brings, in the desktop's dialog.
 */
export function useImport(decks: DeckInfo[], notify: Notify, reload: () => Promise<void>): DeckImport {
  const [preview, setPreview] = useState<DeckFilePreview | null>(null)
  const [opening, setOpening] = useState(false)
  const busy = useRef(false)

  const importDeck = (): void => {
    if (busy.current) return
    busy.current = true
    setOpening(true)
    window.api
      .openDeckFile()
      .then(async (opened) => {
        if (!opened) return
        if ('anki' in opened) {
          notify(`Imported ${plural(opened.anki.added, 'card')}`)
          await reload()
        } else if ('token' in opened) setPreview(opened)
      })
      .catch((e: unknown) => notify(errorMessage(e), 'error'))
      .finally(() => {
        busy.current = false
        setOpening(false)
      })
  }

  const handleBack = useCallback((): boolean => {
    if (busy.current) return true
    if (!preview) return false
    setPreview(null)
    return true
  }, [preview])

  const dialog = (
    <>
      {opening && <ImportProgressOverlay />}
      {preview && (
        <ImportDeckFileDialog
          preview={preview}
          decks={decks}
          notify={notify}
          onClose={() => setPreview(null)}
          onImported={reload}
          onUndone={reload}
          onBusy={(now) => {
            busy.current = now
          }}
        />
      )}
    </>
  )
  return { importDeck, opening, dialog, handleBack }
}
