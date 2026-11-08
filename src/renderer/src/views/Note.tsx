import { useEffect, useRef, useState } from 'react'
import { MarkdownEditor } from '../components/MarkdownEditor'
import { allNotes, noteName, type NoteFile } from '../../../shared/notes'
import { errorMessage, type Notify } from '../util'
import styles from '../css/Note.module.css'

const SAVE_DELAY = 600

/** The note a `[[link]]` means: one by that name, or by its path in the notes folder. */
const linkedNote = (notes: NoteFile[], link: string): NoteFile | undefined => {
  const wanted = noteName(link).toLowerCase()
  return notes.find((n) => noteName(n.path).toLowerCase() === wanted) ?? notes.find((n) => n.name.toLowerCase() === wanted)
}

export function Note({ path, name, notify, onOpenNote }: {
  path: string
  name: string
  notify: Notify
  onOpenNote: (path: string) => void
}) {
  const [text, setText] = useState<string | null>(null)
  const [notes, setNotes] = useState<NoteFile[]>([])
  const saved = useRef('')
  const latest = useRef<string | null>(null)
  latest.current = text
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const save = async (quiet = false): Promise<void> => {
    clearTimeout(timer.current)
    const value = latest.current
    if (value === null || value === saved.current) return
    try {
      await window.api.writeNote(path, value)
      saved.current = value
    } catch (e) {
      if (!quiet) notify(errorMessage(e), 'error')
    }
  }

  const load = async (): Promise<void> => {
    const value = await window.api.readNote(path)
    saved.current = value
    setText(value)
  }

  useEffect(() => {
    load().catch((e) => notify(errorMessage(e), 'error'))
    const listNotes = (): void => void window.api.noteTree().then((tree) => setNotes(allNotes(tree)), () => {})
    listNotes()
    // the file may have been edited elsewhere: read it again when the window comes back, unless typing is unsaved
    const reread = async (): Promise<void> => {
      if (latest.current !== saved.current) return
      const value = await window.api.readNote(path).catch(() => null)
      if (value === null || latest.current !== saved.current) return
      saved.current = value
      setText(value)
    }
    const onFocus = (): void => { void reread(); listNotes() }
    const onHide = (): void => void save(true)
    window.addEventListener('focus', onFocus)
    window.addEventListener('pagehide', onHide)
    return () => {
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('pagehide', onHide)
      void save(true)
    }
  }, [path])

  const change = (value: string): void => {
    setText(value)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void save(), SAVE_DELAY)
  }

  return (
    <div className={`page ${styles.note}`}>
      <div className="page-header">
        <h1 className={styles.title}>{name}</h1>
      </div>

      {text !== null && (
        <MarkdownEditor text={text} onChange={change} onBlur={() => void save()}
          noteNames={notes.filter((n) => n.path !== path).map((n) => n.name)}
          onOpenNote={(link) => {
            const note = linkedNote(notes, link)
            if (note) onOpenNote(note.path)
            else notify(`There is no note named “${link}”.`, 'error')
          }} />
      )}
    </div>
  )
}
