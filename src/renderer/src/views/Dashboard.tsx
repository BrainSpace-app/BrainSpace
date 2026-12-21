import { useState, type CSSProperties, type DragEvent, type ReactNode } from 'react'
import type { DeckInfo } from '../../../shared/api'
import type { Appearance } from '../appearance'
import { CardList } from '../components/Cards'
import { BookmarkFilter } from '../components/Bookmark'
import { Chart, ProgressBar, Tile, knownShare } from '../components/Charts'
import { Button } from '../components/shadcn/button'
import styles from '../css/Dashboard.module.css'
import { CardContent } from '../components/CardContent'
import {
  COLUMNS,
  DashboardBlock,
  DEFAULT_LAYOUT,
  belongsInApp,
  isSection,
  readLayout,
  titleOf,
  type Block,
  type SectionId
} from '../components/DashboardSection'
import { FieldInput } from '../components/FieldInput.lazy'
import { ImageBlock } from '../components/ImageBlock'
import { DashboardNotes } from '../components/DashboardNotes'
import { CalendarToday } from '../components/CalendarToday'
import { DeckTile, NewDeckTile } from '../components/DeckTiles'
import { SpaceTiles } from '../components/SpaceTiles'
import { Heatmap } from '../components/Heatmap'
import { ArrowRight, BadgePlus, CheckIcon, CircleCheck, ImageIcon, PencilIcon, Play, PlusIcon, RefreshCw, RotateCcwIcon, TypeIcon } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '../components/shadcn/dropdown-menu'
import { Welcome } from '../components/Welcome'
import { RowMenu, useContextMenu, type MenuItem } from '../components/RowMenu'
import { exportCsv, importApkg } from '../data'
import { dueOf, isNewLibrary, totals } from '../decks'
import { useLoad, useRun } from '../hooks'
import { useSetting } from '../settings'
import { plural, type Notify } from '../util'
import { isMobile } from '../platform'
import { usePluginFormatItems } from '../plugins/formats'
import { PluginDashboardBlocks, PluginDeckActions, PluginStatsBlocks } from '../plugins/slots'

/** Sections that only repeat what Welcome says while there are no cards. */
const AFTER_WELCOME: readonly Block['kind'][] = ['today', 'recent', 'calendar', 'subdecks']

