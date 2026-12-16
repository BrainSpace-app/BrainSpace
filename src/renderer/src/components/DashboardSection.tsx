import { CalendarDays, ChevronRightIcon, GripVertical } from 'lucide-react'
import styles from '../css/Dashboard.module.css'
import type { DragEvent, ReactNode } from 'react'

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
  /** A built-in section taken off the dashboard; it can be added back in the edit mode. */
  hidden: boolean
  /** A text block's HTML, made with the card editor. */
  html?: string
  /** An image block's media file. */
  image?: string
  /** An image block's height. */
  size?: 'small' | 'medium' | 'large'
}

const section = (id: SectionId, w: number, { collapsed = false, hidden = false } = {}): Block => ({ id, kind: id, w, collapsed, hidden })

// a short start page by default: what to study and where to go; the rest can be added in Edit layout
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
  [1, '¼'],
  [2, '½'],
  [3, '¾'],
  [4, 'Full']
]

/**
 * A block on the dashboard. Its title folds it, unless it is not `foldable`. In the edit mode it shows a handle to drag it elsewhere, its
 * width, and a button to take it off.
 */
export function DashboardBlock({
  block,
  title,
  extra,
  editing,
  dragging,
  drop,
  onChange,
  onRemove,
  onDragStart,
  onDragEnd,
  dropProps,
  editControls,
  headless,
  bare,
  foldable = true,
  children
}: {
  block: Block
  title: string
  extra?: ReactNode
  editing: boolean
  dragging: boolean
  drop: 'before' | 'after' | null
  onChange: (patch: Partial<Block>) => void
  onRemove: () => void
  onDragStart: () => void
  onDragEnd: () => void
  editControls?: ReactNode
  dropProps?: { onDragOver: (e: DragEvent<HTMLElement>) => void; onDrop: (e: DragEvent) => void }
  /** No heading outside the edit mode: a text block (on a card) or, with `bare`, an image (without one). */
  headless?: boolean
  /** Without the card around it, outside the edit mode. */
  bare?: boolean
  foldable?: boolean
  children: ReactNode
}) {
  const collapsed = foldable && block.collapsed && !editing
  return (
    <section
      className={[
        'dash-section',
        block.kind === 'recent' ? styles.recent : '',
        `w${block.w}`,
        bare ? 'bare' : '',
        headless || bare ? 'headless' : '',
        editing ? 'editing' : '',
        collapsed ? 'collapsed' : '',
        dragging ? 'dragging' : '',
        drop ? `drop-${drop}` : ''
      ].join(' ')}
      {...(editing ? dropProps : {})}
    >
      {editing ? (
        <div
          className="block-edit-bar"
          draggable
          title="Drag to move"
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = 'move'
            e.dataTransfer.setData('application/x-brainspace-widget', block.id)
            const box = e.currentTarget.closest('section')
            if (box) e.dataTransfer.setDragImage(editControls ? e.currentTarget : box, 20, 20)
            onDragStart()
          }}
          onDragEnd={onDragEnd}
        >
          <GripVertical className="drag-handle" size={16} />
          <b>{title}</b>
          <span className="spacer" />
          {editControls ?? (
            <>
              <div className="segmented small" role="radiogroup" aria-label="Width">
                {WIDTHS.map(([w, label]) => (
                  <button key={w} role="radio" aria-checked={block.w === w} className={block.w === w ? 'on' : ''} onClick={() => onChange({ w })}>
                    {label}
                  </button>
                ))}
              </div>
              <button className="block-remove" title={isSection(block.kind) ? 'Take off the dashboard (add it back with “Add”)' : 'Delete this block'} onClick={onRemove}>
                ×
              </button>
            </>
          )}
        </div>
      ) : (
        !headless &&
        !bare && (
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
          </div>
        )
      )}
      {!collapsed && <div className="section-body">{children}</div>}
    </section>
  )
}
