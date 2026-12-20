import { ArrowDown, ArrowUp, CalendarDays, Check, ChevronRightIcon, Ellipsis, GripVertical, Trash2 } from 'lucide-react'
import { Button } from './shadcn/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from './shadcn/dropdown-menu'
import styles from '../css/Dashboard.module.css'
import type { DragEvent, ReactNode } from 'react'
import { isMobile } from '../platform'

// --- the start page's layout: blocks on a grid of four columns, in order, each one to four columns wide ---

/** The built-in sections of the start page. */
export type SectionId = 'favorites' | 'recent' | 'today' | 'progress' | 'subdecks' | 'notes' | 'heatmap' | 'stats' | 'cards'

export type BlockKind = SectionId | 'text' | 'image'

/** Columns of the dashboard's grid. */
export const COLUMNS = 4

export interface Block {
  /** The section's id, or a generated one for text and image blocks. */
  id: string
  kind: BlockKind
  /** Columns it spans, 1 to 4. */
  w: number
  collapsed: boolean
  /** A built-in section taken off the dashboard; it can be added back with “Add a block”. */
  hidden: boolean
  /** A text block's HTML, made with the card editor. */
  html?: string
  /** An image block's media file. */
  image?: string
  /** An image block's height. */
  size?: 'small' | 'medium' | 'large'
}

const section = (id: SectionId, w: number, { collapsed = false, hidden = false } = {}): Block => ({ id, kind: id, w, collapsed, hidden })

// a short start page by default: what to study and where to go; the rest can be added with “Add a block”
export const DEFAULT_LAYOUT: Block[] = [
  section('today', 4),
  section('favorites', 4),
  section('recent', 4),
  section('subdecks', 4),
  section('progress', 4, { hidden: true }),
  section('notes', 4, { hidden: true }),
  section('heatmap', 4, { hidden: true }),
  section('stats', 4, { collapsed: true, hidden: true }),
  section('cards', 4, { hidden: true })
]

const TITLES: Record<SectionId, string> = {
  favorites: 'Starred spaces',
  recent: 'Recently studied',
  today: 'Today',
  progress: 'Progress',
  subdecks: 'Subdecks',
  notes: 'Notes',
  heatmap: 'Activity',
  stats: 'Statistics',
  cards: 'Cards'
}

export const isSection = (kind: BlockKind): kind is SectionId => kind in TITLES

export const titleOf = (block: Block): string =>
  block.kind === 'text' ? 'Text' : block.kind === 'image' ? 'Image' : block.kind === 'subdecks' ? 'Decks' : TITLES[block.kind]

/** Whether a built-in section belongs in this app: notes are a folder on the computer, not in the mobile app. */
export const belongsInApp = (kind: BlockKind): boolean => !(kind === 'notes' && isMobile)

const clampWidth = (w: unknown): number => Math.min(Math.max(Math.round(Number(w)) || COLUMNS, 1), COLUMNS)

/**
 * A stored layout, also from before blocks: unknown blocks are dropped, and sections added in later versions
 * go where they are in the default layout. Sections that were "half" span two columns.
 */
export function readLayout(stored: unknown): Block[] {
  const saved = Array.isArray(stored) ? (stored as (Partial<Block> & { half?: boolean })[]) : []
  const blocks: Block[] = []
  for (const s of saved) {
    if (!s || typeof s.id !== 'string') continue
    const kind = (s.kind ?? s.id) as BlockKind
    if (!isSection(kind) && kind !== 'text' && kind !== 'image') continue
    if (blocks.some((b) => b.id === s.id)) continue
    const base = isSection(kind) ? DEFAULT_LAYOUT.find((d) => d.id === kind)! : { id: s.id, kind, w: COLUMNS, collapsed: false, hidden: false }
    blocks.push({
      ...base,
      ...s,
      id: s.id,
      kind,
      w: clampWidth(s.w ?? (s.half ? 2 : base.w)),
      // layouts from before blocks get the statistics folded, as new ones have them
      collapsed: s.kind === undefined && kind === 'stats' ? true : !!s.collapsed,
      hidden: !!s.hidden && isSection(kind)
    })
  }
  DEFAULT_LAYOUT.forEach((d, i) => {
    if (!blocks.some((b) => b.id === d.id)) blocks.splice(Math.min(i, blocks.length), 0, d)
  })
  return blocks
}

