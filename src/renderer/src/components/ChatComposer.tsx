import { providerKind } from '../../../shared/ai'
import { useAiSettings } from '../settings'
import styles from '@/css/ChatComposer.module.css'
import { memo, useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { AtSignIcon, PlusIcon, XIcon } from 'lucide-react'
import { PromptInput, PromptInputButton, PromptInputFooter, PromptInputTextarea, PromptInputTools } from '@/components/ai-elements/prompt-input'
import { Button } from '@/components/shadcn/button'

import { chatFileUploadUrl, chatFileUrl, type DeckInfo } from '../../../shared/api'
import { CHAT_FILE_ACCEPT, CHAT_FILE_BYTES, isChatFile, type ChatAttachment, type ChatNote, type ChatReference, type StoredChatFile } from '../../../shared/chat'
import { displayPath } from '../decks'
import { allNotes } from '../../../shared/notes'
import { addDraftAttachments, setDraft, trackFileUpload } from '../assistant'
import { mentionAt, referenceKey, removeMention } from '../chatComposer'
import { errorMessage, previewText, type Notify } from '../util'

export const attachmentChip = (a: ChatAttachment): string => `${styles.attachmentChip} ${a.kind === 'image' ? styles.imageChip : ''}`

export const AttachmentLabel = memo(function AttachmentLabel({ attachment: a }: { attachment: ChatAttachment }) {
  if (a.kind === 'image') return <><img className={styles.attachmentImage} src={chatFileUrl(a.id)} alt={a.title} /><span>{a.title}</span></>
  if (a.kind === 'pdf') return <><span className={styles.pdfBadge}>PDF</span><span className={styles.fileTitle}>{a.title}</span></>
  if (a.kind === 'note') return <>{`Note: ${a.title}`}</>
  return <>{a.kind === 'deck' ? `Deck: ${displayPath(a.title)}` : `Card: ${a.title}`}</>
})

const discardUpload = (id: string): void => void fetch(chatFileUrl(id), { method: 'DELETE' }).catch(() => {})

/** The window has to decode an image before it is sent; the main process only checks its bytes. */
async function assertDecodable(file: File): Promise<void> {
  const url = URL.createObjectURL(file)
  try {
    await new Promise<void>((resolve, reject) => {
      const image = new Image()
      image.onload = () => resolve()
      image.onerror = () => reject(new Error(`${file.name}: use PNG, JPEG, GIF, WebP, or PDF.`))
      image.src = url
    })
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function uploadFile(file: File): Promise<StoredChatFile> {
  const kind = (await file.slice(0, 5).text()) === '%PDF-' ? 'pdf' : 'image'
  if (file.size > CHAT_FILE_BYTES[kind].max) throw new Error(`${file.name}: ${CHAT_FILE_BYTES[kind].tooLarge}`)
  if (kind === 'image') await assertDecodable(file)
  const res = await fetch(chatFileUploadUrl(), { method: 'POST', body: file })
  if (!res.ok) throw new Error(`${file.name}: ${await res.text()}`)
  return (await res.json()) as StoredChatFile
}

export function ChatComposer({ draftId, text, attachments, decks, composer, placeholder, onKeyDown, onSubmit, notify, children }: {
  draftId: number
  text: string
  attachments: ChatAttachment[]
  decks: DeckInfo[]
  composer: RefObject<HTMLTextAreaElement | null>
  placeholder: string
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void
  onSubmit: () => void
  notify: Notify
  children: ReactNode
}) {
  const filesAllowed = providerKind(useAiSettings()) === 'claude'
  const fileInput = useRef<HTMLInputElement>(null)
  const [caret, setCaret] = useState(0)
  const [dismissed, setDismissed] = useState(true)
  const [cards, setCards] = useState<ChatReference[]>([])
  const [searching, setSearching] = useState(false)
  const [notes, setNotes] = useState<ChatNote[]>([])
  const [selected, setSelected] = useState(0)
  const [dragging, setDragging] = useState(false)
  const mention = dismissed ? null : mentionAt(text, caret)
  const query = mention?.query ?? ''
  const open = !!mention
  const deckResults: ChatReference[] = decks.filter((d) => d.path.toLocaleLowerCase().includes(query.toLocaleLowerCase())).slice(0, 8).map((d) => ({ kind: 'deck', id: d.id, title: d.path }))
  const noteResults = notes.filter((n) => n.id.toLocaleLowerCase().includes(query.toLocaleLowerCase())).slice(0, 8)
  const results: (ChatReference | ChatNote)[] = [...deckResults, ...noteResults, ...cards]

  useEffect(() => {
    setCards([])
    setSelected(0)
    if (!open) return
    let cancelled = false
    setSearching(true)
    void window.api.noteTree().then((tree) => {
      if (!cancelled) setNotes(allNotes(tree).map((n) => ({ kind: 'note', id: n.path, title: n.path.replace(/\.md$/i, '') })))
    }).catch(() => { if (!cancelled) setNotes([]) })
    const timer = setTimeout(() => {
      void window.api.searchCards(query, null, 8).then((found) => {
        if (!cancelled) setCards(found.map((c) => ({ kind: 'card', id: c.id, title: `${previewText(c.front).slice(0, 90)} · ${displayPath(c.deckName)}` })))
      }).catch((e) => { if (!cancelled) notify(errorMessage(e), 'error') }).finally(() => { if (!cancelled) setSearching(false) })
    }, 150)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [query, open, draftId, notify])

  useEffect(() => { setDismissed(true); setDragging(false) }, [draftId])

  const select = (reference: ChatReference | ChatNote): void => {
    if (!mention) return
    const next = removeMention(text, mention)
    addDraftAttachments(draftId, [reference])
    setDraft(draftId, { text: next.text })
    setDismissed(true)
    requestAnimationFrame(() => { composer.current?.focus(); composer.current?.setSelectionRange(next.caret, next.caret) })
  }

  const attach = async (files: File[]): Promise<void> => {
    if (!filesAllowed || !files.length) return
    // Bound to the conversation it started in, and counted so sending waits for it.
    trackFileUpload(draftId, 1)
    try {
      for (const file of files) {
        try {
          const stored = await uploadFile(file)
          try {
            addDraftAttachments(draftId, [{ title: file.name || 'Pasted file', ...stored }])
          } catch (e) { discardUpload(stored.id); throw e }
        } catch (e) { notify(errorMessage(e), 'error') }
      }
    } finally { trackFileUpload(draftId, -1) }
  }

  const keyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.nativeEvent.isComposing) return
    const action = referenceKey(e.key, e.shiftKey, !!mention)
    if (action) {
      e.preventDefault()
      if (action === 'dismiss') { e.stopPropagation(); setDismissed(true) }
      else if (action === 'select') { if (results[selected]) select(results[selected]) }
      else setSelected((n) => (n + (action === 'next' ? 1 : -1) + results.length) % Math.max(1, results.length))
      return
    }
    onKeyDown(e)
  }

  const referenceCaret = (): void => {
    const box = composer.current, start = box?.selectionStart ?? text.length, end = box?.selectionEnd ?? start
    const prefix = start && !/\s/.test(text[start - 1]) ? ' @' : '@'
    setDraft(draftId, { text: text.slice(0, start) + prefix + text.slice(end) })
    setCaret(start + prefix.length); setDismissed(false)
    requestAnimationFrame(() => { composer.current?.focus(); composer.current?.setSelectionRange(start + prefix.length, start + prefix.length) })
  }

  return <div className={`${styles.root} ${dragging ? styles.dragging : ''}`}
    onDragOver={(e) => { if (filesAllowed && e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setDragging(true) } }}
    onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false) }}
    onDrop={(e) => { e.preventDefault(); setDragging(false); void attach(Array.from(e.dataTransfer.files)) }}>
    {attachments.length > 0 && <div className={styles.attachments}>
      {attachments.map((a) => <span key={`${a.kind}${a.id}`} className={attachmentChip(a)}>
        <AttachmentLabel attachment={a} />
        <Button type="button" variant="ghost" size="icon-xs" className={styles.removeAttachment} aria-label={`Remove ${a.title}`} onClick={() => {
          setDraft(draftId, { attachments: attachments.filter((x) => !(x.kind === a.kind && x.id === a.id)) })
          if (isChatFile(a)) discardUpload(a.id)
        }}><XIcon /></Button>
      </span>)}
    </div>}
    {open && <div id="chat-references" role="listbox" aria-label="Reference a deck, card or note" className={styles.referencePicker}>
      {results.map((r, i) => <Button type="button" variant="ghost" role="option" aria-selected={i === selected} id={`chat-reference-${i}`} key={`${r.kind}${r.id}`}
        className={`${styles.referenceOption} ${i === selected ? styles.selectedReference : ''}`}
        onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setSelected(i)} onClick={() => select(r)}>
        <span className={styles.referenceKind}>{r.kind === 'deck' ? 'Deck' : r.kind === 'note' ? 'Note' : 'Card'}</span><span className={styles.referenceTitle}>{r.kind === 'deck' ? displayPath(r.title) : r.title}</span>
      </Button>)}
      {!results.length && <p className={styles.emptyReferences}>{searching ? 'Searching…' : 'No decks, cards or notes found'}</p>}
    </div>}
    <PromptInput onSubmit={onSubmit} className={styles.prompt}>
        <PromptInputTextarea ref={composer} rows={2} aria-label="Message" placeholder={placeholder} value={text}
          aria-expanded={open} aria-controls={open ? 'chat-references' : undefined} aria-autocomplete="list" aria-activedescendant={open && results[selected] ? `chat-reference-${selected}` : undefined}
          onChange={(e) => { setDraft(draftId, { text: e.target.value }); setCaret(e.target.selectionStart); setDismissed(false) }}
          onBlur={() => setDismissed(true)} onSelect={(e) => { setCaret(e.currentTarget.selectionStart) }} onKeyDown={keyDown}
          onPaste={(e) => {
            const files = Array.from(e.clipboardData.files)
            // Spreadsheet cells and the like paste as text, with a file alongside it.
            if (files.some((f) => f.type.startsWith('image/') || f.type === 'application/pdf') || (files.length && !e.clipboardData.getData('text/plain'))) { e.preventDefault(); void attach(files) }
          }} />
      <PromptInputFooter className={styles.footer}>
        <PromptInputTools className={styles.tools}>
          <input ref={fileInput} type="file" accept={CHAT_FILE_ACCEPT} multiple hidden onChange={(e) => { void attach(Array.from(e.target.files ?? [])); e.target.value = '' }} />
          {filesAllowed && <PromptInputButton title="Attach images or PDFs (PNG, JPEG, GIF, WebP, PDF)" aria-label="Attach images or PDFs" onClick={() => fileInput.current?.click()}><PlusIcon /></PromptInputButton>}
          <PromptInputButton title="Reference a deck, card or note" aria-label="Reference a deck, card or note" onClick={referenceCaret}><AtSignIcon /></PromptInputButton>
        </PromptInputTools>
        {children}
      </PromptInputFooter>
    </PromptInput>
  </div>
}
