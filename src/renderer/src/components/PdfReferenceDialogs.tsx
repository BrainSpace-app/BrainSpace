import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react'
import { ArrowUpDownIcon, FileTextIcon } from 'lucide-react'
import type { DeckInfo } from '../../../shared/api'
import { allNotes, isWithin, noteName, parentPath, type NoteFile } from '../../../shared/notes'
import { formatPdfRef, pdfRefLabel, pdfSnippetMarkdown } from '../../../shared/pdfs'
import { useRun } from '../hooks'
import { notesChanged, rereadOpenNote, saveOpenNote } from '../noteSession'
import { placePath, useSharedSpaces } from '../sharedSpaces'
import type { Notify } from '../util'
import { DeckSelect } from './DeckSelect'
import { Modal, useDiscardQuestion } from './Modal'
import { Button } from './shadcn/button'
import { Checkbox } from './shadcn/checkbox'
import { Input } from './shadcn/input'
import { TagInput } from './TagInput'
import styles from '../css/PdfReferenceDialogs.module.css'

export interface PdfSnippetPayload {
  pdfPath: string
  page: number
  annotationId: string | null
  quote: string
  comment: string
  /** Optional cropped PNG snapshot of the slide or region. */
  image?: { base64: string; bytes: Uint8Array; previewUrl: string } | null
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function textToHtml(text: string): string {
  return escapeHtml(text).replace(/\n/g, '<br>')
}

export function SendToNoteDialog({
  payload,
  defaultNotePath = null,
  onSelectedNote,
  onClose,
  onOpenNote,
  notify
}: {
  payload: PdfSnippetPayload
  defaultNotePath?: string | null
  onSelectedNote?: (path: string) => void
  onClose: () => void
  onOpenNote: (path: string) => void
  notify: Notify
}) {
  const { spaces: sharedSpaces } = useSharedSpaces()
  const [notes, setNotes] = useState<NoteFile[]>([])
  const [mode, setMode] = useState<'existing' | 'new'>('existing')
  const [filter, setFilter] = useState('')
  const [selectedPath, setSelectedPath] = useState<string | null>(defaultNotePath)
  const [suggestedName] = useState(() => `${pdfRefLabel(payload.pdfPath, payload.page).split(' · ')[0]} Notes`)
  const [newName, setNewName] = useState(suggestedName)
  const [includeImage, setIncludeImage] = useState(Boolean(payload.image))
  const [includeText, setIncludeText] = useState(Boolean(payload.quote || payload.comment))
  const [openAfter, setOpenAfter] = useState(false)
  const [extraNote, setExtraNote] = useState(payload.comment)
  const run = useRun(notify)
  const dirty = newName !== suggestedName || extraNote !== payload.comment
  const { close, question } = useDiscardQuestion(dirty, onClose)

  const pdfFolder = parentPath(payload.pdfPath)

  useEffect(() => {
    window.api.noteTree().then(
      (tree) => {
        const list = allNotes(tree)
        list.sort((a, b) => {
          const aNear = pdfFolder && isWithin(a.path, pdfFolder) ? 0 : 1
          const bNear = pdfFolder && isWithin(b.path, pdfFolder) ? 0 : 1
          return aNear - bNear
        })
        setNotes(list)
        if (list.length > 0) {
          const preferred = defaultNotePath && list.some((n) => n.path === defaultNotePath) ? defaultNotePath : list[0].path
          setSelectedPath(preferred)
        } else {
          setMode('new')
        }
      },
      () => setMode('new')
    )
  }, [defaultNotePath, pdfFolder])

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase()
    return q ? notes.filter((n) => placePath(sharedSpaces, n.path).toLowerCase().includes(q)) : notes
  }, [notes, filter, sharedSpaces])

  const label = pdfRefLabel(payload.pdfPath, payload.page)

  const submit = (e?: FormEvent): void => {
    e?.preventDefault()
    void run(async () => {
      await saveOpenNote()
      let targetPath = selectedPath
      if (mode === 'new') {
        const trimmed = newName.trim()
        if (!trimmed) throw new Error('Enter a note name')
        targetPath = await window.api.createNote(pdfFolder, trimmed)
        notesChanged()
      }
      if (!targetPath) throw new Error('Choose a note')

      const existing = await window.api.readNote(targetPath)
      const image = includeImage && payload.image ? await window.api.saveNoteImage(targetPath, 'image/png', payload.image.base64) : null
      const block = pdfSnippetMarkdown({ path: payload.pdfPath, page: payload.page, annotationId: payload.annotationId, image, quote: includeText ? payload.quote : '', comment: extraNote })
      const separator = existing.trim().length === 0 ? '' : existing.endsWith('\n\n') ? '' : existing.endsWith('\n') ? '\n' : '\n\n'
      await window.api.writeNote(targetPath, `${existing}${separator}${block}\n`, existing)
      await rereadOpenNote()
      onSelectedNote?.(targetPath)
      notify(`Added PDF reference to “${noteName(targetPath.split('/').at(-1)!)}”`)
      onClose()
      if (openAfter) onOpenNote(targetPath)
    })
  }

  const onFormKeyDown = (e: KeyboardEvent<HTMLFormElement>): void => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault()
      submit()
    }
  }

  return (
    <Modal
      title="Add reference to note"
      onClose={() => close()}
      keepOpen={dirty}
      notice={question}
      footer={
        <>
          <Button type="button" variant="outline" onClick={() => close()}>
            Cancel
          </Button>
          <Button type="submit" form="pdf-note-form">Add to note</Button>
        </>
      }
    >
      <form id="pdf-note-form" className={styles.form} onSubmit={submit} onKeyDown={onFormKeyDown}>
        <div className={styles.previewBox}>
          <span className={styles.refChip}>
            <FileTextIcon size={13} /> {label}
          </span>
          {includeImage && payload.image && <img className={styles.previewImage} src={payload.image.previewUrl} alt="Slide crop" />}
          {includeText && payload.quote && <p className={styles.quote}>{payload.quote}</p>}
        </div>

        <div className={styles.modeTabs}>
          <Button type="button" size="sm" variant={mode === 'existing' ? 'default' : 'outline'} onClick={() => setMode('existing')} disabled={notes.length === 0}>
            Existing note
          </Button>
          <Button type="button" size="sm" variant={mode === 'new' ? 'default' : 'outline'} onClick={() => setMode('new')}>
            New note
          </Button>
        </div>

        {mode === 'existing' ? (
          <div className={styles.field}>
            <label htmlFor="pdf-note-filter">Choose note</label>
            {notes.length > 6 && (
              <Input id="pdf-note-filter" type="search" placeholder="Filter notes…" value={filter} onChange={(e) => setFilter(e.target.value)} />
            )}
            <div className={styles.noteList} role="listbox" aria-label="Notes">
              {filtered.map((n) => {
                const folder = parentPath(placePath(sharedSpaces, n.path))
                const active = selectedPath === n.path
                return (
                  <button
                    key={n.path}
                    type="button"
                    role="option"
                    aria-selected={active}
                    className={`${styles.noteItem} ${active ? styles.noteItemActive : ''}`}
                    onClick={() => setSelectedPath(n.path)}
                  >
                    <span>{n.name}</span>
                    {folder && <span className={styles.noteFolder}>{folder}</span>}
                  </button>
                )
              })}
              {filtered.length === 0 && <p className="muted small">No matching notes.</p>}
            </div>
          </div>
        ) : (
          <div className={styles.field}>
            <label htmlFor="pdf-new-note-name">New note name</label>
            <Input id="pdf-new-note-name" value={newName} onChange={(e) => setNewName(e.target.value)} autoFocus />
          </div>
        )}

        <div className={styles.field}>
          <label htmlFor="pdf-note-comment">Note / explanation (optional)</label>
          <textarea
            id="pdf-note-comment"
            className={styles.textarea}
            placeholder="Add context or thoughts…"
            value={extraNote}
            onChange={(e) => setExtraNote(e.target.value)}
          />
        </div>

        <div className={styles.row}>
          {payload.image && (
            <label className={styles.check}>
              <Checkbox checked={includeImage} onCheckedChange={(checked) => setIncludeImage(checked === true)} />
              Include slide crop
            </label>
          )}
          {payload.quote && (
            <label className={styles.check}>
              <Checkbox checked={includeText} onCheckedChange={(checked) => setIncludeText(checked === true)} />
              Include quote
            </label>
          )}
          <label className={styles.check}>
            <Checkbox checked={openAfter} onCheckedChange={(checked) => setOpenAfter(checked === true)} />
            Open note after adding
          </label>
        </div>
      </form>
    </Modal>
  )
}