const WIDTHS: [w: number, label: string][] = [
  [1, 'Quarter'],
  [2, 'Half'],
  [3, 'Three quarters'],
  [4, 'Full width']
]

export const WIDGET_DRAG = 'application/x-brainspace-widget'

/**
 * A block on the dashboard. Its title folds it, unless it is not `foldable`. Hovering it shows a handle to drag
 * it elsewhere and a menu with its width, `items` of its own and a way to take it off; `menu` replaces that menu.
 */
export function DashboardBlock({
  block,
  title,
  extra,
  dragging,
  drop,
  onChange,
  onRemove,
  onMove,
  onDragStart,
  onDragEnd,
  dropProps,
  items,
  menu,
  headless,
  bare,
  foldable = true,
  children
}: {
  block: Block
  title: string
  extra?: ReactNode
  dragging: boolean
  drop: 'before' | 'after' | null
  onChange: (patch: Partial<Block>) => void
  onRemove?: () => void
  onMove?: (by: -1 | 1) => void
  onDragStart?: () => void
  onDragEnd?: () => void
  dropProps?: { onDragOver: (e: DragEvent<HTMLElement>) => void; onDrop: (e: DragEvent) => void }
  items?: ReactNode
  menu?: ReactNode
  /** No heading: a text block (on a card) or, with `bare`, an image (without one). */
  headless?: boolean
  /** Without the card around it. */
  bare?: boolean
  foldable?: boolean
  children: ReactNode
}) {
  const collapsed = foldable && block.collapsed
  const grip = onDragStart && (
      <span
        className="block-grip"
        draggable
        title="Drag to move"
        aria-hidden
        onDragStart={(e) => {
          e.stopPropagation()
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData(WIDGET_DRAG, block.id)
          const box = e.currentTarget.closest('section')
          if (box) e.dataTransfer.setDragImage(box, 20, 20)
          onDragStart()
        }}
        onDragEnd={(e) => {
          e.stopPropagation()
          onDragEnd?.()
        }}
      >
        <GripVertical size={16} />
      </span>
  )
  const options = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`Options for ${title}`} draggable={false}>
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {menu ?? (
          <>
            <DropdownMenuLabel>Width</DropdownMenuLabel>
            {WIDTHS.map(([w, label]) => (
              <DropdownMenuItem key={w} onSelect={() => onChange({ w })}>
                {label} {block.w === w && <Check />}
              </DropdownMenuItem>
            ))}
            {onMove && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => onMove(-1)}><ArrowUp /> Move earlier</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onMove(1)}><ArrowDown /> Move later</DropdownMenuItem>
              </>
            )}
            {items && <><DropdownMenuSeparator />{items}</>}
            {onRemove && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={onRemove}>
                  <Trash2 /> {isSection(block.kind) ? 'Hide' : 'Delete'}
                </DropdownMenuItem>
              </>
            )}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
  return (
    <section
      className={[
        'dash-section',
        block.kind === 'recent' ? styles.recent : '',
        `w${block.w}`,
        bare ? 'bare' : '',
        headless || bare ? 'headless' : '',
        collapsed ? 'collapsed' : '',
        dragging ? 'dragging' : '',
        drop ? `drop-${drop}` : ''
      ].join(' ')}
      aria-label={headless || bare ? title : undefined}
      {...dropProps}
    >
      {(headless || bare) && <div className="block-controls">{grip}{options}</div>}
      {!headless && !bare && (
        <div className="section-head">
          {foldable ? (
            <button
              className="section-toggle"
              aria-expanded={!collapsed}
              title={collapsed ? 'Expand' : 'Collapse'}
              onClick={() => onChange({ collapsed: !block.collapsed })}
            >
              <span className={`chevron ${collapsed ? '' : 'open'}`}>
                <ChevronRightIcon size={18} />
              </span>
              {block.kind === 'today' && <CalendarDays className={styles.calendar} size={16} />}
              <h2>{title}</h2>
            </button>
          ) : (
            <h2 className="section-title">{title}</h2>
          )}
          <div className="section-extra">{!collapsed && extra}</div>
          <div className="block-options">{grip}{options}</div>
        </div>
      )}
      {!collapsed && <div className="section-body">{children}</div>}
    </section>
  )
}
