import { useState } from 'react'
import type { SpaceInfo } from '../../../shared/api'
import { SPACE_COLORS, type SpaceColor } from '../../../shared/spaces'
import { useRun } from '../hooks'
import type { Notify } from '../util'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './shadcn/dialog'
import { Button } from './shadcn/button'
import { Input } from './shadcn/input'
import { SpaceBadge } from './SpaceBadge'
import styles from '../css/SpaceSettings.module.css'

const COLOR_NAMES: Record<SpaceColor, string> = {
  '#EF7D5F': 'Coral',
  '#F9C74A': 'Yellow',
  '#8FB3FF': 'Blue',
  '#6FD3A8': 'Green',
  '#C9A2F2': 'Lavender',
  '#F29BBE': 'Pink'
}

/** Name, color and exam date of a space; deleting it asks a second time. */
export function SpaceSettingsDialog({
  space,
  notify,
  onClose,
  onSaved,
  onDeleted
}: {
  space: SpaceInfo
  notify: Notify
  onClose: () => void
  onSaved: () => Promise<void>
  onDeleted: () => Promise<void>
}) {
  const [name, setName] = useState(space.name)
  const [color, setColor] = useState<SpaceColor>(space.color)
  const [examDate, setExamDate] = useState(space.examDate ?? '')
  const [confirming, setConfirming] = useState(false)
  const run = useRun(notify)

  const save = (): void =>
    void run(async () => {
      await window.api.updateSpace(space.id, { name, color, examDate: examDate || null })
      await onSaved()
      onClose()
    })

  const remove = (): void =>
    void run(async () => {
      await window.api.deleteSpace(space.id)
      await onDeleted()
    })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={styles.dialog}>
        <form
          className={styles.form}
          onSubmit={(e) => {
            e.preventDefault()
            if (name.trim()) save()
          }}
        >
          <DialogHeader>
            <DialogTitle>Space settings</DialogTitle>
            <DialogDescription>Its notes are in the folder “{space.notesFolder}” of your notes folder.</DialogDescription>
          </DialogHeader>
          <div className={styles.fields}>
            <label className={styles.field}>
              <span className={styles.label}>Name</span>
              <Input value={name} autoFocus onChange={(e) => setName(e.target.value)} />
            </label>
            <div className={styles.field}>
              <span className={styles.label} id="space-color">
                Color
              </span>
              <div className={styles.colors} role="radiogroup" aria-labelledby="space-color">
                {SPACE_COLORS.map((c) => (
                  <button
                    type="button"
                    key={c}
                    role="radio"
                    aria-checked={c === color}
                    aria-label={COLOR_NAMES[c]}
                    title={COLOR_NAMES[c]}
                    className={`${styles.color} ${c === color ? styles.on : ''}`}
                    onClick={() => setColor(c)}
                  >
                    <SpaceBadge space={{ name, color: c }} size="sm" />
                  </button>
                ))}
              </div>
            </div>
            <label className={styles.field}>
              <span className={styles.label}>Exam date (optional)</span>
              <Input type="date" value={examDate} onChange={(e) => setExamDate(e.target.value)} />
            </label>
          </div>
          <DialogFooter>
            {confirming ? (
              <div className={styles.confirm}>
                <p>Delete “{space.name}”? Its decks and notes stay, outside any space.</p>
                <div className={styles.confirmActions}>
                  <Button type="button" variant="outline" size="lg" onClick={() => setConfirming(false)}>
                    Keep it
                  </Button>
                  <Button type="button" variant="destructive" size="lg" onClick={remove}>
                    Delete space
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <Button type="button" variant="ghost" size="lg" className={styles.delete} onClick={() => setConfirming(true)}>
                  Delete space…
                </Button>
                <span className={styles.spacer} />
                <DialogClose asChild>
                  <Button type="button" variant="outline" size="lg">
                    Cancel
                  </Button>
                </DialogClose>
                <Button type="submit" size="lg" disabled={!name.trim()}>
                  Save
                </Button>
              </>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
