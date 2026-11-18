import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { NetworkIcon } from 'lucide-react'
import { mediaUrl, type CardRecord, type DeckInfo } from '../../../shared/api'
import type { Appearance } from '../appearance'
import { CardList } from '../components/Cards'
import { Chart, ProgressBar, Tile, knownShare } from '../components/Charts'
import { CountChips } from '../components/CountChips'
import { CardContent } from '../components/CardContent'
import {
  COLUMNS,
  DashboardBlock,
  DEFAULT_LAYOUT,
  belongsOn,
  isSection,
  readLayout,
  titleOf,
  type Block,
  type SectionId
} from '../components/DashboardSection'
import { FieldInput } from '../components/FieldInput'
import { readImage, shrinkImage } from '../images'
import { DeckLookModal, DeckOptionsModal } from '../components/DeckDialogs'
import { DashboardNotes } from '../components/DashboardNotes'
import { DeckTile, NewDeckTile } from '../components/DeckTiles'
import { Heatmap } from '../components/Heatmap'
import { AssistantIcon, CheckIcon, EditIcon, ImportIcon, MicIcon, PlusIcon, ResetIcon, ShareIcon, StudyIcon } from '../components/Icons'
import { RowMenu, useContextMenu, type MenuItem } from '../components/RowMenu'
import { DeckIcon, IconButton } from '../components/ui'
import { exportCsv, importApkg, importCsv } from '../data'
import { dueOf, summaryOf, totals } from '../decks'
import { useLoad, useRun } from '../hooks'
import { useSetting } from '../settings'
import { plural, type Notify } from '../util'
import { isMac } from '../platform'
import { HelpLink } from '../components/HelpLink'

