import { useEffect, useState, type DragEvent, type ReactNode } from 'react'
import { mediaUrl, type DeckInfo } from '../../../shared/api'
import type { Appearance } from '../appearance'
import { CardList } from '../components/Cards'
import { Chart, ProgressBar, Tile, knownShare } from '../components/Charts'
import { CountChips } from '../components/CountChips'
import { DEFAULT_LAYOUT, Section, readLayout, titleOf, type SectionId, type SectionState } from '../components/DashboardSection'
import { DeckLookModal, DeckOptionsModal } from '../components/DeckDialogs'
import { DeckTile, NewDeckTile } from '../components/DeckTiles'
import { Heatmap } from '../components/Heatmap'
import { MicIcon, PlusIcon, ResetIcon, StudyIcon } from '../components/Icons'
import { RowMenu, useContextMenu, type MenuItem } from '../components/RowMenu'
import { DeckIcon } from '../components/ui'
import { exportCsv, importApkg, importCsv } from '../data'
import { dueOf, summaryOf, totals } from '../decks'
import { useLoad, useRun } from '../hooks'
import { useSetting } from '../settings'
import { plural, type Notify } from '../util'

/** The page for one deck, or for all decks when `deckId` is null. */
export function Dashboard({
  decks,
  deckId,
  version,
  layout,
  onOpen,
  onStudy,
  onTalk,
  onAdd,
  onDeleteDeck,
  onForgetDeck,
  onPrintDeck,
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
  onAdd: (deckId: number | null) => void
  onDeleteDeck: (deck: DeckInfo) => void
  onForgetDeck: (deck: DeckInfo) => void
  onPrintDeck: (deck: DeckInfo) => void
  reload: () => Promise<void>
  notify: Notify
}) {
  const deck = deckId === null ? null : decks.find((d) => d.id === deckId)
  const children = decks.filter((d) => d.parentId === deckId)
  const [addingSub, setAddingSub] = useState(false)
  const [dialog, setDialog] = useState<'options' | 'look' | null>(null)
  const [cardQuery, setCardQuery] = useState('')
  const [cardCount, setCardCount] = useState({ count: 0, more: false })
  const [sections, setSections] = useSetting('dashboard', readLayout)
  const [dragged, setDragged] = useState<SectionId | null>(null)
  const [drop, setDrop] = useState<{ id: SectionId; after: boolean } | null>(null)

  const stats = useLoad(() => window.api.stats(deckId), [deckId, version], notify)
  const recent = useLoad(() => (deckId === null ? window.api.recentDecks() : Promise.resolve([])), [deckId, version], notify)
  const run = useRun(notify)
  const context = useContextMenu()

  useEffect(() => {
    setAddingSub(false)
    setDialog(null)
    setCardQuery('')
  }, [deckId])

  // --- layout changes ---

  const change = (id: SectionId, patch: Partial<SectionState>): void =>
    setSections((all) => all.map((s) => (s.id === id ? { ...s, ...patch } : s)))
  const move = (id: SectionId, target: SectionId, after: boolean): void =>
    setSections((all) => {
      const moving = all.find((s) => s.id === id)!
      const rest = all.filter((s) => s.id !== id)
      const at = rest.findIndex((s) => s.id === target) + (after ? 1 : 0)
      return [...rest.slice(0, at), moving, ...rest.slice(at)]
    })
  // "recently studied" belongs to the All decks page
  const shown = (s: SectionState): boolean => s.id !== 'recent' || !deck
  const visible = sections.filter((s) => !s.hidden && shown(s))
  const step = (id: SectionId, by: -1 | 1): void => {
    const i = visible.findIndex((s) => s.id === id)
    const other = visible[i + by]
    if (other) move(id, other.id, by === 1)
  }
  const openSubdeckForm = (): void => {
    change('subdecks', { hidden: false, collapsed: false })
    setAddingSub(true)
  }

  const dropProps = (target: SectionState) => ({
    onDragOver: (e: DragEvent<HTMLElement>): void => {
      if (!dragged || dragged === target.id) return
      e.preventDefault()
      const box = e.currentTarget.getBoundingClientRect()
      // side by side sections split left/right, full-width ones top/bottom
      const after = target.half ? e.clientX > box.left + box.width / 2 : e.clientY > box.top + box.height / 2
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


  const hidden = sections.filter((s) => s.hidden && shown(s))
  const menu: MenuItem[] = [
    ...((deck
      ? [
          ['New subdeck', openSubdeckForm],
          ['Icon, background & description…', () => setDialog('look')],
          ['Options…', () => setDialog('options')],
          ['Import CSV…', () => run(() => importCsv(deck.id, notify, reload))],
          ['Export CSV…', () => run(() => exportCsv(deck.id, notify))],
          ['Print as PDF…', () => onPrintDeck(deck)],
          ['Forget & relearn…', () => onForgetDeck(deck)],
          ['Delete deck…', () => onDeleteDeck(deck), true]
        ]
      : [
          ['New deck', openSubdeckForm],
          ['Import Anki package…', () => run(() => importApkg(notify, reload))],
          ['Export all cards (CSV)…', () => run(() => exportCsv(null, notify))]
        ]) as MenuItem[]),
    ...hidden.map((s): MenuItem => [`Show “${titleOf(s.id, deck)}”`, () => change(s.id, { hidden: false })]),
    ['Reset dashboard layout', () => setSections(DEFAULT_LAYOUT)]
  ]

  const recentDecks = (recent ?? []).map((id) => decks.find((d) => d.id === id)).filter((d): d is DeckInfo => !!d)
  const content: Record<SectionId, { extra?: ReactNode; body: ReactNode }> = {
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
                    ...(dueOf(d) > 0 ? [['Study', () => onStudy(d.id)] as MenuItem, ['Talk', () => onTalk(d.id)] as MenuItem] : [])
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
            {deck?.description && (
              <p className="deck-description" title="Edit in ⋯ › Icon, background & description" onDoubleClick={() => setDialog('look')}>
                {deck.description}
              </p>
            )}
          </div>
          <div className="row-actions dash-actions">
            {deck && (
              <button className="primary with-icon" disabled={due === 0} onClick={() => onStudy(deck.id)}>
                <StudyIcon /> Study{due > 0 ? ` (${due})` : ''}
              </button>
            )}
            {deck && (
              <button className="with-icon" disabled={due === 0} onClick={() => onTalk(deck.id)} title="Study by voice: the app asks, you answer out loud (⇧⌘D)">
                <MicIcon /> Talk
              </button>
            )}
            <button className={`with-icon ${deck ? '' : 'primary'}`} onClick={() => onAdd(deckId)} disabled={decks.length === 0}>
              <PlusIcon /> Add cards
            </button>
            <RowMenu items={menu} />
          </div>
        </header>

        <div className="dash-grid">
          {visible.map((s, i) => (
            <Section
              key={s.id}
              state={s}
              title={titleOf(s.id, deck)}
              extra={content[s.id].extra}
              first={i === 0}
              last={i === visible.length - 1}
              dragging={dragged === s.id}
              drop={drop?.id === s.id ? (drop.after ? 'after' : 'before') : null}
              onChange={(patch) => change(s.id, patch)}
              onStep={(by) => step(s.id, by)}
              onDragStart={() => setDragged(s.id)}
              onDragEnd={() => {
                setDragged(null)
                setDrop(null)
              }}
              dropProps={dropProps(s)}
            >
              {content[s.id].body}
            </Section>
          ))}
        </div>
        {context.menu}
        {hidden.length > 0 && (
          <p className="muted small hidden-note">
            Hidden:{' '}
            {hidden.map((s, i) => (
              <span key={s.id}>
                {i > 0 && ', '}
                <button className="link" onClick={() => change(s.id, { hidden: false })}>
                  {titleOf(s.id, deck)}
                </button>
              </span>
            ))}
          </p>
        )}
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
