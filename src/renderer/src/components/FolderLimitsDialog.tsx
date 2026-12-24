import { useEffect, useRef, useState } from 'react'
import type { FolderOptions } from '../../../shared/api'
import { useRun } from '../hooks'
import { isLimit } from '../limits'
import type { Notify } from '../util'
import { HelpLink } from './HelpLink'
import { LabeledInput } from './LabeledInput'
import { Modal } from './Modal'
import { DialogButtons } from './ui'

const toText = (limit: number | null): string => (limit === null ? '' : String(limit))
const toLimit = (text: string): number | null => (text.trim() === '' ? null : Number(text))

const limitError = (limit: number | null, input: HTMLInputElement | null): string | undefined =>
  !input?.validity.badInput && (limit === null || isLimit(limit)) ? undefined : 'Enter a whole number, 0 or more, or leave it empty'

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
  const [errors, setErrors] = useState<{ fresh?: string; reviews?: string }>({})
  const freshRef = useRef<HTMLInputElement>(null)
  const reviewsRef = useRef<HTMLInputElement>(null)
  const run = useRun(notify)

  useEffect(() => {
    void run(async () => {
      const options = await window.api.getFolderOptions(path)
      setFresh(toText(options.newPerDay))
      setReviews(toText(options.reviewsPerDay))
    })
  }, [path, run])

  const save = async (): Promise<void> => {
    const options: FolderOptions = { newPerDay: toLimit(fresh ?? ''), reviewsPerDay: toLimit(reviews) }
    const found = { fresh: limitError(options.newPerDay, freshRef.current), reviews: limitError(options.reviewsPerDay, reviewsRef.current) }
    setErrors(found)
    if (found.fresh || found.reviews) return
    await run(async () => {
      await window.api.setFolderOptions(path, options)
      onSaved()
      onClose()
    })
  }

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
            <LabeledInput
              ref={freshRef}
              label="New cards per day"
              type="number"
              min={0}
              placeholder="No limit"
              value={fresh}
              error={errors.fresh}
              onChange={(e) => {
                setFresh(e.target.value)
                setErrors({ ...errors, fresh: undefined })
              }}
            />
            <LabeledInput
              ref={reviewsRef}
              label="Max reviews per day"
              type="number"
              min={0}
              placeholder="No limit"
              value={reviews}
              error={errors.reviews}
              onChange={(e) => {
                setReviews(e.target.value)
                setErrors({ ...errors, reviews: undefined })
              }}
            />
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