/** The page for one deck, or for all decks when `deckId` is null. */
export function Dashboard({
  decks,
  deckId,
  version,
  layout,
  onOpen,
  onStudy,
  onTalk,
  onGraph,
  onAdd,
  onDeleteDeck,
  onForgetDeck,
  onPrintDeck,
  onAskAi,
  onShareDeck,
  onImportDeckFile,
  onOpenNote,
  reload,
  notify
}: {
  decks: DeckInfo[]
  deckId: number | null
  /** Changes whenever cards or decks changed. */
  version: number
  layout: Appearance['subdecks']
  onOpen: (id: number | null) => void
  onStudy: (id: number) => void
  /** Studies the deck by voice, in the dialog mode. */
  onTalk: (id: number) => void
  /** Opens the card graph of a deck, or of all decks. */
  onGraph: (id: number | null) => void
  onAdd: (deckId: number | null) => void
  onDeleteDeck: (deck: DeckInfo) => void
  onForgetDeck: (deck: DeckInfo) => void
  onPrintDeck: (deck: DeckInfo) => void
  /** Opens the study assistant about the deck (null: All decks) or one of its cards. */
  onAskAi: (deck: DeckInfo | null, card?: CardRecord) => void
  /** Opens the dialog to save a deck as a deck file, to share it. */
  onShareDeck: (deck: DeckInfo) => void
  /** Asks for a deck file to import. */
  onImportDeckFile: () => void
  onOpenNote: (path: string) => void
  reload: () => Promise<void>
  notify: Notify
}) {
  const deck = deckId === null ? null : decks.find((d) => d.id === deckId)
  const children = decks.filter((d) => d.parentId === deckId)
  const [addingSub, setAddingSub] = useState(false)
  const [dialog, setDialog] = useState<'options' | 'look' | null>(null)
  const [cardQuery, setCardQuery] = useState('')
  const [cardCount, setCardCount] = useState({ count: 0, more: false })
  // All decks has the default layout (a setting); a deck its own once it was edited there
  const [defaultBlocks, setDefaultBlocks] = useSetting('dashboard', readLayout)
  const [ownBlocks, setOwnBlocks] = useState<Block[] | null>(() => (deck?.dashboard ? readLayout(deck.dashboard) : null))
  const blocks = (deck && ownBlocks) ?? defaultBlocks
  const [editing, setEditing] = useState(false)
  const [dragged, setDragged] = useState<string | null>(null)
  const [drop, setDrop] = useState<{ id: string; after: boolean } | null>(null)

  const stats = useLoad(() => window.api.stats(deckId), [deckId, version], notify)
  const recent = useLoad(() => (deckId === null ? window.api.recentDecks() : Promise.resolve([])), [deckId, version], notify)
  const run = useRun(notify)
  const context = useContextMenu()

  useEffect(() => {
    setAddingSub(false)
    setDialog(null)
    setCardQuery('')
    setEditing(false)
    setOwnBlocks(deck?.dashboard ? readLayout(deck.dashboard) : null)
  }, [deckId])

  // Escape ends editing too, unless it is meant for a dialog or a field
  useEffect(() => {
    if (!editing) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || document.querySelector('.backdrop')) return
      const target = e.target as HTMLElement
      if (target.closest('input, textarea, select, [contenteditable="true"]')) return
      setEditing(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editing])

  // --- layout changes ---

  const setBlocks = (update: (all: Block[]) => Block[]): void => {
    if (!deck) return setDefaultBlocks(update)
    const next = update(blocks)
    setOwnBlocks(next)
    void run(() => window.api.setDeckDashboard(deck.id, next))
  }
  const change = (id: string, patch: Partial<Block>): void => setBlocks((all) => all.map((b) => (b.id === id ? { ...b, ...patch } : b)))
  const remove = (block: Block): void =>
    setBlocks((all) => (isSection(block.kind) ? all.map((b) => (b.id === block.id ? { ...b, hidden: true } : b)) : all.filter((b) => b.id !== block.id)))
  const add = (block: Block): void => setBlocks((all) => [...all.filter((b) => b.id !== block.id), { ...block, hidden: false, collapsed: false }])
  /** A new text or image block goes first, where it is seen; drag it from there. */
  const addNew = (kind: 'text' | 'image'): void =>
    setBlocks((all) => [
      { id: `${kind}-${Date.now().toString(36)}`, kind, w: kind === 'image' ? 2 : COLUMNS, collapsed: false, hidden: false, ...(kind === 'text' ? { html: '' } : { size: 'medium' as const }) },
      ...all
    ])
  const resetLayout = (): void => {
    if (!deck) return setDefaultBlocks(DEFAULT_LAYOUT)
    setOwnBlocks(null)
    void run(() => window.api.setDeckDashboard(deck.id, null))
  }
  const move = (id: string, target: string, after: boolean): void =>
    setBlocks((all) => {
      const moving = all.find((b) => b.id === id)!
      const rest = all.filter((b) => b.id !== id)
      const at = rest.findIndex((b) => b.id === target) + (after ? 1 : 0)
      return [...rest.slice(0, at), moving, ...rest.slice(at)]
    })
  const visible = blocks.filter((b) => !b.hidden && belongsOn(b.kind, deck))
  const offBoard = blocks.filter((b) => b.hidden && belongsOn(b.kind, deck))
  const openSubdeckForm = (): void => {
    change('subdecks', { hidden: false, collapsed: false })
    setAddingSub(true)
  }

  const dropProps = (target: Block) => ({
    onDragOver: (e: DragEvent<HTMLElement>): void => {
      if (!dragged || dragged === target.id) return
      e.preventDefault()
      const box = e.currentTarget.getBoundingClientRect()
      // blocks next to others split left/right, full-width ones top/bottom
      const after = target.w < COLUMNS ? e.clientX > box.left + box.width / 2 : e.clientY > box.top + box.height / 2
      if (drop?.id !== target.id || drop.after !== after) setDrop({ id: target.id, after })
    },
    onDrop: (e: DragEvent): void => {
      e.preventDefault()
      if (dragged && drop) move(dragged, drop.id, drop.after)
      setDragged(null)
      setDrop(null)
    }
  })

  // --- numbers for the deck, or summed over the top-level decks ---

  const { counts, progress, due, total } = deck ? summaryOf(deck) : totals(decks)


  const menu: MenuItem[] = [
    ...((deck
      ? [
          ['New subdeck', openSubdeckForm],
          ['Icon & background…', () => setDialog('look')],
          ['Options…', () => setDialog('options')],
          ['Import CSV…', () => run(() => importCsv(deck.id, notify, reload))],
          ['Export CSV…', () => run(() => exportCsv(deck.id, notify))],
          ['Card graph', () => onGraph(deck.id)],
          ['Print as PDF…', () => onPrintDeck(deck)],
          ['Forget & relearn…', () => onForgetDeck(deck)],
          ['Delete deck…', () => onDeleteDeck(deck), true]
        ]
      : [
          ['New deck', openSubdeckForm],
          ['Import deck file…', onImportDeckFile],
          ['Import Anki package…', () => run(() => importApkg(notify, reload))],
          ['Export all cards (CSV)…', () => run(() => exportCsv(null, notify))],
          ['Card graph', () => onGraph(null)]
        ]) as MenuItem[]),
  ]

  const recentDecks = (recent ?? []).map((id) => decks.find((d) => d.id === id)).filter((d): d is DeckInfo => !!d)
  const content: Record<SectionId, { extra?: ReactNode; body: ReactNode }> = {
    about: {
      body: editing && deck ? (
        <AboutEditor deck={deck} onSave={(description) => run(async () => {
          await window.api.setDeckLook(deck.id, { icon: deck.icon, cover: deck.cover, description })
          await reload()
        })} />
      ) : (
        <p className="deck-description">{deck?.description}</p>
      )
    },
    recent: {
      body:
        recentDecks.length === 0 ? (
          <p className="muted empty-small">The decks you study show up here, to get back to them quickly.</p>
        ) : (
          <div className={`deck-tiles ${layout}`}>
            {recentDecks.map((d) => (
              <DeckTile
                key={d.id}
                deck={d}
                decks={decks}
                showParents
                onOpen={onOpen}
                onStudy={onStudy}
                onContextMenu={(e) =>
                  context.show(e, [
                    ['Open', () => onOpen(d.id)],
                    ...(dueOf(d) > 0 ? [['Study', () => onStudy(d.id)] as MenuItem, ...(isMac ? [['Talk', () => onTalk(d.id)] as MenuItem] : [])] : [])
                  ])
                }
              />
            ))}
          </div>
        )
    },
    today: {
      body: (
        <>
          <CountChips counts={counts} />
          <p className="muted small section-note">
            {stats ? `${stats.reviewsToday} answered today` : ''}
            {stats?.retention != null && ` · ${Math.round(stats.retention * 100)}% remembered (30 days)`}
          </p>
        </>
      )
    },
    progress: {
      extra: <span className="muted">{knownShare(progress)}% learned</span>,
      // below the bar: in a half-width section the header has no room for a button
      body: (
        <>
          <ProgressBar progress={progress} legend />
          {deck && progress.new < deck.total && (
            <div>
              <button className="with-icon small-button" title="Make all cards of this deck new again" onClick={() => onForgetDeck(deck)}>
                <ResetIcon /> Forget & relearn
              </button>
            </div>
          )}
        </>
      )
    },
    notes: { body: <DashboardNotes onOpen={onOpenNote} /> },
    heatmap: { body: <Heatmap deckId={deckId} version={version} notify={notify} /> },
    subdecks: {
      extra: (
        <button className="with-icon" onClick={() => setAddingSub(true)}>
          <PlusIcon /> {deck ? 'New subdeck' : 'New deck'}
        </button>
      ),
      body: (
        <>
          {children.length === 0 && !addingSub && (
            <p className="muted empty-small">
              {deck
                ? 'No subdecks. Add one to split this deck into topics.'
                : 'No decks yet. Create one, e.g. for a subject or a semester.'}
            </p>
          )}
          <div className={`deck-tiles ${layout}`}>
            {children.map((d) => (
              <DeckTile
                key={d.id}
                deck={d}
                decks={decks}
                onOpen={onOpen}
                onStudy={onStudy}
                onContextMenu={(e) =>
                  context.show(e, [
                    ['Open', () => onOpen(d.id)],
                    ...(dueOf(d) > 0 ? [['Study', () => onStudy(d.id)] as MenuItem] : []),
                    ['Forget & relearn…', () => onForgetDeck(d)],
                    ['Delete…', () => onDeleteDeck(d), true]
                  ])
                }
              />
            ))}
            {addingSub && (
              <NewDeckTile
                parent={deck}
                onCancel={() => setAddingSub(false)}
                onCreate={(name) =>
                  run(async () => {
                    await window.api.createDeck(name, deckId)
                    setAddingSub(false)
                    await reload()
                  })
                }
              />
            )}
          </div>
        </>
      )
    },
    stats: {
      body: stats && (
        <>
          <div className="tiles">
            <Tile label="Cards" value={stats.total} />
            <Tile label="Mature" value={stats.mature} tone="review" hint="interval of 21 days or more" />
            <Tile label="Suspended" value={stats.suspended} />
            <Tile
              label="Retention (30 days)"
              value={stats.retention === null ? '–' : `${Math.round(stats.retention * 100)}%`}
              hint="review cards answered without Again"
            />
          </div>
          <div className="charts">
            <div className="panel">
              <h3>Reviews, last 30 days</h3>
              <Chart
                bars={stats.history.map((d) => ({
                  label: d.day,
                  parts: [
                    { value: d.correct, tone: 'good' },
                    { value: d.count - d.correct, tone: 'again' }
                  ]
                }))}
                legend={[
                  ['good', 'Remembered'],
                  ['again', 'Again']
                ]}
              />
            </div>
            <div className="panel">
              <h3>Due in the next 30 days</h3>
              <Chart
                bars={stats.forecast.map((n, i) => ({
                  label: i === 0 ? 'Today (incl. overdue)' : `In ${plural(i, 'day')}`,
                  parts: [{ value: n, tone: 'review' }]
                }))}
              />
            </div>
          </div>
        </>
      )
    },
    cards: {
      extra: (
        <>
          <span className="muted">
            {/* without a filter, the deck's own count is exact */}
            {cardQuery ? `${cardCount.count.toLocaleString()}${cardCount.more ? '+' : ''}` : total.toLocaleString()}
          </span>
          <input
            type="search"
            placeholder="Filter front, back or tags"
            value={cardQuery}
            onChange={(e) => setCardQuery(e.target.value)}
          />
        </>
      ),
      body: (
        <CardList
          decks={decks}
          deckId={deckId}
          query={cardQuery}
          version={version}
          onCount={(count, more) => setCardCount({ count, more })}
          onChanged={() => void reload()}
          onAskAi={(card) => onAskAi(deck ?? null, card)}
          onTag={setCardQuery}
          notify={notify}
        />
      )
    }
  }

  return (
    <div className={`dashboard ${deck?.cover ? 'has-cover' : ''}`}>
      {deck?.cover && <Cover key={deck.cover} file={deck.cover} />}
      <div className="page wide">
        <header className="dash-header">
          <div className="dash-title">
            <h1>
              {deck ? (
                <button className="big-icon" title="Change icon & background" onClick={() => setDialog('look')}>
                  <DeckIcon deck={deck} className="" />
                </button>
              ) : null}
              {deck ? deck.name : 'All decks'}
            </h1>
            <span className="muted">
              {children.length > 0 && `${plural(children.length, deck ? 'subdeck' : 'deck')} · `}
              {plural(total, 'card')}
            </span>
          </div>
          <div className="row-actions dash-actions">
            {deck && (
              <button className="primary with-icon" disabled={due === 0} onClick={() => onStudy(deck.id)}>
                <StudyIcon /> Study{due > 0 ? ` (${due})` : ''}
              </button>
            )}
            {/* the dialog mode listens with macOS's speech recognition */}
            {deck && isMac && (
              <button className="with-icon" disabled={due === 0} onClick={() => onTalk(deck.id)} title="Study by voice: the app asks, you answer out loud (⇧⌘D)">
                <MicIcon /> Talk
              </button>
            )}
            <button className={`with-icon ${deck ? '' : 'primary'}`} onClick={() => onAdd(deckId)} disabled={decks.length === 0}>
              <PlusIcon /> Add cards
            </button>
            <button className="with-icon" onClick={() => onAskAi(deck ?? null)} title={deck ? `Ask the study assistant about ${deck.name}` : 'Ask the study assistant'}>
              <AssistantIcon /> Ask AI
            </button>
            {total > 1 && (
              <button className="with-icon" onClick={() => onGraph(deck?.id ?? null)} title="See which cards are alike, grouped into topics">
                <NetworkIcon size={15} /> Graph
              </button>
            )}
            {deck && (
              <button className="with-icon" onClick={() => onShareDeck(deck)} title="Save the deck as a file to send to someone or to another device">
                <ShareIcon /> Share
              </button>
            )}
            {/* while editing, the button that started it ends it */}
            {editing ? (
              <button className="primary with-icon" onClick={() => setEditing(false)} title="Stop editing the dashboard (Esc)">
                <CheckIcon /> Done
              </button>
            ) : (
              <IconButton icon={<EditIcon />} title="Edit the dashboard: arrange blocks, add text and images" onClick={() => setEditing(true)} />
            )}
            <RowMenu items={menu} />
          </div>
        </header>

        {editing && (
          <div className="edit-bar">
            <p>
              <b>Editing the dashboard</b>
              <span className="muted">
                {' '}
                · drag blocks by their bar, set their width{deck ? ' · this deck gets its own layout' : ''} · Done or Esc
                to finish
              </span>
              <HelpLink to="decks#edit-mode" label="About the edit mode" />
            </p>
            <div className="edit-bar-actions">
              <button className="with-icon" onClick={() => addNew('text')}>
                <PlusIcon /> Text
              </button>
              <button className="with-icon" onClick={() => addNew('image')}>
                <PlusIcon /> Image
              </button>
              {offBoard.length > 0 && (
                <RowMenu label={<span className="with-icon"><PlusIcon /> Section</span>} items={offBoard.map((b): MenuItem => [titleOf(b, deck), () => add(b)])} />
              )}
              <span className="spacer" />
              <button className="with-icon" onClick={resetLayout} title={deck ? 'Use the default layout again' : 'Back to the original layout'}>
                <ResetIcon /> Reset layout
              </button>
            </div>
          </div>
        )}

        <div className={`dash-grid ${editing ? 'editing' : ''}`}>
          {visible.map((b) => {
            const section = isSection(b.kind) ? content[b.kind] : null
            // an empty description is left out, except while editing
            if (b.kind === 'about' && !deck?.description && !editing) return null
            return (
              <DashboardBlock
                key={b.id}
                block={b}
                title={titleOf(b, deck)}
                extra={section?.extra}
                headless={b.kind === 'text' || b.kind === 'about'}
                bare={b.kind === 'image'}
                editing={editing}
                dragging={dragged === b.id}
                drop={drop?.id === b.id ? (drop.after ? 'after' : 'before') : null}
                onChange={(patch) => change(b.id, patch)}
                onRemove={() => remove(b)}
                onDragStart={() => setDragged(b.id)}
                onDragEnd={() => {
                  setDragged(null)
                  setDrop(null)
                }}
                dropProps={dropProps(b)}
              >
                {section ? (
                  section.body
                ) : b.kind === 'text' ? (
                  editing ? (
                    <FieldInput label="Text" value={b.html ?? ''} onChange={(html) => change(b.id, { html })} notify={notify} />
                  ) : (
                    <div className="block-text">
                      <CardContent content={b.html ?? ''} side="back" />
                    </div>
                  )
                ) : (
                  <ImageBlock block={b} editing={editing} notify={notify} onChange={(patch) => change(b.id, patch)} />
                )}
              </DashboardBlock>
            )
          })}
        </div>
        <footer className="dash-foot">
          <button className="with-icon" onClick={onImportDeckFile} title="Import a deck file (.bsdeck) someone shared with you (⌘O)">
            <ImportIcon /> Import deck file…
          </button>
        </footer>
        {context.menu}
      </div>

      {deck && dialog === 'options' && (
        <DeckOptionsModal
          deck={deck}
          decks={decks}
          notify={notify}
          onClose={() => setDialog(null)}
          onSaved={async () => {
            setDialog(null)
            await reload()
          }}
          onDelete={() => {
            setDialog(null)
            onDeleteDeck(deck)
          }}
        />
      )}
      {deck && dialog === 'look' && (
        <DeckLookModal
          deck={deck}
          notify={notify}
          onClose={() => setDialog(null)}
          onSaved={async () => {
            setDialog(null)
            await reload()
          }}
        />
      )}
    </div>
  )
}

