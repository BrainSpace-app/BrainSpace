import tagStyles from '../css/TagInput.module.css'
import styles from '../css/Cards.module.css'
import { Suspense, lazy, memo, useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { TagChip, TagInput, TagList } from './TagInput'
import { parseTags } from '../tags'
import type { CardRecord, DeckInfo } from '../../../shared/api'
import type { SyncCardVersion } from '../../../shared/sync'
import historyStyles from '../css/CardHistory.module.css'
import { useRun } from '../hooks'
import { changeCards } from '../data'
import { useKeysOutsideDialogs } from '../dialogLayers'
import { KIND_LABEL, errorMessage, formatDue, plural, previewText, type Notify } from '../util'
import { ExportDeckFileDialog } from './DeckFileDialogs'
import { DeckSelect } from './DeckSelect'
import { FieldInput } from './FieldInput.lazy'
import { Modal, useDiscardQuestion } from './Modal'
import { CardContent } from './CardContent'
import { RowMenu, useContextMenu, type MenuItem } from './RowMenu'
import type { VariantsEditor as Editor, VariantsEditorHandle } from './VariantsEditor'
import { CardTypeIcon, TYPE_HINTS } from './CardTypeIcon'
import { TYPE_LABELS, variantSummary, type Variant } from '../../../shared/cardTypes'
import { useCardTypeSettings } from './CardTypeSettings'
import { Bookmark, ChevronLeftIcon, ChevronRightIcon, FolderInputIcon, PauseIcon, PencilIcon, PlayIcon, RotateCcwIcon, Trash2Icon, X } from 'lucide-react'
import bookmarkStyles from '../css/Bookmarks.module.css'
import { BookmarkMark } from './Bookmark'
import typeStyles from '../css/CardTypes.module.css'
import { SameFrontNote } from './SameFrontNote'
import { DialogButtons, IconButton } from './ui'
import { Button } from './shadcn/button'
import { Checkbox } from './shadcn/checkbox'
import { usePluginCardMenu } from '../plugins/slots'

const PAGE = 200

/** The cards of a deck (with its subdecks), or of all decks, matching `query`, with an editor. */
export function CardList({
  decks,
  deckId,
  query,
  version,
  onCount,
  onChanged,
  onTag,
  notify,
  empty,
  compact = false
}: {
  decks: DeckInfo[]
  deckId: number | readonly number[] | null
  query: string
  /** Changes whenever cards may have changed elsewhere. */
  version: number
  /** Reports how many cards are listed, and whether there are more. */
  onCount: (count: number, more: boolean) => void
  onChanged: () => void
  /** A tag in the list was clicked. */
  onTag: (tag: string) => void
  notify: Notify
  /** Shown when no card is listed, in place of the usual message. */
  empty?: ReactNode
  compact?: boolean
}) {
  const [cards, setCards] = useState<CardRecord[]>([])
  /** Until the first search answers, an empty list says nothing. */
  const [loaded, setLoaded] = useState(false)
  const [cardTypes] = useCardTypeSettings()
  const pluginCardMenu = usePluginCardMenu(notify)
  /** The card shown in the viewer, while it is open. */
  const [viewing, setViewing] = useState<{ id: number; edit: boolean } | null>(null)
  const closeViewer = useCallback(() => setViewing(null), [])
  const context = useContextMenu()
  const [now, setNow] = useState(Date.now())
  const [selected, setSelected] = useState<Set<number>>(new Set())
  /** The card clicked last, where a Shift-click range starts. */
  const anchor = useRef<number | null>(null)
  /** The cards waiting for the user to pick the deck to move them to. */
  const [moving, setMoving] = useState<number[] | null>(null)
  /** The cards being shared as a deck file. */
  const [sharing, setSharing] = useState<number[] | null>(null)
  const run = useRun(notify)

  // the list loads PAGE cards at a time, and more when scrolled near its end
  const [limit, setLimit] = useState(PAGE)
  const more = cards.length >= limit

  // a ref, so a new callback on every render does not reload the list
  const onCountRef = useRef(onCount)
  onCountRef.current = onCount
  // reported only when it changes: each report renders the page around the list
  const reported = useRef<string | null>(null)
  const report = useCallback((count: number, more: boolean): void => {
    if (reported.current === `${count} ${more}`) return
    reported.current = `${count} ${more}`
    onCountRef.current(count, more)
  }, [])

  const load = useCallback(async () => {
    const found = await window.api.searchCards(query, deckId, limit)
    setCards((old) => keepUnchanged(old, found))
    setLoaded(true)
    report(found.length, found.length >= limit)
    setNow(Date.now())
  }, [query, deckId, limit, report])

  useEffect(() => {
    const timer = setTimeout(() => load().catch((e) => notify(errorMessage(e), 'error')), 150)
    return () => clearTimeout(timer)
  }, [load, notify, version])

  useEffect(() => {
    setSelected(new Set())
    anchor.current = null
    setLimit(PAGE)
  }, [deckId, query])

  const refresh = async (): Promise<void> => {
    await load()
    onChanged()
  }

  /** Changes cards; the toast offers to undo it. */
  const act = (ids: number[], action: CardAction): void => {
    if (ids.length === 0) return
    const what = ids.length === 1 ? 'Card' : plural(ids.length, 'card')
    const change = {
      suspend: [() => window.api.setSuspended(ids, true), 'suspended'],
      unsuspend: [() => window.api.setSuspended(ids, false), 'unsuspended'],
      bookmark: [() => window.api.setBookmarked(ids, true), 'bookmarked'],
      unbookmark: [() => window.api.setBookmarked(ids, false), 'no longer bookmarked'],
      reset: [() => window.api.resetCards(ids), 'reset to new'],
      delete: [() => window.api.deleteCards(ids), 'deleted']
    } as const
    const [call, done] = change[action]
    void run(() => changeCards(call, `${what} ${done}`, notify, refresh))
    setSelected(new Set())
  }

  const moveTo = (ids: number[], target: DeckInfo): void => {
    const what = ids.length === 1 ? 'Card' : plural(ids.length, 'card')
    void run(() => changeCards(() => window.api.moveCards(ids, target.id), `${what} moved to “${target.name}”`, notify, refresh))
    setSelected(new Set())
    setMoving(null)
  }

  /**
   * Selects like the Finder: ⌘ (Ctrl) adds or removes one card, Shift adds the range from the card
   * clicked last. Returns false for a plain click, which the row uses to open the card.
   */
  const select = (index: number, e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }, plainToggles: boolean): boolean => {
    const id = cards[index].id
    if (e.shiftKey && anchor.current !== null && cards[anchor.current]) {
      const [from, to] = [Math.min(anchor.current, index), Math.max(anchor.current, index)]
      setSelected((prev) => new Set([...prev, ...cards.slice(from, to + 1).map((c) => c.id)]))
      return true
    }
    if (!(e.metaKey || e.ctrlKey || plainToggles)) return false
    anchor.current = index
    setSelected((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })
    return true
  }

  // ⌘A selects every card in the list, Escape clears the selection (not while typing somewhere)
  useKeysOutsideDialogs((e) => {
    if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable="true"]')) return
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a' && cards.length) {
      e.preventDefault()
      setSelected(new Set(cards.map((c) => c.id)))
    } else if (e.key === 'Escape' && selected.size) setSelected(new Set())
  })
  const chosen = cards.filter((c) => selected.has(c.id))
  const allChosen = cards.length > 0 && chosen.length === cards.length

  /**
   * The right-click menu. As in Finder, it acts on the selection when the card is part of it;
   * otherwise the card becomes the selection.
   */
  const menuFor = (card: CardRecord): MenuItem[] => {
    const group = selected.has(card.id) ? chosen : [card]
    if (!selected.has(card.id)) {
      setSelected(new Set([card.id]))
      anchor.current = cards.indexOf(card)
    }
    const ids = group.map((c) => c.id)
    const n = group.length === 1 ? '' : ` ${plural(group.length, 'card')}`
    return [
      ...(group.length === 1
        ? ([
            ['Open', () => setViewing({ id: card.id, edit: false })],
            ['Edit', () => setViewing({ id: card.id, edit: true })],
            ...pluginCardMenu(card)
          ] as MenuItem[])
        : []),
      ...(group.some((c) => !c.bookmarked) ? [[`Bookmark${n}`, () => act(ids, 'bookmark')] as MenuItem] : []),
      ...(group.some((c) => c.bookmarked) ? [[`Remove bookmark${n === '' ? '' : ` from${n}`}`, () => act(ids, 'unbookmark')] as MenuItem] : []),
      ...(group.some((c) => !c.suspended) ? [[`Suspend${n}`, () => act(ids, 'suspend')] as MenuItem] : []),
      ...(group.some((c) => c.suspended) ? [[`Unsuspend${n}`, () => act(ids, 'unsuspend')] as MenuItem] : []),
      [`Move${n} to deck…`, () => setMoving(ids)],
      [`Export${n} as a deck file…`, () => setSharing(ids)],
      ...(group.some((c) => c.kind !== 'new') ? [[`Reset${n} to new`, () => act(ids, 'reset')] as MenuItem] : []),
      [`Delete${n}`, () => act(ids, 'delete'), true]
    ]
  }

  // the latest handlers behind stable functions, so a change to one row does not render every other row
  const latest = useRef({ select, menuFor, act, onTag, show: context.show })
  latest.current = { select, menuFor, act, onTag, show: context.show }
  const [rowActions] = useState<RowActions>(() => ({
    open: (index, card, e) => {
      if (!latest.current.select(index, e, false)) setViewing({ id: card.id, edit: false })
    },
    check: (index, e) => {
      e.stopPropagation()
      latest.current.select(index, e, true)
    },
    menu: (e, card) => latest.current.show(e, latest.current.menuFor(card)),
    change: (ids, action) => latest.current.act(ids, action),
    tag: (tag) => latest.current.onTag(tag)
  }))

  return (
    <>
      {cards.length === 0 ? (
        loaded && <p className="muted empty-small">{empty ?? (query ? 'No cards match.' : 'No cards yet.')}</p>
      ) : (
        <div className="table-wrap">
          {chosen.length > 0 && (
            <div className="bulk-bar">
              <b>{plural(chosen.length, 'card')} selected</b>
              <span className="spacer" />
              {chosen.some((c) => !c.bookmarked) && (
                <button className="with-icon" onClick={() => act(chosen.map((c) => c.id), 'bookmark')}>
                  <Bookmark /> Bookmark
                </button>
              )}
              {chosen.some((c) => c.bookmarked) && (
                <button className="with-icon" onClick={() => act(chosen.map((c) => c.id), 'unbookmark')}>
                  <Bookmark /> Remove bookmark
                </button>
              )}
              {chosen.some((c) => !c.suspended) && (
                <button className="with-icon" onClick={() => act(chosen.map((c) => c.id), 'suspend')}>
                  <PauseIcon size={18} /> Suspend
                </button>
              )}
              {chosen.some((c) => c.suspended) && (
                <button className="with-icon" onClick={() => act(chosen.map((c) => c.id), 'unsuspend')}>
                  <PlayIcon size={18} /> Unsuspend
                </button>
              )}
              <button className="with-icon" onClick={() => setMoving(chosen.map((c) => c.id))}>
                <FolderInputIcon size={18} /> Move to…
              </button>
              {chosen.some((c) => c.kind !== 'new') && (
                <button
                  className="with-icon"
                  title="Make the cards new again; their review history stays"
                  onClick={() => act(chosen.map((c) => c.id), 'reset')}
                >
                  <RotateCcwIcon size={18} /> Reset progress
                </button>
              )}
              <button className="with-icon danger" onClick={() => act(chosen.map((c) => c.id), 'delete')}>
                <Trash2Icon size={18} /> Delete
              </button>
              <button onClick={() => setSelected(new Set())}>Clear</button>
            </div>
          )}
          <div
            className="table-scroll"
            onScroll={(e) => {
              const box = e.currentTarget
              if (more && box.scrollTop + box.clientHeight > box.scrollHeight - 300) setLimit(cards.length + PAGE)
            }}
          >
          <table className={`cards ${compact ? styles.compact : ''}`}>
            <thead>
              <tr>
                <th className="col-check">
                  <Checkbox
                    aria-label={allChosen ? 'Select no cards' : 'Select all cards'}
                    title={allChosen ? 'Select none' : 'Select all'}
                    checked={allChosen ? true : chosen.length > 0 ? 'indeterminate' : false}
                    onCheckedChange={() => setSelected(allChosen ? new Set() : new Set(cards.map((c) => c.id)))}
                  />
                </th>
                <th className="col-num">#</th>
                <th>Front</th>
                <th>Back</th>
                <th className="col-status">Status</th>
                <th className="col-actions" />
              </tr>
            </thead>
            <tbody>
              {cards.map((c, i) => (
                <CardRow key={c.id} card={c} index={i} selected={selected.has(c.id)} showTypes={cardTypes.on} due={formatDue(c, now)} actions={rowActions} />
              ))}
            </tbody>
          </table>
          {more && <p className="muted small table-note">Loading more cards…</p>}
          </div>
        </div>
      )}

      {moving && (
        <MoveCardsDialog
          count={moving.length}
          decks={decks}
          onMove={(target) => moveTo(moving, target)}
          onClose={() => setMoving(null)}
        />
      )}

      {sharing && (
        <ExportDeckFileDialog
          // the file's deck: the one open, or on "All decks" the first card's
          deck={decks.find((d) => d.id === (typeof deckId === 'number' ? deckId : cards.find((c) => c.id === sharing[0])?.deckId))!}
          cardIds={sharing}
          notify={notify}
          onClose={() => setSharing(null)}
        />
      )}

      {viewing !== null && (
        <CardViewer
          cards={cards}
          startId={viewing.id}
          startEditing={viewing.edit}
          decks={decks}
          notify={notify}
          onClose={closeViewer}
          onChanged={refresh}
          onNeedMore={() => more && setLimit(cards.length + PAGE)}
        />
      )}
      {context.menu}
    </>
  )
}

