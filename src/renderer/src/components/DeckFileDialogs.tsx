import { useEffect, useMemo, useState } from 'react'
import type { ImportedIntoFolder } from '../../../shared/spaceFile'
import type { DeckFileInfo, DeckFilePreview, DeckFileResult, DeckInfo, ImportProgress, ImportResult } from '../../../shared/api'
import { displayPath } from '../decks'
import { useRun } from '../hooks'
import { useSetting } from '../settings'
import { plural, previewText, type Notify } from '../util'
import { Modal } from './Modal'
import { DeckSelect } from './DeckSelect'
import { ProgressSteps } from './ProgressSteps'
import { DialogButtons } from './ui'

// Deck files (.bsdeck, see src/main/deckFile.ts): a deck with its subdecks, its cards and their images, to share or
// to move to another device. Importing one shows what it is and what it would change before anything changes.

/** "840 KB", "1.2 MB". */
export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(Math.ceil(bytes / 1024), 1)} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`
}

const readAuthor = (stored: unknown): string => (typeof stored === 'string' ? stored : '')

/** Saves a deck (or some of its cards) as a deck file. */
export function ExportDeckFileDialog({
  deck,
  cardIds,
  notify,
  onClose
}: {
  deck: DeckInfo
  /** Only these cards: sharing single cards. */
  cardIds?: number[]
  notify: Notify
  onClose: () => void
}) {
  const [progress, setProgress] = useState(false)
  const [author, setAuthor] = useSetting('deckFileAuthor', readAuthor)
  const [info, setInfo] = useState<DeckFileInfo | null>(null)
  const run = useRun(notify)

  // the size of the file these options make; the author does not change it noticeably
  useEffect(() => {
    let live = true
    setInfo(null)
    window.api
      .deckFileInfo(deck.id, { progress, cardIds })
      .then((i) => live && setInfo(i))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [deck.id, progress, cardIds])

  const save = (): Promise<void> =>
    run(async () => {
      const r = await window.api.exportDeckFile(deck.id, { progress, author, cardIds })
      if (!r) return
      notify(`Saved ${plural(r.count, 'card')} as a deck file`)
      onClose()
    })

  const single = cardIds?.length
  return (
    <Modal
      title={single ? `Export ${single === 1 ? 'card' : plural(single, 'card')}` : `Export “${deck.name}”`}
      onClose={onClose}
      footer={<DialogButtons onCancel={onClose} onConfirm={() => void save()} confirmLabel="Save deck file…" />}
    >
      <p className="muted">
        {single
          ? 'A deck file for someone else to import into BrainSpace.'
          : 'A deck file to send to someone or to move to another device. A newer version of the file updates the deck and keeps what was learned.'}
      </p>
      <div className="form-grid">
        <label>
          Your name
          <input value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="Optional" maxLength={80} />
        </label>
        <label className="check">
          <input type="checkbox" checked={progress} onChange={(e) => setProgress(e.target.checked)} />
          Include my learning progress
        </label>
      </div>
      <p className="muted small deck-file-size" aria-live="polite">
        {info
          ? [
              plural(info.cards, 'card'),
              info.decks > 1 && plural(info.decks, 'deck'),
              info.images > 0 && plural(info.images, 'image'),
              formatSize(info.bytes)
            ]
              .filter(Boolean)
              .join(' · ')
          : '…'}
      </p>
    </Modal>
  )
}

/**
 * Opens a deck file (the one opened in Finder with `fromFinder`) and shows the import dialog for it, where nothing
 * changes until the user imports it. An Anki package chosen instead is imported at once, and `imported` is told.
 */
export async function openDeckFile(
  show: (preview: DeckFilePreview) => void,
  imported: (result: ImportResult) => void | Promise<void>,
  fromFinder = false,
  /** A space file chosen instead is imported at once, as a folder at the top level; this is told what it made. */
  spaceImported: (result: ImportedIntoFolder) => void = () => {}
): Promise<void> {
  const opened = await window.api.openDeckFile(fromFinder)
  if (!opened) return
  if ('anki' in opened) await imported(opened.anki)
  else if ('space' in opened) spaceImported(opened.space)
  else show(opened)
}

/** What an import did, one line each. */
function resultLines(r: DeckFileResult, update: boolean): string[] {
  const lines: string[] = []
  if (update) {
    if (r.added) lines.push(`${plural(r.added, 'new card')}`)
    if (r.updated) lines.push(`${plural(r.updated, 'card')} updated`)
    if (r.removed) lines.push(`${plural(r.removed, 'card')} deleted`)
    if (r.decksAdded) lines.push(`${plural(r.decksAdded, 'new subdeck')}`)
    if (r.decksUpdated) lines.push(`New look or options for ${plural(r.decksUpdated, 'deck')}`)
  } else if (r.decksAdded > 1) lines.push(`${plural(r.decksAdded - 1, 'subdeck')}`)
  if (r.images) lines.push(`${plural(r.images, 'image')}`)
  if (r.progress) lines.push(`Learning progress taken over for ${plural(r.progress, 'card')}`)
  return lines
}

const IMPORT_PHASES: ImportProgress['phase'][] = ['images', 'cards']
const IMPORT_STEPS = [
  { label: 'Copying images', weight: 40 },
  { label: 'Adding cards', weight: 60 }
]

/** The deck file as a card: what it is, from whom, and how big. */
function ShareCard({ preview }: { preview: DeckFilePreview }) {
  const cover = useMemo(
    () => (preview.cover ? URL.createObjectURL(new Blob([preview.cover.data as BlobPart])) : null),
    [preview.cover]
  )
  useEffect(() => () => void (cover && URL.revokeObjectURL(cover)), [cover])
  const date = preview.exportedAt ? new Date(preview.exportedAt).toLocaleDateString(undefined, { dateStyle: 'medium' }) : null
  return (
    <div className="share-card">
      <div className="share-cover" style={cover ? { backgroundImage: `url("${cover}")` } : undefined}>
        <span className="share-icon">{preview.icon ?? '📚'}</span>
      </div>
      <div className="share-body">
        <h3>{preview.name}</h3>
        {preview.description && <p className="share-description">{preview.description}</p>}
        <p className="muted small">
          {plural(preview.cards, 'card')}
          {preview.decks > 1 && ` · ${plural(preview.decks - 1, 'subdeck')}`}
          {preview.author && ` · by ${preview.author}`}
          {date && ` · ${date}`}
          {preview.progress && ' · with learning progress'}
        </p>
      </div>
    </div>
  )
}

/** Shows an opened deck file and imports it with the user's choices. */
export function ImportDeckFileDialog({
  preview,
  decks,
  notify,
  onClose,
  onImported,
  onUndone,
  onBusy
}: {
  preview: DeckFilePreview
  decks: DeckInfo[]
  notify: Notify
  onClose: () => void
  /** After importing: reload and open the deck. */
  onImported: (deckId: number) => Promise<void>
  /** After the import was undone: reload. */
  onUndone: () => Promise<void>
  onBusy?: (busy: boolean) => void
}) {
  const { plan } = preview
  const [progress, setProgress] = useState(preview.progress)
  const [deleteRemoved, setDeleteRemoved] = useState<Set<number>>(new Set())
  const [takeTheirs, setTakeTheirs] = useState<Set<string>>(new Set())
  /** Where a new deck goes; null for the top level. */
  const [parentId, setParentId] = useState<number | null>(null)
  const [importing, setImporting] = useState<ImportProgress | null>(null)
  const [result, setResult] = useState<DeckFileResult | null>(null)
  const run = useRun(notify)

  useEffect(() => window.api.onDeckFileProgress((p) => setImporting(p)), [])

  const toggle = <T,>(set: Set<T>, value: T, on: boolean): Set<T> => {
    const next = new Set(set)
    if (on) next.add(value)
    else next.delete(value)
    return next
  }

  const importIt = (): void => {
    setImporting({ phase: 'images', done: 0, total: 0 })
    onBusy?.(true)
    void run(async () => {
      const r = await window.api.importDeckFile(preview.token, {
        progress,
        deleteRemoved: [...deleteRemoved],
        takeTheirs: [...takeTheirs],
        parentId
      })
      await onImported(r.deckId)
      setResult(r)
    }).finally(() => {
      setImporting(null)
      onBusy?.(false)
    })
  }

  const undo = (r: DeckFileResult): Promise<void> =>
    run(async () => {
      await window.api.undoChange(r.undoToken)
      onClose()
      await onUndone()
      notify(plan.update ? 'The update was undone' : 'The import was undone')
    })

  if (importing) {
    const current = IMPORT_PHASES.indexOf(importing.phase)
    return (
      <ProgressSteps
        title={`Importing “${preview.name}”`}
        steps={IMPORT_STEPS}
        current={current < 0 ? 0 : current}
        done={importing.done}
        total={importing.total}
        note="Large decks take a few seconds. Please keep the app open."
      />
    )
  }

  if (result) {
    const deck = decks.find((d) => d.id === result.deckId)
    const where = deck ? displayPath(deck.path) : preview.name
    const lines = resultLines(result, plan.update)
    return (
      <Modal
        title={plan.update ? 'Deck updated' : 'Deck imported'}
        onClose={onClose}
        footer={
          <>
            <button onClick={() => void undo(result)}>Undo</button>
            <span className="spacer" />
            <button className="primary" onClick={onClose}>
              Done
            </button>
          </>
        }
      >
        <div className="import-done">
          <span className="import-done-mark" aria-hidden="true">
            ✓
          </span>
          <div>
            <p className="import-done-headline">
              {plan.update
                ? lines.length
                  ? `“${where}” is up to date`
                  : `You had this version of “${where}” already`
                : `${plural(result.added, 'card')} imported into “${where}”`}
            </p>
            {lines.length > 0 && (
              <ul className="import-done-list">
                {lines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            )}
            {plan.update && <p className="muted small">What you have learned is kept.</p>}
          </div>
        </div>
      </Modal>
    )
  }

  const updated = plan.deckId === null ? null : decks.find((d) => d.id === plan.deckId)

  const changes: string[] = []
  if (plan.cards.add) changes.push(`${plural(plan.cards.add, 'new card')}`)
  if (plan.cards.update) changes.push(`${plural(plan.cards.update, 'updated card')}`)
  if (plan.decks.add && plan.update) changes.push(`${plural(plan.decks.add, 'new subdeck')}`)
  if (plan.decks.update) changes.push(`new look or options for ${plural(plan.decks.update, 'deck')}`)

  return (
    <Modal
      title={plan.update ? 'Update deck' : 'Import deck'}
      onClose={onClose}
      footer={<DialogButtons onCancel={onClose} onConfirm={importIt} confirmLabel={plan.update ? 'Update' : 'Import'} />}
    >
      <ShareCard preview={preview} />
      {preview.skipped.length > 0 && (
        <p className="deck-file-note">
          This file is from a newer version of BrainSpace. What this version does not know is left out:{' '}
          <span className="muted">{preview.skipped.join(', ')}</span>
        </p>
      )}
      <div className="import-plan">
        {plan.deckId === null ? (
          <label className="import-where">
            Import into
            <DeckSelect decks={decks} value={parentId} onChange={setParentId} noneLabel="All decks (top level)" />
          </label>
        ) : (
          updated && (
            <p className="muted small">
              Updates “{displayPath(updated.path)}”, which stays where it is.
            </p>
          )
        )}
        {plan.update ? (
          <p>
            You have this deck already. {changes.length ? `This version brings ${changes.join(', ')}.` : 'This version brings no changes.'}{' '}
            {plan.cards.unchanged > 0 && `${plural(plan.cards.unchanged, 'card')} stay as they are.`} What you have learned is
            kept: no card starts over.
          </p>
        ) : (
          <p>
            Adds “{preview.name}” with {plural(plan.cards.add, 'card')}
            {plan.decks.add > 1 && ` in ${plural(plan.decks.add, 'deck')}`}.
          </p>
        )}
        {preview.progress && (
          <label className="check">
            <input type="checkbox" checked={progress} onChange={(e) => setProgress(e.target.checked)} />
            Take over the learning progress from the file
            <span className="hint">
              ({plan.progress ? `${plural(plan.progress, 'card')}; ` : ''}never replaces progress you have)
            </span>
          </label>
        )}
      </div>

      {plan.conflicts.length > 0 && (
        <section className="import-section">
          <h4>Changed by you and in the file</h4>
          <p className="muted small">Your version stays unless you choose the one from the file.</p>
          <ul className="import-list">
            {plan.conflicts.map((c) => (
              <li key={c.uid} className="conflict">
                <div className="conflict-versions">
                  <span>
                    <b>Yours:</b> {previewText(c.mine.front)} — {previewText(c.mine.back)}
                  </span>
                  <span>
                    <b>File:</b> {previewText(c.theirs.front)} — {previewText(c.theirs.back)}
                  </span>
                </div>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={takeTheirs.has(c.uid)}
                    onChange={(e) => setTakeTheirs(toggle(takeTheirs, c.uid, e.target.checked))}
                  />
                  Use the file’s
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}

      {plan.removed.length > 0 && (
        <section className="import-section">
          <h4>No longer in the deck</h4>
          <p className="muted small">
            {plural(plan.removed.length, 'card')} from the earlier version {plan.removed.length === 1 ? 'was' : 'were'} taken out. They
            stay unless you delete them.{' '}
            <button
              type="button"
              className="link"
              onClick={() =>
                setDeleteRemoved(deleteRemoved.size === plan.removed.length ? new Set() : new Set(plan.removed.map((r) => r.id)))
              }
            >
              {deleteRemoved.size === plan.removed.length ? 'Keep all' : 'Delete all'}
            </button>
          </p>
          <ul className="import-list">
            {plan.removed.map((r) => (
              <li key={r.id}>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={deleteRemoved.has(r.id)}
                    onChange={(e) => setDeleteRemoved(toggle(deleteRemoved, r.id, e.target.checked))}
                  />
                  Delete “{previewText(r.front)}”
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="muted small">The whole import can be undone afterwards.</p>
    </Modal>
  )
}
