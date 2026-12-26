import type { EditorView } from '@codemirror/view'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { LastEdit } from '../components/SpaceActivityEntry'
import { MarkdownEditor } from '../components/MarkdownEditor'
import { noteFileUrl } from '../../../shared/api'
import { allNotes, linkedNote, NOTE_EXTENSION, noteDate, noteName, parentPath, plainLine, resolveNotePath, wordCount, type NoteBacklink, type NoteDates, type NoteFile } from '../../../shared/notes'
import { safeHref } from '../markdown'
import { keepSetAside, keepUnsaved, nextSave, noteKey, notesChanged, onNotesChanged, savedNote, saveOpenNote, setOpenNote, takeSetAside, takeUnsaved, type KeptTyping } from '../noteSession'
import { PluginNoteTools } from '../plugins/NoteTools'
import { placePath, useSharedSpaces } from '../sharedSpaces'
import type { LiveConnection } from '../liveNote'
import { useActivity } from '../spaceActivityStore'
import { removeMadeNote } from '../undoFiles'
import { errorMessage, type Notify } from '../util'
import styles from '../css/Note.module.css'

const SAVE_DELAY = 600
const RETRY_SAVE_MS = 2_000
const JOIN_AGAIN_MS = 15_000

type Saving = 'saved' | 'unsaved' | 'failed'
const SAVING: Record<Saving, string> = { saved: 'Saved', unsaved: 'Saving…', failed: 'Not saved' }

const base64 = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? (reader.result.split(',')[1] ?? '') : '')
    reader.onerror = () => reject(reader.error ?? new Error('The image could not be read'))
    reader.readAsDataURL(file)
  })

/** `<name> (not saved)`, or `<name> (not saved 2)`, … when that is taken in `folder` or by a note just `made`. */
async function unsavedNoteName(folder: string, name: string, made: string[]): Promise<string> {
  const taken = new Set([...allNotes(await window.api.noteTree()).map((note) => note.path), ...made].map((path) => path.toLowerCase()))
  for (let n = 1; ; n++) {
    const next = `${name} (not saved${n > 1 ? ` ${n}` : ''})`
    if (!taken.has(`${folder ? `${folder}/` : ''}${next}${NOTE_EXTENSION}`.toLowerCase())) return next
  }
}

