import { FileTextIcon } from 'lucide-react'
import { useMemo, useState } from 'react'
import { allNotes, noteName, parentPath } from '../../../shared/notes'
import { useNoteContents } from '../noteContents'
import { placePath, useSharedSpaces } from '../sharedSpaces'
import styles from '../css/DashboardNotes.module.css'

const FILTER_FROM = 12

export function DashboardNotes({ onOpen }: { onOpen: (path: string) => void }) {
  const contents = useNoteContents()
  const { spaces: sharedSpaces } = useSharedSpaces()
  const notes = useMemo(() => contents && allNotes(contents.notes), [contents])
  const [query, setQuery] = useState('')

  if (!notes) return null
  if (notes.length === 0) return <p className="muted empty-small">No notes yet. Create one under Notes in the sidebar.</p>

  const needle = query.trim().toLowerCase()
  const shown = needle ? notes.filter((n) => placePath(sharedSpaces, n.path).toLowerCase().includes(needle)) : notes
  return (
    <div className={styles.notes}>
      {notes.length > FILTER_FROM && (
        <input type="search" className={styles.filter} placeholder="Filter notes" value={query} onChange={(e) => setQuery(e.target.value)} />
      )}
      {shown.length === 0 ? (
        <p className="muted empty-small">No note matches “{query.trim()}”.</p>
      ) : (
        <div className={styles.grid}>
          {shown.map((note) => {
            const path = placePath(sharedSpaces, note.path)
            const folder = parentPath(path)
            return (
              <button key={note.path} className={styles.note} onClick={() => onOpen(note.path)} title={path}>
                <span className={styles.icon}>
                  <FileTextIcon size={18} />
                </span>
                <span className={styles.text}>
                  <span className={styles.name}>{note.name}</span>
                  {folder && <span className={styles.folder}>{folder.split('/').map(noteName).join(' / ')}</span>}
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
