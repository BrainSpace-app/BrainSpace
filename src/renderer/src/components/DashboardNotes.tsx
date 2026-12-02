import { FileTextIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { allNotes, noteName, parentPath, type NoteFile } from '../../../shared/notes'
import styles from '../css/DashboardNotes.module.css'

const FILTER_FROM = 12

export function DashboardNotes({ onOpen }: { onOpen: (path: string) => void }) {
  const [notes, setNotes] = useState<NoteFile[] | null>(null)
  const [query, setQuery] = useState('')

  // the files can change in Finder or another editor: look again whenever the window comes back
  useEffect(() => {
    let live = true
    const load = (): void =>
      void window.api.noteTree().then(
        (tree) => live && setNotes(allNotes(tree)),
        () => live && setNotes((prev) => prev ?? [])
      )
    load()
    window.addEventListener('focus', load)
    return () => {
      live = false
      window.removeEventListener('focus', load)
    }
  }, [])

  if (!notes) return null
  if (notes.length === 0) return <p className="muted empty-small">No notes yet. Create one under Notes in the sidebar.</p>

  const needle = query.trim().toLowerCase()
  const shown = needle ? notes.filter((n) => n.path.toLowerCase().includes(needle)) : notes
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
            const folder = parentPath(note.path)
            return (
              <button key={note.path} className={styles.note} onClick={() => onOpen(note.path)} title={note.path}>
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