/** The start page: all decks, the favorite spaces, recent decks, notes and statistics, arranged as one likes. */
export function Dashboard({
  decks,
  version,
  layout,
  onOpen,
  onStudy,
  onGraph,
  onAdd,
  onDeleteDeck,
  onForgetDeck,
  onImportDeckFile,
  onOpenNote,
  favoriteSpaces = [],
  onOpenSpace = () => {},
  onStudySpace,
  onFavorite = () => {},
  onOpenCalendar = () => {},
  reload,
  notify
}: {
  decks: DeckInfo[]
  /** Changes whenever cards or decks changed. */
  version: number
  layout: Appearance['subdecks']
  onOpen: (id: number | null) => void
  onStudy: (id: number | null) => void
  /** Opens the card graph of a deck, or of all decks. */
  onGraph: (id: number | null) => void
  onAdd: (deckId: number | null) => void
  onDeleteDeck: (deck: DeckInfo) => void
  onForgetDeck: (deck: DeckInfo) => void
  /** Asks for a deck file to import. */
  onImportDeckFile: () => void
  onOpenNote: (path: string) => void
  /** The favorite spaces, shown at the top of All decks. */
  favoriteSpaces?: readonly string[]
  onStudySpace: (path: string, ids: number[]) => void
  onOpenSpace?: (path: string) => void
  onFavorite?: (path: string, favorite: boolean) => void
  onOpenCalendar?: () => void
  reload: () => Promise<void>
  notify: Notify
}) {
  const children = decks.filter((d) => d.parentId === null)
  const [addingSub, setAddingSub] = useState(false)
  const [cardQuery, setCardQuery] = useState('')
  const [cardCount, setCardCount] = useState({ count: 0, more: false })
  const [defaultBlocks, setDefaultBlocks] = useSetting('dashboard', readLayout)
  const blocks = defaultBlocks
  /** The text or image block whose content is being changed. */
  const [editingBlock, setEditingBlock] = useState<string | null>(null)
  const [dragged, setDragged] = useState<string | null>(null)
  const [drop, setDrop] = useState<{ id: string; after: boolean } | null>(null)

  const stats = useLoad(() => window.api.stats(null), [version], notify)
  const recent = useLoad(() => window.api.recentDecks(), [version], notify)
  const run = useRun(notify)
  const context = useContextMenu()
  const pluginFormats = usePluginFormatItems(null, notify, reload)

  // --- layout changes ---

  const setBlocks = (update: (all: Block[]) => Block[]): void => setDefaultBlocks(update)
  const change = (id: string, patch: Partial<Block>): void => setBlocks((all) => all.map((b) => (b.id === id ? { ...b, ...patch } : b)))
  const remove = (block: Block): void =>
    setBlocks((all) => (isSection(block.kind) ? all.map((b) => (b.id === block.id ? { ...b, hidden: true } : b)) : all.filter((b) => b.id !== block.id)))
  const add = (block: Block): void => setBlocks((all) => [...all.filter((b) => b.id !== block.id), { ...block, hidden: false, collapsed: false }])
  /** A new text or image block goes first, where it is seen; drag it from there. */
  const addNew = (kind: 'text' | 'image'): void => {
    const id = `${kind}-${Date.now().toString(36)}`
    setBlocks((all) => [
      { id, kind, w: kind === 'image' ? 2 : COLUMNS, collapsed: false, hidden: false, ...(kind === 'text' ? { html: '' } : { size: 'medium' as const }) },
      ...all
    ])
    setEditingBlock(id)
  }
  const resetLayout = (): void => {
    const before = blocks
    setDefaultBlocks(DEFAULT_LAYOUT)
    notify('Layout reset', 'ok', () => Promise.resolve(setDefaultBlocks(before)))
  }
  const move = (id: string, target: string, after: boolean): void =>
    setBlocks((all) => {
      const moving = all.find((b) => b.id === id)!
      const rest = all.filter((b) => b.id !== id)
      const at = rest.findIndex((b) => b.id === target) + (after ? 1 : 0)
      return [...rest.slice(0, at), moving, ...rest.slice(at)]
    })
  const welcome = isNewLibrary(decks)
  // the favorites show once a space is starred, and the decks beside Welcome while one is being named
  const visible = blocks.filter(
    (b) =>
      !b.hidden &&
      belongsInApp(b.kind) &&
      (b.kind !== 'favorites' || favoriteSpaces.length > 0) &&
      (!welcome || !AFTER_WELCOME.includes(b.kind) || (b.kind === 'subdecks' && addingSub))
  )
  const moveBy = (id: string, by: -1 | 1): void => {
    const at = visible.findIndex((b) => b.id === id)
    const target = visible[at + by]
    if (target) move(id, target.id, by > 0)
  }
  const offBoard = blocks.filter((b) => b.hidden && belongsInApp(b.kind))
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

  // --- numbers summed over the top-level decks ---

  const { counts, progress, total, due } = totals(decks)


  // CSV files, plug-in formats and the card graph: not in the mobile app
  const desktopOnly = (items: MenuItem[]): MenuItem[] => (isMobile ? [] : items)
  const pageItems: MenuItem[] = [
    ['New deck', openSubdeckForm],
    ['Import deck file…', onImportDeckFile],
    ['Import Anki package…', () => run(() => importApkg(notify, reload))],
    ...desktopOnly([
      ['Export all cards (CSV)…', () => run(() => exportCsv(null, notify))],
      ...pluginFormats.exports,
      ['Card graph', () => onGraph(null)]
    ])
  ]
  const menu: MenuItem[] = pageItems

  const deckMenu = (d: DeckInfo): MenuItem[] => [
    ['Open', () => onOpen(d.id)],
    ...(dueOf(d) > 0 ? [['Study', () => onStudy(d.id)] as MenuItem] : []),
    ['Forget & relearn…', () => onForgetDeck(d)],
    ['Delete…', () => onDeleteDeck(d), true]
  ]
  const recentDecks = (recent ?? []).map((id) => decks.find((d) => d.id === id)).filter((d): d is DeckInfo => !!d)
  const recentSpace = favoriteSpaces.find((path) =>
    recentDecks.some((deck) => deck.folderPath === path || deck.folderPath?.startsWith(path + '/'))
  )
  const content: Record<SectionId, { extra?: ReactNode; body: ReactNode }> = {
    favorites: {
      body: <SpaceTiles paths={favoriteSpaces} decks={decks} favorites={favoriteSpaces} onOpen={onOpenSpace} onStudy={onStudySpace} onFavorite={onFavorite} />
    },
    recent: {
      extra: recentSpace && (
        <Button variant="link" onClick={() => onOpenSpace(recentSpace)}>
          Open {recentSpace.split('/').at(-1)} space <ArrowRight />
        </Button>
      ),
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
                recent
                onOpen={onOpen}
                onStudy={onStudy}
                onContextMenu={(e) =>
                  context.show(e, [
                    ['Open', () => onOpen(d.id)],
                    ...(dueOf(d) > 0 ? [['Study', () => onStudy(d.id)] as MenuItem] : [])
                  ])
                }
              />
            ))}
          </div>
        )
    },
    calendar: { body: <CalendarToday notify={notify} onOpen={onOpenCalendar} /> },
    today: {
      extra: stats && (
        <span className={styles.retention}>
          {stats.reviewsToday} answered today
          {stats.retention != null && ` · ${Math.round(stats.retention * 100)}% remembered (30d)`}
        </span>
      ),
      body: (
        <div className={styles.queue}>
          {([
            ['new', 'New cards', BadgePlus],
            ['learning', 'Learning', RefreshCw],
            ['review', 'Due today', CircleCheck]
          ] as const).map(([key, label, Icon]) => (
            <div className={styles.metric} key={key} style={{ '--tone': `var(--${key})` } as CSSProperties}>
              <span>{label}</span>
              <strong>{counts[key]}</strong>
              <Icon size={20} />
            </div>
          ))}
        </div>
      )
    },
    progress: {
      extra: <span className="muted">{knownShare(progress)}% learned</span>,
      // below the bar: in a half-width section the header has no room for a button
      body: (
        <>
          <ProgressBar progress={progress} legend />
        </>
      )
    },
    notes: { body: <DashboardNotes onOpen={onOpenNote} /> },
    heatmap: { body: <Heatmap deckId={null} version={version} notify={notify} /> },
    subdecks: {
      extra: (
        <button className="with-icon" onClick={() => setAddingSub(true)}>
          <PlusIcon size={18} /> New deck
        </button>
      ),
      body: (
        <>
          <div className={`deck-tiles ${layout}`}>
            {children.map((d) => (
              <DeckTile
                key={d.id}
                deck={d}
                decks={decks}
                onOpen={onOpen}
                onStudy={onStudy}
                menu={deckMenu(d)}
                onContextMenu={(e) => context.show(e, deckMenu(d))}
              />
            ))}
            {addingSub && (
              <NewDeckTile
                parent={null}
                onCancel={() => setAddingSub(false)}
                onCreate={(name) =>
                  run(async () => {
                    await window.api.createDeck(name, null)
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
            <Tile label="Well known" value={stats.mature} tone="review" hint="Mature cards: the next review is 21 days or more away" />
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
            <PluginStatsBlocks deckIds={null} version={version} notify={notify} />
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
          <BookmarkFilter query={cardQuery} onChange={setCardQuery} />
          <input
            type="search"
            placeholder="Filter front, back or tags"
            aria-label="Filter cards"
            value={cardQuery}
            onChange={(e) => setCardQuery(e.target.value)}
          />
        </>
      ),
      body: (
        <CardList
          decks={decks}
          deckId={null}
          query={cardQuery}
          version={version}
          onCount={(count, more) => setCardCount({ count, more })}
          onChanged={() => void reload()}
          onTag={setCardQuery}
          notify={notify}
        />
      )
    }
  }

  return (
    <div className="dashboard">
      <div className={`page ${styles.overview} ${styles.home}`}>
        <header className={styles.header}>
          <div className={styles.title}>
            <h1>Home</h1>
            {!welcome && (
              <span className="muted">
                {children.length > 0 && `${plural(children.length, 'deck')} · `}
                {plural(total, 'card')} · {due} due today
              </span>
            )}
          </div>
          <div className="row-actions dash-actions">
            {!welcome && (
              <Button className={styles.action} onClick={() => onStudy(null)} disabled={!due}>
                <Play fill="currentColor" /> Study {plural(due, 'card')}
              </Button>
            )}
            <Button
              variant="outline"
              className={styles.action}
              onClick={() => onAdd(null)}
              disabled={!decks.length}
              title={decks.length ? undefined : 'Create a deck first'}
            >
              <PlusIcon /> Add cards
            </Button>
            <PluginDeckActions deck={null} notify={notify} />
            <RowMenu items={menu} />
          </div>
        </header>


        {welcome && (
          <Welcome onNewDeck={openSubdeckForm} onImportAnki={() => run(() => importApkg(notify, reload))} onImportFile={onImportDeckFile} />
        )}

        <div className="dash-grid">
          {visible.map((b) => {
            const section = isSection(b.kind) ? content[b.kind] : null
            const changing = editingBlock === b.id
            return (
              <DashboardBlock
                key={b.id}
                block={b}
                title={titleOf(b)}
                extra={section?.extra}
                headless={b.kind === 'text'}
                bare={b.kind === 'image'}
                dragging={dragged === b.id}
                drop={drop?.id === b.id ? (drop.after ? 'after' : 'before') : null}
                onChange={(patch) => change(b.id, patch)}
                onRemove={() => remove(b)}
                onMove={(by) => moveBy(b.id, by)}
                items={
                  !isSection(b.kind) && !changing && (
                    <DropdownMenuItem onSelect={() => setEditingBlock(b.id)}>
                      <PencilIcon /> {b.kind === 'text' ? 'Edit text' : 'Change image'}
                    </DropdownMenuItem>
                  )
                }
                onDragStart={() => setDragged(b.id)}
                onDragEnd={() => {
                  setDragged(null)
                  setDrop(null)
                }}
                dropProps={dropProps(b)}
              >
                {section ? (
                  section.body
                ) : (
                  <>
                    {b.kind === 'text' ? (
                      changing ? (
                        <FieldInput label="Text" value={b.html ?? ''} onChange={(html) => change(b.id, { html })} notify={notify} autoFocus />
                      ) : (
                        <div className="block-text">
                          <CardContent content={b.html ?? ''} side="back" />
                        </div>
                      )
                    ) : (
                      <ImageBlock image={b.image ?? null} size={b.size ?? 'medium'} editing={changing} notify={notify} onChange={(patch) => change(b.id, patch)} />
                    )}
                    {changing && (
                      <Button size="sm" className="block-done" onClick={() => setEditingBlock(null)}>
                        <CheckIcon /> Done
                      </Button>
                    )}
                  </>
                )}
              </DashboardBlock>
            )
          })}
          <PluginDashboardBlocks deck={null} version={version} />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className="add-block">
                <PlusIcon size={16} /> Add a block
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem onSelect={() => addNew('text')}><TypeIcon /> Text</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => addNew('image')}><ImageIcon /> Image</DropdownMenuItem>
              {offBoard.length > 0 && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>Sections</DropdownMenuLabel>
                  {offBoard.map((b) => (
                    <DropdownMenuItem key={b.id} onSelect={() => add(b)}>{titleOf(b)}</DropdownMenuItem>
                  ))}
                </>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={resetLayout}><RotateCcwIcon /> Reset layout</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {context.menu}
      </div>

    </div>
  )
}
