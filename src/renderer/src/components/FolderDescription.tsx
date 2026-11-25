import { Pencil } from 'lucide-react'
import { useState } from 'react'
import styles from '../css/FolderDescription.module.css'
import { Button } from './shadcn/button'
import { Textarea } from './shadcn/textarea'

/** What a folder is about, shown under its name and written there; empty, it offers to add one (`canAdd`). */
export function FolderDescription({ value, onChange, canAdd = true }: { value: string; onChange: (text: string) => void; canAdd?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null)
  if (draft !== null) {
    const save = (): void => {
      onChange(draft.trim())
      setDraft(null)
    }
    return (
      <div className={styles.edit}>
        <Textarea
          autoFocus
          aria-label="Folder description"
          placeholder="What is this folder about?"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setDraft(null)
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save()
          }}
        />
        <div className={styles.buttons}>
          <Button onClick={save}>Save</Button>
          <Button variant="ghost" onClick={() => setDraft(null)}>
            Cancel
          </Button>
        </div>
      </div>
    )
  }
  return value ? (
    <div className={styles.row}>
      <p className={styles.text}>{value}</p>
      <Button variant="ghost" size="icon-xs" aria-label="Edit the description" title="Edit the description" onClick={() => setDraft(value)}>
        <Pencil />
      </Button>
    </div>
  ) : !canAdd ? null : (
    <Button variant="ghost" size="sm" className={styles.empty} onClick={() => setDraft('')}>
      <Pencil /> Add a description
    </Button>
  )
}