/** The dashboard's background image; it fades in once decoded instead of building up piece by piece. */
function Cover({ file }: { file: string }) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let live = true
    const image = new Image()
    image.src = mediaUrl(file)
    image.decode().then(
      () => live && setReady(true),
      () => live && setReady(true)
    )
    return () => {
      live = false
    }
  }, [file])
  return <div className={`cover ${ready ? 'ready' : ''}`} style={{ backgroundImage: ready ? `url("${mediaUrl(file)}")` : undefined }} />
}

/** The deck's description, edited in place in the edit mode; saved when the field loses focus. */
function AboutEditor({ deck, onSave }: { deck: DeckInfo; onSave: (description: string) => void }) {
  const [text, setText] = useState(deck.description)
  return (
    <textarea
      className="deck-description-input"
      value={text}
      rows={3}
      placeholder="What this deck is about, e.g. the lecture, the exam date, or how to study it"
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text !== deck.description && onSave(text)}
    />
  )
}

const IMAGE_HEIGHTS: Record<NonNullable<Block['size']>, string> = { small: '10rem', medium: '16rem', large: '26rem' }

/** A picture on the dashboard; in the edit mode, choose it and its height. */
function ImageBlock({ block, editing, notify, onChange }: { block: Block; editing: boolean; notify: Notify; onChange: (patch: Partial<Block>) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const run = useRun(notify)
  const choose = (file: File): Promise<void> =>
    run(async () => {
      const image = await shrinkImage(await readImage(file), 2400)
      onChange({ image: await window.api.saveImage(image.name, image.data) })
    })
  const size = block.size ?? 'medium'
  return (
    <div className="block-image">
      {block.image ? (
        <img src={mediaUrl(block.image)} alt="" style={{ height: IMAGE_HEIGHTS[size] }} draggable={false} />
      ) : (
        editing && (
          <button className="block-image-empty" onClick={() => input.current?.click()} style={{ height: IMAGE_HEIGHTS[size] }}>
            Choose an image…
          </button>
        )
      )}
      {editing && (
        <div className="row-actions">
          <button className="small-button" onClick={() => input.current?.click()}>
            {block.image ? 'Other image…' : 'Choose image…'}
          </button>
          <div className="segmented small" role="radiogroup" aria-label="Height">
            {(['small', 'medium', 'large'] as const).map((s) => (
              <button key={s} role="radio" aria-checked={size === s} className={size === s ? 'on' : ''} onClick={() => onChange({ size: s })}>
                {s[0].toUpperCase() + s.slice(1)}
              </button>
            ))}
          </div>
          <input
            ref={input}
            type="file"
            accept="image/*,.heic,.heif"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void choose(file)
              e.target.value = ''
            }}
          />
        </div>
      )}
    </div>
  )
}