export function Note({ path, name, line = null, notify, onOpenNote, onMoved = () => {} }: {
  path: string
  name: string
  /** The line to show first (from 1), e.g. a search result's. */
  line?: number | null
  notify: Notify
  onOpenNote: (path: string) => void
  onMoved?: (from: string, to: string | null) => void
}) {
  const { spaces: sharedSpaces } = useSharedSpaces()
  const [text, setText] = useState<string | null>(null)
  const [listed, setListed] = useState<NoteFile[] | null>(null)
  const notes = listed ?? []
  const noteExists = useCallback((link: string): boolean => !listed || !!linkedNote(listed, link), [listed])
  const [pdfPaths, setPdfPaths] = useState<string[]>([])
  const [backlinks, setBacklinks] = useState<NoteBacklink[]>([])
  const [saving, setSaving] = useState<Saving>('saved')
  const [title, setTitle] = useState(name)
  const [dates, setDates] = useState<NoteDates | null>(null)
  const [editor, setEditor] = useState<EditorView | null>(null)
  const lookAtDates = (): void => void window.api.noteDates(path).then(setDates, () => {})
  const page = useRef<HTMLDivElement>(null)
  /** The window's content area: the word count stays in its corner while the note scrolls. */
  const [corner, setCorner] = useState<Element | null>(null)
  useEffect(() => setCorner(page.current?.closest('[data-pane-frame]') ?? page.current?.closest('.content') ?? null), [])
  const saved = useRef('')
  const latest = useRef<string | null>(null)
  latest.current = text
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const live = useRef<LiveConnection | null>(null)
  const hasOwnTyping = useRef(false)
  const others = useActivity((state) => state.workers.filter((one) => one.path === path).map((one) => one.name).sort().join('\n'))

  const writing = useRef<Promise<void>>(Promise.resolve())
  const failed = useRef(false)
  const liveFailed = useRef(false)
  const isLeaving = useRef(false)

  /** The notes folder, so typing kept after a failed save stays with this folder's note. */
  const folder = useRef('')
  const key = (): string => noteKey(folder.current, path)

  /** A failed save writes in place and can stop midway, leaving the file neither the old text nor the new. */
  const fileMayDiffer = async (value: string): Promise<boolean> =>
    failed.current && (await window.api.readNote(path).catch(() => null)) !== value

  const writeLive = async (connection: LiveConnection): Promise<void> => {
    if (!hasOwnTyping.current) return
    const value = latest.current
    hasOwnTyping.current = false
    liveFailed.current = !(await connection.save())
    if (liveFailed.current) {
      hasOwnTyping.current = true
      if (live.current === connection) timer.current = setTimeout(() => void save(), RETRY_SAVE_MS)
      return
    }
    failed.current = false
    if (!hasOwnTyping.current) setSaving('saved')
    if (latest.current === value) lookAtDates()
  }

  const write = async (leaving: boolean): Promise<void> => {
    if (live.current) return writeLive(live.current)
    const value = latest.current
    if (value === null) return
    if (value === saved.current && !(await fileMayDiffer(value))) {
      failed.current = false
      if (latest.current === value) setSaving('saved')
      return
    }
    const save = nextSave()
    try {
      const written = await window.api.writeNote(path, value, failed.current ? undefined : saved.current)
      savedNote(key(), save)
      failed.current = false
      liveFailed.current = false
      saved.current = value
      if (latest.current === value) hasOwnTyping.current = false
      if (written !== value && latest.current === value) {
        saved.current = written
        setText(written)
        latest.current = written
        setSaving('saved')
      }
      if (written !== value) notesChanged()
      lookAtDates()
      if (latest.current === value) setSaving('saved')
    } catch (e) {
      failed.current = true
      setSaving('failed')
      if (!leaving) return notify(errorMessage(e), 'error')
      keepUnsaved(key(), { text: value, base: saved.current }, save)
      notify(`“${noteName(path.split('/').at(-1)!)}” could not be saved: ${errorMessage(e)} Your changes come back when you open it again.`, 'error')
    }
  }

  /** Saves one after another, so an older text never lands after a newer one. */
  const save = (leaving = false): Promise<void> => {
    clearTimeout(timer.current)
    writing.current = writing.current.then(() => write(leaving))
    return writing.current
  }

  /** Kept typing whose note changed since it was made (another editor, a sync, links rewritten by a move) must not overwrite it. */
  const keepAside = async (waiting: KeptTyping[]): Promise<void> => {
    const noteTitle = noteName(path.split('/').at(-1)!)
    const made: string[] = []
    for (const kept of waiting) {
      try {
        const created = await window.api.createNote(parentPath(path), await unsavedNoteName(parentPath(path), noteTitle, made))
        made.push(created)
        notesChanged()
        await window.api.writeNote(created, kept.text)
        notify(`“${noteTitle}” changed elsewhere, so your unsaved typing is in “${noteName(created.split('/').at(-1)!)}”.`)
      } catch (e) {
        keepSetAside(key(), kept)
        notify(`“${noteTitle}” changed elsewhere, and your unsaved typing could not be saved as a note of its own: ${errorMessage(e)} It is tried again when you open the note again.`, 'error')
      }
    }
  }

  const load = async (shown: () => boolean): Promise<void> => {
    const [value, notesFolder] = await Promise.all([window.api.readNote(path), window.api.notesFolder().catch(() => '')])
    // left before it loaded: kept typing stays kept for the next time
    if (!shown()) return
    folder.current = notesFolder
    saved.current = value
    const kept = takeUnsaved(key())
    const waiting = takeSetAside(key())
    if (kept === null || kept.text === value) setText(value)
    else if (kept.base === value) {
      latest.current = kept.text
      setText(kept.text)
      setSaving('unsaved')
      void save()
    } else {
      setText(value)
      waiting.push(kept)
    }
    if (waiting.length) void keepAside(waiting)
    lookAtDates()
  }

  useEffect(() => {
    let shown = true
    isLeaving.current = false
    load(() => shown).catch((e) => notify(errorMessage(e), 'error'))
    const look = (): void => {
      void window.api.noteTree().then((tree) => setListed(allNotes(tree)), () => {})
      void window.api.pdfList('').then((list) => setPdfPaths(list.map((p) => p.path)), () => {})
      void window.api.noteBacklinks(path).then(setBacklinks, () => {})
    }
    look()
    // the file may have been edited elsewhere: read it again when the window comes back, unless typing is unsaved
    const reread = async (): Promise<void> => {
      if (live.current || latest.current !== saved.current) return
      const value = await window.api.readNote(path).catch(() => null)
      if (value === null || live.current || latest.current !== saved.current) return
      saved.current = value
      setText(value)
      lookAtDates()
    }
    const onFocus = (): void => { void reread(); look() }
    const onHide = (): void => void save()
    window.addEventListener('focus', onFocus)
    window.addEventListener('pagehide', onHide)
    // a note that cannot be saved stops a move or rename, which would leave its typing at the old path
    const saveOrThrow = async (): Promise<void> => {
      await save()
      if (failed.current || liveFailed.current) throw new Error(`“${noteName(path.split('/').at(-1)!)}” could not be saved, so nothing was changed.`)
    }
    const close = setOpenNote({ save: saveOrThrow, reread: async () => { await reread(); look() } })
    const stopListening = onNotesChanged(look)
    return () => {
      shown = false
      isLeaving.current = true
      close()
      stopListening()
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('pagehide', onHide)
      void save(true)
    }
  }, [path])

  const liveEnded = async (connection: LiveConnection): Promise<void> => {
    live.current = null
    const value = await window.api.readNote(path).catch(() => null)
    if (live.current) return
    if (hasOwnTyping.current || liveFailed.current) {
      hasOwnTyping.current = true
      saved.current = connection.baseFor(value ?? '')
      return save(isLeaving.current)
    }
    if (value === null) return
    saved.current = value
    setText(value)
    setSaving('saved')
  }

  useEffect(() => {
    if (!editor || !others) return
    let isHere = true
    const join = async (): Promise<void> => {
      if (live.current) return
      const { joinLive } = await import('../liveNote')
      await save()
      writing.current = writing.current.then(async () => {
        if (!isHere || live.current) return
        const connection = await joinLive(path, editor, saved.current, (ended) => void liveEnded(ended))
        if (!connection) return
        if (isHere) live.current = connection
        else await connection.leave()
      })
    }
    void join()
    const again = setInterval(() => {
      if (!live.current) void join()
    }, JOIN_AGAIN_MS)
    return () => {
      isHere = false
      clearInterval(again)
    }
  }, [editor, others, path])

  useEffect(() => () => {
    writing.current = writing.current.then(async () => {
      const connection = live.current
      live.current = null
      await connection?.leave()
    })
  }, [path])

  const change = (value: string, isRemote: boolean): void => {
    setText(value)
    if (isRemote) return
    hasOwnTyping.current = true
    setSaving('unsaved')
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void save(), SAVE_DELAY)
  }

  /** A link to a note that is not there yet makes it, beside this note unless the link names a folder. */
  const openLink = async (link: string): Promise<void> => {
    await save()
    const note = linkedNote(notes, link)
    if (note) return onOpenNote(note.path)
    const target = noteName(link.trim())
    try {
      const created = await window.api.createNote(target.includes('/') ? parentPath(target) : parentPath(path), target.split('/').at(-1)!)
      notesChanged()
      notify(`Created the note “${noteName(created.split('/').at(-1)!)}”`, 'ok', async () => {
        await saveOpenNote()
        await removeMadeNote(created)
        notesChanged()
        onMoved(created, null)
        onOpenNote(path)
      })
      onOpenNote(created)
    } catch (e) {
      notify(errorMessage(e), 'error')
    }
  }

  const imageSrc = (address: string): string => {
    const web = safeHref(address)
    if (web) return web
    let local = address.replace(/^<|>$/g, '')
    if (!local || /^[a-z][a-z0-9+.-]*:|^[/\\]/i.test(local)) return ''
    try {
      local = decodeURI(local)
    } catch {
      // a % that is no escape: the address as written
    }
    const inFolder = resolveNotePath(path, local)
    return inFolder ? noteFileUrl(inFolder) : ''
  }

  const keepImage = async (file: File): Promise<string | null> => {
    try {
      return await window.api.saveNoteImage(path, file.type, await base64(file))
    } catch (e) {
      notify(errorMessage(e), 'error')
      return null
    }
  }

  /** The title is the file's name: a new one renames the file, and the links to the note follow. */
  const rename = async (): Promise<void> => {
    const next = title.trim()
    if (!next || next === name) return setTitle(name)
    try {
      await save()
      const to = await window.api.renameNote(path, next)
      notesChanged()
      if (to !== path) onMoved(path, to)
    } catch (e) {
      setTitle(name)
      notify(errorMessage(e), 'error')
    }
  }

  const words = wordCount(text ?? '')
  const status = text !== null && (
    <p className={`${styles.status} ${saving === 'failed' ? styles.failed : ''}`} role="status">
      {words} {words === 1 ? 'word' : 'words'} · {SAVING[saving]}
    </p>
  )

  return (
    <div ref={page} className={`page ${styles.note} ${backlinks.length ? styles.linked : ''}`}>
      <h1 className={styles.heading}>
        <input className={styles.title} aria-label="Note name" value={title} spellCheck={false}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => void rename()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') {
              setTitle(name)
              const input = e.currentTarget
              setTimeout(() => input.blur())
            }
          }} />
      </h1>
      {dates && (
        <p className={`muted small ${styles.dates}`}>
          {dates.created !== null && <>Created {noteDate(dates.created, Date.now())} · </>}
          <LastEdit folder={path} item={{ path, name }}>Last changed {noteDate(dates.modified, Date.now())}</LastEdit>
        </p>
      )}

      <PluginNoteTools editor={editor} path={path} notify={notify} />

      {text !== null && (
        <MarkdownEditor text={text} onChange={change} onBlur={() => void save()} onSave={() => void save()}
          noteNames={notes.filter((n) => n.path !== path).map((n) => n.name)}
          pdfPaths={pdfPaths}
          onOpenNote={(link) => void openLink(link)} noteExists={noteExists} imageSrc={imageSrc} onImage={keepImage} line={line} onEditor={setEditor} />
      )}

      {backlinks.length > 0 && (
        <section className={styles.backlinks} aria-label="Linked from">
          <h2>Linked from</h2>
          {backlinks.map((link) => (
            <button key={link.path} className={styles.backlink} title={placePath(sharedSpaces, link.path)} onClick={() => onOpenNote(link.path)}>
              <span className={styles.backlinkName}>{link.name}</span>
              <span className="muted small">{plainLine(link.line)}</span>
            </button>
          ))}
        </section>
      )}

      {status && (corner ? createPortal(status, corner) : status)}
    </div>
  )
}
