import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { ExternalLinkIcon, FilePlus2Icon, XIcon } from 'lucide-react'
import { noteFileUrl } from '../../../shared/api'
import { allNotes, isWithin, linkedNote, noteName, parentPath, resolveNotePath, wordCount, type NoteFile } from '../../../shared/notes'
import { pdfName, pdfSnippetMarkdown } from '../../../shared/pdfs'
import { safeHref } from '../markdown'
import { notesChanged, setOpenNote } from '../noteSession'
import { placePath, useSharedSpaces } from '../sharedSpaces'
import { errorMessage, type Notify } from '../util'
import { MarkdownEditor } from './MarkdownEditor'
import type { PdfSnippetPayload } from './PdfReferenceDialogs'
import { Button } from './shadcn/button'
import styles from '../css/PdfSplitNote.module.css'

const SAVE_DELAY = 500

export interface PdfSplitNoteHandle {
  insertSnippet(payload: PdfSnippetPayload): Promise<boolean>
}

const base64Of = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? (reader.result.split(',')[1] ?? '') : '')
    reader.onerror = () => reject(reader.error ?? new Error('The image could not be read'))
    reader.readAsDataURL(file)
  })

function withBlock(text: string, block: string): string {
  const gap = text.trim().length === 0 || text.endsWith('\n\n') ? '' : text.endsWith('\n') ? '\n' : '\n\n'
  return `${text}${gap}${block}\n`
}

export const PdfSplitNote = forwardRef<
  PdfSplitNoteHandle,
  {
    pdfPath: string
    notePath: string | null
    onSelectNote: (path: string | null) => void
    onOpenFullNote: (path: string) => void
    onClose: () => void
    notify: Notify
  }
