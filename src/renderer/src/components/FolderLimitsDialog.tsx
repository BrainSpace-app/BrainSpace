import { useEffect, useState } from 'react'
import type { FolderOptions } from '../../../shared/api'
import { useRun } from '../hooks'
import type { Notify } from '../util'
import { HelpLink } from './HelpLink'
import { Modal } from './Modal'
import { DialogButtons } from './ui'

const toText = (limit: number | null): string => (limit === null ? '' : String(limit))
const toLimit = (text: string): number | null => (text.trim() === '' ? null : Number(text))

/** The daily limits of a folder or space: all the decks in it, subfolders too, share them. */
export function FolderLimitsDialog({
  path,
  name,
  notify,
  onClose,
  onSaved
}: {
  path: string
  name: string
  notify: Notify
  onClose: () => void
  onSaved: () => void
}) {
  const [fresh, setFresh] = useState<string | null>(null)
  const [reviews, setReviews] = useState('')
  const run = useRun(notify)

  useEffect(() => {
    void run(async () => {
      const options = await window.api.getFolderOptions(path)
      setFresh(toText(options.newPerDay))
      setReviews(toText(options.reviewsPerDay))
    })
  }, [path, run])

  const save = (): Promise<void> =>
    run(async () => {
      const options: FolderOptions = { newPerDay: toLimit(fresh ?? ''), reviewsPerDay: toLimit(reviews) }
      await window.api.setFolderOptions(path, options)
      onSaved()
      onClose()
    })

  return (
    <Modal
      title={`Daily limits of ${name}`}
      actions={<HelpLink to="studying#deck-options" label="About the daily limits of a folder" />}
      onClose={onClose}
      footer={<DialogButtons onCancel={onClose} onConfirm={save} disabled={fresh === null} />}
    >
      {fresh !== null && (
        <div className="form-grid">
          <div className="pair">
            <label>
              New cards per day
              <input type="number" min={0} placeholder="No limit" value={fresh} onChange={(e) => setFresh(e.target.value)} />
            </label>
            <label>
              Max reviews per day
              <input type="number" min={0} placeholder="No limit" value={reviews} onChange={(e) => setReviews(e.target.value)} />
            </label>
          </div>
          <span className="muted small">
            When you study this folder, all its decks, subfolders and spaces together stay within these limits, and each deck keeps
            its own too. Leave a field empty for no limit. Decks you study on their own follow only their own options.
          </span>
        </div>
      )}
    </Modal>
  )
}