export function SendToDeckDialog({
  payload,
  decks,
  defaultDeckId = null,
  defaultTags = '',
  onRemember,
  onClose,
  onAdded,
  notify
}: {
  payload: PdfSnippetPayload
  decks: DeckInfo[]
  defaultDeckId?: number | null
  defaultTags?: string
  onRemember?: (deckId: number, tags: string) => void
  onClose: () => void
  onAdded: () => void
  notify: Notify
}) {
  const pdfFolder = parentPath(payload.pdfPath)
  const spaceDeck =
    (pdfFolder ? decks.find((d) => d.folderPath === pdfFolder) : undefined) ??
    (pdfFolder ? decks.find((d) => d.folderPath && isWithin(pdfFolder, d.folderPath)) : undefined)
  const initialDeck =
    defaultDeckId && decks.some((d) => d.id === defaultDeckId) ? defaultDeckId : (spaceDeck?.id ?? decks[0]?.id ?? 1)
  const [deckId, setDeckId] = useState<number>(initialDeck)
  const [placement, setPlacement] = useState<'front' | 'back'>('back')
  const [frontText, setFrontText] = useState(() => (payload.comment.trim() ? payload.comment.trim() : ''))
  const [backText, setBackText] = useState(() => payload.quote.trim())
  const [start] = useState({ frontText, backText })
  const [tags, setTags] = useState(defaultTags)
  const [includeImage, setIncludeImage] = useState(Boolean(payload.image))
  const [includeRef, setIncludeRef] = useState(true)
  const run = useRun(notify)
  const dirty = frontText !== start.frontText || backText !== start.backText || tags !== defaultTags
  const { close, question } = useDiscardQuestion(dirty, onClose, 'this card')

  const label = pdfRefLabel(payload.pdfPath, payload.page)
  const refAttr = formatPdfRef(payload.pdfPath, payload.page, payload.annotationId)

  const ready = frontText.trim().length > 0 || (placement === 'front' && includeImage && Boolean(payload.image))
  const backReady = backText.trim().length > 0 || (placement === 'back' && includeImage && Boolean(payload.image))

  const swapSides = (): void => {
    setFrontText(backText)
    setBackText(frontText)
    setPlacement((p) => (p === 'front' ? 'back' : 'front'))
  }

  const submit = (e?: FormEvent): void => {
    e?.preventDefault()
    if (!ready || !backReady) return
    void run(async () => {
      let imageHtml = ''
      if (includeImage && payload.image) {
        const fileName = await window.api.saveImage(`pdf-p${payload.page}.png`, payload.image.bytes)
        imageHtml = `<p><img src="${escapeHtml(fileName)}" alt="${escapeHtml(label)}"></p>`
      }
      const refHtml = includeRef ? `<p><span data-pdf-ref="${escapeHtml(refAttr)}">${escapeHtml(label)}</span></p>` : ''

      const frontParts: string[] = []
      if (frontText.trim()) frontParts.push(`<p>${textToHtml(frontText.trim())}</p>`)
      if (placement === 'front' && imageHtml) frontParts.push(imageHtml)

      const backParts: string[] = []
      if (backText.trim()) backParts.push(`<p>${textToHtml(backText.trim())}</p>`)
      if (placement === 'back' && imageHtml) backParts.push(imageHtml)
      if (refHtml) backParts.push(refHtml)

      await window.api.addCard({
        deckId,
        front: frontParts.join(''),
        back: backParts.join(''),
        tags
      })
      onRemember?.(deckId, tags)
      onAdded()
      const targetDeck = decks.find((d) => d.id === deckId)
      notify(`Card added to “${targetDeck?.name ?? 'deck'}”`)
      onClose()
    })
  }

  const onFormKeyDown = (e: KeyboardEvent<HTMLFormElement>): void => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && ready && backReady) {
      e.preventDefault()
      submit()
    }
  }

  return (
    <Modal
      title="Create flashcard from PDF"
      onClose={() => close()}
      keepOpen={dirty}
      notice={question}
      footer={
        <>
          <Button type="button" variant="outline" onClick={() => close()}>
            Cancel
          </Button>
          <Button type="submit" form="pdf-card-form" disabled={!ready || !backReady}>
            Add card
          </Button>
        </>
      }
    >
      <form id="pdf-card-form" className={styles.form} onSubmit={submit} onKeyDown={onFormKeyDown}>
        <div className={styles.previewBox}>
          <div className={styles.row}>
            <span className={styles.refChip}>
              <FileTextIcon size={13} /> {label}
            </span>
            <Button type="button" size="xs" variant="ghost" title="Swap front and back" onClick={swapSides}>
              <ArrowUpDownIcon size={12} /> Swap sides
            </Button>
          </div>
          {includeImage && payload.image && <img className={styles.previewImage} src={payload.image.previewUrl} alt="Slide crop" />}
        </div>

        <div className={styles.field}>
          <label>Deck</label>
          <DeckSelect decks={decks} value={deckId} onChange={(id) => id !== null && setDeckId(id)} />
        </div>

        <div className={styles.field}>
          <label htmlFor="pdf-card-front">Front (question)</label>
          <textarea
            id="pdf-card-front"
            className={styles.textarea}
            placeholder="What do you want to recall?"
            value={frontText}
            onChange={(e) => setFrontText(e.target.value)}
            autoFocus
          />
        </div>

        <div className={styles.field}>
          <label htmlFor="pdf-card-back">Back (answer)</label>
          <textarea
            id="pdf-card-back"
            className={styles.textarea}
            placeholder="Answer or explanation…"
            value={backText}
            onChange={(e) => setBackText(e.target.value)}
          />
        </div>

        <div className={styles.field}>
          <label>Tags</label>
          <TagInput value={tags} onChange={setTags} />
        </div>

        <div className={styles.row}>
          {payload.image && (
            <>
              <label className={styles.check}>
                <Checkbox checked={includeImage} onCheckedChange={(checked) => setIncludeImage(checked === true)} />
                Include slide crop on
              </label>
              <Button
                type="button"
                size="sm"
                variant={placement === 'front' ? 'default' : 'outline'}
                disabled={!includeImage}
                onClick={() => setPlacement('front')}
              >
                Front
              </Button>
              <Button
                type="button"
                size="sm"
                variant={placement === 'back' ? 'default' : 'outline'}
                disabled={!includeImage}
                onClick={() => setPlacement('back')}
              >
                Back
              </Button>
            </>
          )}
          <label className={styles.check}>
            <Checkbox checked={includeRef} onCheckedChange={(checked) => setIncludeRef(checked === true)} />
            Link back to slide
          </label>
        </div>
      </form>
    </Modal>
  )
}