>(function PdfSplitNote({ pdfPath, notePath, onSelectNote, onOpenFullNote, onClose, notify }, ref) {
  const { spaces: sharedSpaces } = useSharedSpaces()
  const [listed, setListed] = useState<NoteFile[] | null>(null)
  const notes = listed ?? []
  const noteExists = useCallback((link: string): boolean => !listed || !!linkedNote(listed, link), [listed])
  const [pdfPaths, setPdfPaths] = useState<string[]>([])
  const [text, setText] = useState<string | null>(null)
  const [saving, setSaving] = useState<'saved' | 'saving' | 'failed'>('saved')
  const saved = useRef('')
  const saves = useRef(0)
  const latest = useRef<string | null>(null)
  latest.current = text
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const pdfFolder = parentPath(pdfPath)

  const refreshLists = useCallback(() => {
    void window.api.noteTree().then((tree) => {
      const list = allNotes(tree)
      list.sort((a, b) => {
        const aNear = pdfFolder && isWithin(a.path, pdfFolder) ? 0 : 1
        const bNear = pdfFolder && isWithin(b.path, pdfFolder) ? 0 : 1
        return aNear - bNear
      })
      setListed(list)
    }, () => {})
    void window.api.pdfList('').then((list) => setPdfPaths(list.map((p) => p.path)), () => {})
  }, [pdfFolder])

  useEffect(() => {
    refreshLists()
  }, [refreshLists])

  const save = useCallback(
    async (targetPath = notePath, quiet = false): Promise<void> => {
      clearTimeout(timer.current)
      const value = latest.current
      if (!targetPath || value === null || value === saved.current) return
      try {
        const written = await window.api.writeNote(targetPath, value, saved.current)
        saves.current++
        saved.current = value
        if (written !== value && latest.current === value) {
          saved.current = written
          setText(written)
          latest.current = written
          setSaving('saved')
        }
        if (latest.current === value) setSaving('saved')
      } catch (e) {
        setSaving('failed')
        if (!quiet) notify(errorMessage(e), 'error')
      }
    },
    [notePath, notify]
  )

  // the viewer passes new callbacks on each render: the note must load again only when its path changes (#202)
  const selectNote = useRef(onSelectNote)
  selectNote.current = onSelectNote
  const saveNow = useRef(save)
  saveNow.current = save
  const writing = useRef<Promise<void>>(Promise.resolve())

  useEffect(() => {
    if (!notePath) {
      setText(null)
      saved.current = ''
      return
    }
    let live = true
    setText(null)
    writing.current
      .then(() => window.api.readNote(notePath))
      .then((value) => {
        if (!live) return
        saved.current = value
        setText(value)
        setSaving('saved')
      })
      .catch(() => {
        if (!live) return
        selectNote.current(null)
      })
    // the file may change elsewhere (a plug-in, another editor): read it again unless there is unsaved typing
    const reread = async (): Promise<void> => {
      await writing.current
      if (!live || latest.current !== saved.current) return
      // a save that ends while reading leaves the same text in both, so the text read may be older
      const before = saves.current
      const value = await window.api.readNote(notePath).catch(() => null)
      if (!live || value === null || latest.current !== saved.current || saves.current !== before) return
      saved.current = value
      setText(value)
    }
    const onFocus = (): void => void reread()
    window.addEventListener('focus', onFocus)
    const close = setOpenNote({ save: () => saveNow.current(notePath, true), reread })
    return () => {
      live = false
      close()
      window.removeEventListener('focus', onFocus)
      writing.current = saveNow.current(notePath, true)
    }
  }, [notePath])

  const createNoteForPdf = async (): Promise<string | null> => {
    const base = `${pdfName(pdfPath.split('/').at(-1) ?? pdfPath)} Notes`
    for (let n = 1; n < 50; n++) {
      const candidate = n === 1 ? base : `${base} ${n}`
      try {
        const created = await window.api.createNote(pdfFolder, candidate)
        notesChanged()
        refreshLists()
        onSelectNote(created)
        notify(`Created “${candidate}”`)
        return created
      } catch (e) {
        if (errorMessage(e).includes('already exists')) continue
        notify(errorMessage(e), 'error')
        return null
      }
    }
    return null
  }

  useImperativeHandle(
    ref,
    () => ({
      async insertSnippet(payload: PdfSnippetPayload): Promise<boolean> {
        let target = notePath
        if (!target) {
          target = await createNoteForPdf()
          if (!target) return false
        }
        await save(target, true)
        const image = payload.image ? await window.api.saveNoteImage(target, 'image/png', payload.image.base64) : null
        const block = pdfSnippetMarkdown({ path: payload.pdfPath, page: payload.page, annotationId: payload.annotationId, image, quote: payload.quote, comment: payload.comment })
        const isOpen = target === notePath && latest.current !== null
        const existing = isOpen ? latest.current! : await window.api.readNote(target)
        const next = withBlock(existing, block)
        const written = await window.api.writeNote(target, next, isOpen ? saved.current : existing)
        saves.current++
        if (isOpen && latest.current !== existing) {
          saved.current = next
          handleChange(withBlock(latest.current!, block))
        } else {
          saved.current = written
          setText(written)
          setSaving('saved')
        }
        notify(`Inserted into “${noteName(target.split('/').at(-1)!)}”`)
        return true
      }
    })
  )

  const handleChange = (value: string): void => {
    latest.current = value
    setText(value)
    setSaving('saving')
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void save(notePath), SAVE_DELAY)
  }

  const imageSrc = (address: string): string => {
    const web = safeHref(address)
    if (web) return web
    if (!notePath) return ''
    let local = address.replace(/^<|>$/g, '')
    if (!local || /^[a-z][a-z0-9+.-]*:|^[/\\]/i.test(local)) return ''
    try {
      local = decodeURI(local)
    } catch {
      // keep raw
    }
    const inFolder = resolveNotePath(notePath, local)
    return inFolder ? noteFileUrl(inFolder) : ''
  }

  const keepImage = async (file: File): Promise<string | null> => {
    if (!notePath) return null
    try {
      return await window.api.saveNoteImage(notePath, file.type, await base64Of(file))
    } catch (e) {
      notify(errorMessage(e), 'error')
      return null
    }
  }

  const openNoteLink = (link: string): void => {
    const found = linkedNote(notes, link)
    if (found) onSelectNote(found.path)
  }

  const words = wordCount(text ?? '')

  return (
    <aside className={styles.panel} aria-label="Study note">
      <div className={styles.header}>
        <select
          className={styles.select}
          aria-label="Linked study note"
          value={notePath ?? ''}
          onChange={(e) => {
            const next = e.target.value || null
            void save(notePath, true).then(() => onSelectNote(next))
          }}
        >
          <option value="">Choose a note…</option>
          {notes.map((n) => {
            const folder = parentPath(placePath(sharedSpaces, n.path))
            return (
              <option key={n.path} value={n.path}>
                {folder ? `${folder} / ${n.name}` : n.name}
              </option>
            )
          })}
        </select>
        <Button size="icon-sm" variant="ghost" title="Create new note for this PDF" onClick={() => void createNoteForPdf()}>
          <FilePlus2Icon size={14} />
        </Button>
        {notePath && (
          <Button
            size="icon-sm"
            variant="ghost"
            title="Open note full screen"
            onClick={() => void save(notePath, true).then(() => onOpenFullNote(notePath))}
          >
            <ExternalLinkIcon size={14} />
          </Button>
        )}
        <Button size="icon-sm" variant="ghost" title="Close split note (N)" onClick={onClose}>
          <XIcon size={14} />
        </Button>
      </div>

      {notePath && text !== null ? (
        <>
          <div className={styles.body}>
            <MarkdownEditor
              key={notePath}
              text={text}
              onChange={handleChange}
              onBlur={() => void save(notePath)}
              onSave={() => void save(notePath)}
              noteNames={notes.filter((n) => n.path !== notePath).map((n) => n.name)}
              pdfPaths={pdfPaths}
              onOpenNote={openNoteLink}
              noteExists={noteExists}
              imageSrc={imageSrc}
              onImage={keepImage}
            />
          </div>
          <div className={styles.footer}>
            <span>
              {words} {words === 1 ? 'word' : 'words'}
            </span>
            <span>{saving === 'saved' ? 'Saved' : saving === 'saving' ? 'Saving…' : 'Not saved'}</span>
          </div>
        </>
      ) : (
        <div className={styles.empty}>
          <p className="small">Take notes right beside your slides. Highlights and cropped regions insert here with one click.</p>
          <Button size="sm" onClick={() => void createNoteForPdf()}>
            <FilePlus2Icon size={14} /> New note for this PDF
          </Button>
        </div>
      )}
    </aside>
  )
})
