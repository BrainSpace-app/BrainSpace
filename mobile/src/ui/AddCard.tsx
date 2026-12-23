import { Dialog } from 'radix-ui'
import { useEffect, useRef, useState } from 'react'
import type { DeckInfo } from '../../../src/shared/api'
import { ChevronsUpDown } from 'lucide-react'
import { errorMessage, type Notify } from '../../../src/renderer/src/util'
import styles from './css/AddCard.module.css'

const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
/** A field typed on the phone as the HTML a card keeps: its text, with its line breaks. */
const toHtml = (text: string): string => escapeHtml(text.trim()).replace(/\n/g, '<br>')

/** A sheet to write a card quickly: a deck, a front and a back. It stays open for the next card. */
export function AddCardSheet({
  open,
  decks,
  onClose,
  onAdded,
  notify
}: {
  open: boolean
  decks: DeckInfo[]
  onClose: () => void
  onAdded: () => Promise<void>
  notify: Notify
}) {
  const [deckId, setDeckId] = useState<number | null>(null)
  const [front, setFront] = useState('')
  const [back, setBack] = useState('')
  const [saving, setSaving] = useState(false)
  const frontRef = useRef<HTMLTextAreaElement>(null)
  const deck = decks.find((d) => d.id === deckId) ?? decks[0]

  useEffect(() => {
    if (!open) return
    setFront('')
    setBack('')
  }, [open])

  const ready = !!deck && front.trim() !== '' && back.trim() !== '' && !saving
  const add = (): void => {
    if (!ready) return
    setSaving(true)
    window.api
      .addCard({ deckId: deck.id, front: toHtml(front), back: toHtml(back), tags: '' })
      .then(async () => {
        setFront('')
        setBack('')
        frontRef.current?.focus()
        notify(`Added to ${deck.name}`)
        await onAdded()
      })
      .catch((e: unknown) => notify(errorMessage(e), 'error'))
      .finally(() => setSaving(false))
  }

  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className={styles.overlay} />
        <Dialog.Content className={styles.sheet} aria-describedby={undefined}>
          <span className={styles.grabber} />
          <header className={styles.header}>
            <Dialog.Close asChild>
              <button type="button" className={styles.textButton}>
                Cancel
              </button>
            </Dialog.Close>
            <Dialog.Title className={styles.title}>New card</Dialog.Title>
            <button type="button" className={`${styles.textButton} ${styles.strong}`} disabled={!ready} onClick={add}>
              Add
            </button>
          </header>
          <div className={styles.form}>
            <label className={styles.field}>
              <span className={styles.label}>Deck</span>
              <span className={styles.selectWrap}>
                <select className={styles.select} value={deck?.id ?? ''} onChange={(e) => setDeckId(Number(e.target.value))}>
                  {decks.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.path.replace(/::/g, ' › ')}
                    </option>
                  ))}
                </select>
                <ChevronsUpDown size={18} className={styles.selectIcon} />
              </span>
            </label>
            <label className={styles.field}>
              <span className={styles.label}>Front</span>
              <textarea ref={frontRef} className={styles.text} rows={3} value={front} placeholder="The question" onChange={(e) => setFront(e.target.value)} />
            </label>
            <label className={styles.field}>
              <span className={styles.label}>Back</span>
              <textarea className={styles.text} rows={3} value={back} placeholder="The answer" onChange={(e) => setBack(e.target.value)} />
            </label>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