/** The cards found, with the objects in `old` for those that did not change, so their rows need not render again. */
function keepUnchanged(old: CardRecord[], found: CardRecord[]): CardRecord[] {
  const before = new Map(old.map((c) => [c.id, c]))
  return found.map((c) => {
    const previous = before.get(c.id)
    return previous && JSON.stringify(previous) === JSON.stringify(c) ? previous : c
  })
}

type CardAction = 'suspend' | 'unsuspend' | 'bookmark' | 'unbookmark' | 'reset' | 'delete'

type RowActions = {
  open: (index: number, card: CardRecord, e: MouseEvent) => void
  check: (index: number, e: MouseEvent) => void
  menu: (e: MouseEvent, card: CardRecord) => void
  change: (ids: number[], action: CardAction) => void
  tag: (tag: string) => void
}

const CardRow = memo(function CardRow({
  card: c,
  index: i,
  selected,
  showTypes,
  due,
  actions
}: {
  card: CardRecord
  index: number
  selected: boolean
  showTypes: boolean
  due: string
  actions: RowActions
}) {
  const hasTags = parseTags(c.tags).length > 0
  const hasTypes = showTypes && c.variants.length > 0
  return (
    <tr
      className={`${c.suspended ? 'suspended' : ''} ${selected ? 'selected' : ''}`}
      onClick={(e) => actions.open(i, c, e)}
      onContextMenu={(e) => actions.menu(e, c)}
    >
      <td className="col-check" onClick={(e) => actions.check(i, e)}>
        <Checkbox aria-label={`Select card ${i + 1}`} checked={selected} />
      </td>
      <td className="col-num">{i + 1}</td>
      <td>
        <div className={styles.card}>
          <div className={styles.front}>
            {c.bookmarked && <BookmarkMark className={bookmarkStyles.inline} />}
            <button type="button" className={styles.openCard}>
              <span className={styles.text}>{previewText(c.front)}</span>
            </button>
          </div>
          {(hasTags || hasTypes) && (
            <div className={styles.details}>
              {hasTags && <TagList tags={c.tags} onTag={actions.tag} />}
              {hasTypes && <CardTypeIcons variants={c.variants} />}
            </div>
          )}
        </div>
      </td>
      <td>
        <span className={styles.text}>{previewText(c.back)}</span>
      </td>
      <td className={styles.status} title={!c.suspended && c.kind !== 'new' ? due : undefined}>
        <span className={`pill ${c.suspended ? 'susp' : c.kind}`}>
          {c.suspended ? 'Suspended' : KIND_LABEL[c.kind]}
        </span>
        {/* when it is due, for cards that have a date (not new, not suspended) */}
        {!c.suspended && c.kind !== 'new' && <span className={styles.due}>{due}</span>}
      </td>
      <td className="col-actions">
        <div className="row-buttons">
          <IconButton
            small
            className={c.bookmarked ? bookmarkStyles.on : ''}
            icon={<Bookmark />}
            title={c.bookmarked ? 'Remove bookmark' : 'Bookmark'}
            onClick={() => actions.change([c.id], c.bookmarked ? 'unbookmark' : 'bookmark')}
          />
          {c.suspended ? (
            <IconButton small icon={<PlayIcon size={18} />} title="Unsuspend" onClick={() => actions.change([c.id], 'unsuspend')} />
          ) : (
            <IconButton small icon={<PauseIcon size={18} />} title="Suspend" onClick={() => actions.change([c.id], 'suspend')} />
          )}
          <IconButton small icon={<Trash2Icon size={18} />} title="Delete" onClick={() => actions.change([c.id], 'delete')} />
        </div>
      </td>
    </tr>
  )
})

/** Edits one card in a dialog (e.g. from the sidebar search). */
export const CardEditor = ({
  card,
  decks,
  notify,
  onClose,
  onChanged
}: {
  card: CardRecord
  decks: DeckInfo[]
  notify: Notify
  onClose: () => void
  onChanged: () => Promise<void>
}) => <CardViewer cards={[card]} startId={card.id} editOnly decks={decks} notify={notify} onClose={onClose} onChanged={onChanged} />

/**
 * Shows cards one at a time as they look when studying, to click through with ‹ › or the arrow keys,
 * and edits the shown card in the same overlay ("Edit", top right). With `editOnly` it only edits.
 */
export function CardViewer({
  cards,
  startId,
  editOnly = false,
  startEditing = false,
  decks,
  notify,
  onClose,
  onChanged,
  onNeedMore
}: {
  cards: CardRecord[]
  startId: number
  editOnly?: boolean
  /** Opens with the card's editor; Cancel goes on to the card itself. */
  startEditing?: boolean
  decks: DeckInfo[]
  notify: Notify
  onClose: () => void
  /** Reloads the cards after a change. */
  onChanged: () => Promise<void>
  /** Asks for more cards when the last loaded one is shown. */
  onNeedMore?: () => void
}) {
  const [id, setId] = useState(startId)
  const [editing, setEditing] = useState(editOnly || startEditing)
  const [formDirty, setFormDirty] = useState(false)
  const [formActions, setFormActions] = useState<HTMLElement | null>(null)
  const [cardTypes] = useCardTypeSettings()
  const pluginCardMenu = usePluginCardMenu(notify)
  const run = useRun(notify)
  // the versions of the card that the sync recorded, newest last, and when offline changes of two authors to it were
  // merged, who they were; for the card they were read for
  const [history, setHistory] = useState<{ cardId: number; versions: SyncCardVersion[]; conflict: string | null } | null>(null)
  const [showHistory, setShowHistory] = useState(false)
  // who else is editing this card right now, by name; presence older than 30 seconds is dropped
  const [editors, setEditors] = useState<string[]>([])
  // the card shown; after it was deleted, the one that took its place
  const lastIndex = useRef(0)
  const found = cards.findIndex((c) => c.id === id)
  const index = found >= 0 ? found : Math.min(lastIndex.current, cards.length - 1)
  lastIndex.current = index
  const card = cards[index]

  const go = (by: -1 | 1): void => {
    const next = cards[index + by]
    if (next) setId(next.id)
    if (index + by >= cards.length - 1) onNeedMore?.()
  }

  const toggleBookmark = (): void => {
    if (!card) return
    const message = card.bookmarked ? 'Bookmark removed' : 'Card bookmarked'
    void run(() => changeCards(() => window.api.setBookmarked([card.id], !card.bookmarked), message, notify, onChanged))
  }

  // ← → step through the cards, E edits, M bookmarks; not while editing or typing
  const onKey = (e: KeyboardEvent): void => {
    const typing = e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable="true"]')
    if (editing || e.metaKey || e.ctrlKey || e.altKey || typing) return
    if (e.key === 'ArrowLeft') go(-1)
    else if (e.key === 'ArrowRight') go(1)
    else if (e.key.toLowerCase() === 'e') setEditing(true)
    else if (e.key.toLowerCase() === 'm') toggleBookmark()
    else return
    e.preventDefault()
  }

  useEffect(() => {
    if (!card) onClose()
  }, [card, onClose])
  useEffect(() => {
    setShowHistory(false)
    setHistory(null)
    if (!card) return
    let current = true
    void run(async () => {
      const versions = await window.api.syncCardVersions(card.id)
      const conflict = await window.api.syncCardConflict(card.id)
      // another card may be shown by now
      if (current) setHistory({ cardId: card.id, versions, conflict })
    })
    return () => {
      current = false
    }
  }, [card, run])
  useEffect(() => {
    if (!card) return
    const seen = new Map<string, number>()
    const off = window.api.onSyncPresence((p) => {
      if (p.cardId !== card.id) return
      seen.set(p.from, Date.now())
      setEditors([...seen.keys()])
    })
    const timer = setInterval(() => {
      const now = Date.now()
      for (const [from, at] of seen) if (now - at > 30_000) seen.delete(from)
      setEditors([...seen.keys()])
    }, 5_000)
    return () => {
      off()
      clearInterval(timer)
    }
  }, [card])
  // tell the deck's other members that this card is being edited now (never while studying)
  useEffect(() => {
    if (!editing || !card) return
    void window.api.syncPresence(card.id)
    // other devices drop an editor they have not heard of for 30 seconds
    const timer = setInterval(() => void window.api.syncPresence(card.id), 10_000)
    return () => clearInterval(timer)
  }, [editing, card])
  // the card is being changed: a click next to the dialog keeps it, Escape and Cancel ask first (#90)
  const unsaved = editing && formDirty
  const { close, question } = useDiscardQuestion(unsaved, onClose, 'your changes to this card')
  if (!card) return null
  const { versions, conflict } = history?.cardId === card.id ? history : { versions: [], conflict: null }

  /** Changes the toast can undo; deleting moves on to the next card. */
  const undoable = (change: () => Promise<number>, message: string): Promise<void> =>
    run(() => changeCards(change, message, notify, onChanged))

  const position = cards.length > 1 ? `${index + 1} / ${cards.length.toLocaleString()}` : 'Card'
  const suspendItem: MenuItem = [
    card.suspended ? 'Unsuspend' : 'Suspend',
    () => undoable(() => window.api.setSuspended([card.id], !card.suspended), card.suspended ? 'Card unsuspended' : 'Card suspended')
  ]
  return (
    <Modal
      title={editing ? (editOnly ? 'Edit card' : `Edit · ${position}`) : position}
      wide
      className={editOnly ? '' : 'viewer'}
      onClose={() => close()}
      onKeyDown={onKey}
      keepOpen={unsaved}
      notice={question}
      footer={editing && <div className={styles.formActions} ref={setFormActions} />}
      actions={
        !editing && (
          <>
            {cards.length > 1 && (
              <>
                <IconButton small className="step" icon={<ChevronLeftIcon size={18} />} title="Previous card (←)" disabled={index === 0} onClick={() => go(-1)} />
                <IconButton small className="step" icon={<ChevronRightIcon size={18} />} title="Next card (→)" disabled={index >= cards.length - 1} onClick={() => go(1)} />
              </>
            )}
            <IconButton
              small
              className={card.bookmarked ? bookmarkStyles.on : ''}
              icon={<Bookmark />}
              title={card.bookmarked ? 'Remove the bookmark (M)' : 'Bookmark this card (M)'}
              onClick={toggleBookmark}
            />
            <RowMenu
              items={[
                ...pluginCardMenu(card),
                suspendItem,
                ['Delete', () => undoable(() => window.api.deleteCards([card.id]), 'Card deleted'), true]
              ]}
            />
            <button className="primary with-icon" onClick={() => setEditing(true)} title="Edit this card (E)">
              <PencilIcon size={18} /> Edit
            </button>
            <Button variant="ghost" size="icon-sm" aria-label="Close" title="Close (Esc)" onClick={() => close()}>
              <X size={18} />
            </Button>
          </>
        )
      }
    >
      {editors.length > 0 && (
        <p className="muted small">
          {editors.join(', ')} {editors.length === 1 ? 'is' : 'are'} editing this card right now
        </p>
      )}
      {conflict && (
        <p className={historyStyles.conflict}>
          Changed offline by two people ({conflict}): the merge kept one side of each field. The history below shows both.
        </p>
      )}
      {editing ? (
        <CardForm
          key={card.id}
          card={card}
          decks={decks}
          actions={formActions}
          notify={notify}
          onCancel={() => (editOnly ? close() : close(() => setEditing(false)))}
          onSaved={async () => {
            void window.api.syncPresence(card.id)
            await onChanged()
            if (editOnly) onClose()
            else setEditing(false)
          }}
          onUndoable={undoable}
          onDirty={setFormDirty}
        />
      ) : (
        // the card as it looks when studying: question, a line, answer
        <div className="card-preview">
          {(decks.find((d) => d.id === card.deckId)?.showQuestionWithAnswer ?? true) && (
            <>
              <CardContent content={card.front} side="front" cardId={card.id} />
              <hr />
            </>
          )}
          <CardContent content={card.back} side="back" cardId={card.id} />
          {cardTypes.on && card.variants.length > 0 && <TypePreview key={card.id} card={card} />}
          {!!parseTags(card.tags).length && (
            <div className={tagStyles.cardTags}>{parseTags(card.tags).map((tag) => <TagChip key={tag} tag={tag} />)}</div>
          )}
        </div>
      )}
      {!editing && versions.length > 0 && (
        <div className={historyStyles.box}>
          <button className={historyStyles.toggle} onClick={() => setShowHistory((s) => !s)}>
            {showHistory ? 'Hide history' : `History (${versions.length})`}
          </button>
          <p className="muted small">
            Last edited by {versions.at(-1)!.by} · {new Date(versions.at(-1)!.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
          </p>
          {showHistory && (
            <ul className={historyStyles.list}>
              {[...versions].reverse().map((version, shown) => {
                const index = versions.length - 1 - shown
                return (
                  <li key={`${index}-${version.at}`} className={historyStyles.item}>
                    <span className={historyStyles.front}>{previewText(version.front)}</span>
                    <span className={historyStyles.who}>
                      {version.by} · {new Date(version.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                    </span>
                    <Button
                      variant="outline"
                      size="xs"
                      disabled={index === versions.length - 1}
                      title={index === versions.length - 1 ? 'This is the current version' : 'Make this version the card again, as a new change'}
                      onClick={() =>
                        run(async () => {
                          await window.api.syncRestoreCardVersion(card.id, version)
                          notify('Version restored')
                          await onChanged()
                        })
                      }
                    >
                      Restore this version
                    </Button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
    </Modal>
  )
}

/** The fields of a card, with its other actions; saving returns to where the editor was opened. */
function CardForm({
  card,
  decks,
  actions,
  notify,
  onCancel,
  onSaved,
  onUndoable,
  onDirty
}: {
  card: CardRecord
  decks: DeckInfo[]
  actions: HTMLElement | null
  notify: Notify
  onCancel: () => void
  onSaved: () => Promise<void>
  onUndoable: (change: () => Promise<number>, message: string) => Promise<void>
  /** Whether anything differs from the saved card. */
  onDirty: (dirty: boolean) => void
}) {
  const [front, setFront] = useState(card.front)
  const [back, setBack] = useState(card.back)
  const [tags, setTags] = useState(card.tags)
  const [deckId, setDeckId] = useState(card.deckId)
  const [variants, setVariants] = useState(card.variants)
  const typesRef = useRef<VariantsEditorHandle>(null)
  const [bookmarked, setBookmarked] = useState(card.bookmarked)
  useEffect(() => setBookmarked(card.bookmarked), [card.bookmarked])
  const [cardTypes] = useCardTypeSettings()
  const run = useRun(notify)
  // against what the form started with, not the card prop, which a reload can replace while the form is open
  const [start] = useState(() => ({ front: card.front, back: card.back, tags: card.tags, deckId: card.deckId, variants: JSON.stringify(card.variants) }))
  const dirty =
    front !== start.front || back !== start.back || tags !== start.tags || deckId !== start.deckId || JSON.stringify(variants) !== start.variants
  useEffect(() => onDirty(dirty), [dirty, onDirty])
  useEffect(() => () => onDirty(false), [onDirty])
  const save = (): void => {
    const all = typesRef.current ? typesRef.current.finish() : variants
    if (!all) return
    void run(async () => {
      await window.api.updateCard(card.id, { deckId, front, back, tags, variants: all })
      await onSaved()
    })
  }

  return (
    <div className="form-grid">
      <FieldInput label="Front" value={front} onChange={setFront} notify={notify} autoFocus />
      <SameFrontNote front={front} deckId={deckId} exceptId={card.id} />
      <FieldInput label="Back" value={back} onChange={setBack} notify={notify} />
      <div className={tagStyles.field}>
        <span>Tags</span>
        <TagInput value={tags} onChange={setTags} />
      </div>
      <label>
        Deck
        <DeckSelect decks={decks} value={deckId} onChange={(id) => id !== null && setDeckId(id)} />
      </label>
      {cardTypes.on && <CardTypesSection ref={typesRef} front={front} back={back} variants={variants} onChange={setVariants} notify={notify} />}
      <p className="muted small">
        Reviewed {card.reps} times{card.lapses > 0 ? `, forgotten ${card.lapses} times` : ''}.
      </p>
      {actions &&
        createPortal(
          <>
            <button className="danger" onClick={() => onUndoable(() => window.api.deleteCards([card.id]), 'Card deleted')}>
              Delete
            </button>
            <button
              className={`with-icon ${bookmarked ? bookmarkStyles.on : ''}`}
              title="Mark the card to find it again; it is saved at once"
              onClick={() => {
                setBookmarked(!bookmarked)
                return onUndoable(() => window.api.setBookmarked([card.id], !bookmarked), bookmarked ? 'Bookmark removed' : 'Card bookmarked')
              }}
            >
              <Bookmark /> {bookmarked ? 'Remove bookmark' : 'Bookmark'}
            </button>
            {card.kind !== 'new' && (
              <button title="Make the card new again" onClick={() => onUndoable(() => window.api.resetCards([card.id]), 'Progress reset')}>
                Reset progress
              </button>
            )}
            <DialogButtons onCancel={onCancel} onConfirm={save} />
          </>,
          actions
        )}
    </div>
  )
}

/** The card's other types, folded away until wanted: most cards are fine as they are. */
// loaded when first opened
const VariantsEditor = lazy(() => import('./VariantsEditor').then((m) => ({ default: m.VariantsEditor })))

function CardTypesSection(props: Parameters<typeof Editor>[0]) {
  const [open, setOpen] = useState(props.variants.length > 0)
  return (
    <div className={typeStyles.section}>
      <button type="button" className={typeStyles.disclosure} aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronRightIcon size={15} className={open ? typeStyles.turned : ''} />
        Card types
        {props.variants.length > 0 ? (
          <span className={typeStyles.typeIcons}>
            {props.variants.map((v, i) => (
              <CardTypeIcon key={i} type={v.type} size={13} />
            ))}
          </span>
        ) : (
          <em className="hint">optional · multiple choice, cloze, …</em>
        )}
      </button>
      {open && (
        <Suspense fallback={null}>
          <VariantsEditor {...props} />
        </Suspense>
      )}
    </div>
  )
}

/** The icons of a card's types, once each, named in the tooltip. */
function CardTypeIcons({ variants }: { variants: Variant[] }) {
  const types = [...new Set(variants.map((v) => v.type))]
  return (
    <span className={typeStyles.rowIcons} title={`Also studied as: ${types.map((t) => TYPE_LABELS[t]).join(', ')}`}>
      {types.map((t) => (
        <CardTypeIcon key={t} type={t} size={14} />
      ))}
    </span>
  )
}

const StudyQuestion = lazy(() => import('./StudyQuestion').then((m) => ({ default: m.StudyQuestion })))
const VariantSolution = lazy(() => import('./VariantSolution').then((m) => ({ default: m.VariantSolution })))

/** In the card viewer: buttons for the card's types, each showing that type with its solution, and to try it out. */
function TypePreview({ card }: { card: CardRecord }) {
  const [shown, setShown] = useState<number | null>(null)
  // the solution first; "Try it" asks the card that way
  const [trying, setTrying] = useState(false)
  const [checked, setChecked] = useState(false)
  const [round, setRound] = useState(0)
  const checkRef = useRef<(() => void) | null>(null)
  const pick = (index: number | null): void => {
    setShown(index === shown ? null : index)
    setTrying(false)
    setChecked(false)
  }
  const retry = (): void => {
    setTrying(true)
    setChecked(false)
    setRound((r) => r + 1)
  }
  const picked = shown === null ? null : card.variants[shown]
  const variant = picked?.type === 'plugin' ? null : picked
  return (
    <div className={typeStyles.preview}>
      <div className={typeStyles.previewButtons} role="group" aria-label="Show the card as">
        {card.variants.map((v, i) => v.type !== 'plugin' && (
          <button
            key={i}
            type="button"
            className={`${typeStyles.previewButton} ${shown === i ? typeStyles.previewOn : ''}`}
            aria-pressed={shown === i}
            title={`${TYPE_HINTS[v.type]} · ${variantSummary(v)}`}
            onClick={() => pick(i)}
          >
            <CardTypeIcon type={v.type} size={14} />
            {TYPE_LABELS[v.type]}
          </button>
        ))}
      </div>
      {variant && (
        <div className={typeStyles.previewBody}>
          <Suspense fallback={null}>
            {trying ? (
              <StudyQuestion
                key={round}
                shown={{ ...variant, index: shown }}
                front={card.front}
                seed={`${card.id}:${round}`}
                checked={checked}
                onCheck={() => setChecked(true)}
                checkRef={checkRef}
              />
            ) : (
              <VariantSolution variant={variant} front={card.front} back={card.back} />
            )}
          </Suspense>
          {/* reversed has nothing to try: its solution is the card itself */}
          {variant.type !== 'reversed' && (!trying || checked) && (
            <div className={typeStyles.previewTabs}>
              <button type="button" className="with-icon" onClick={retry}>
                <PlayIcon size={18} /> {trying ? 'Try again' : 'Try it'}
              </button>
              {trying && (
                <button type="button" onClick={() => setTrying(false)}>
                  Show solution
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** Asks which deck to move the selected cards to. */
function MoveCardsDialog({
  count,
  decks,
  onMove,
  onClose
}: {
  count: number
  decks: DeckInfo[]
  onMove: (deck: DeckInfo) => void
  onClose: () => void
}) {
  const [target, setTarget] = useState<number | null>(null)
  const deck = decks.find((d) => d.id === target)
  return (
    <Modal
      title={`Move ${plural(count, 'card')}`}
      onClose={onClose}
      footer={<DialogButtons onCancel={onClose} onConfirm={() => deck && onMove(deck)} confirmLabel="Move" disabled={!deck} />}
    >
      <div className="form-grid">
        <label>
          To deck
          <DeckSelect decks={decks} value={target} onChange={setTarget} noneLabel="Choose a deck…" />
        </label>
        <p className="muted small">Their learning progress stays as it is.</p>
      </div>
    </Modal>
  )
}
