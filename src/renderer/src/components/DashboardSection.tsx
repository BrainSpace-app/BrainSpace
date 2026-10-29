import type { DragEvent, ReactNode } from 'react'
import type { DeckInfo } from '../../../shared/api'
import { ChevronIcon } from './Icons'
import { RowMenu, type MenuItem } from './RowMenu'

// --- the dashboard layout: which sections show, in which order, how wide, and whether they are folded ---

/** "recent" shows on the All decks page only. */
export type SectionId = 'recent' | 'today' | 'progress' | 'heatmap' | 'subdecks' | 'stats' | 'cards'

export interface SectionState {
  id: SectionId
  /** Half the width, so two sections sit side by side. */
  half: boolean
  collapsed: boolean
  hidden: boolean
}

export const DEFAULT_LAYOUT: SectionState[] = [
  { id: 'recent', half: false, collapsed: false, hidden: false },
  { id: 'today', half: true, collapsed: false, hidden: false },
  { id: 'progress', half: true, collapsed: false, hidden: false },
  { id: 'subdecks', half: false, collapsed: false, hidden: false },
  { id: 'heatmap', half: false, collapsed: false, hidden: false },
  { id: 'stats', half: false, collapsed: false, hidden: false },
  { id: 'cards', half: false, collapsed: false, hidden: false }
]

const TITLES: Record<SectionId, string> = {
  recent: 'Recently studied',
  today: 'Today',
  progress: 'Progress',
  heatmap: 'Activity',
  subdecks: 'Subdecks',
  stats: 'Statistics',
  cards: 'Cards'
}

/**
 * The stored layout, unknown sections dropped. Sections added in later versions go where they are in the
 * default layout, e.g. "recent" at the top.
 */
export function readLayout(stored: unknown): SectionState[] {
  const saved = Array.isArray(stored) ? (stored as Partial<SectionState>[]) : []
  const known = saved
    .filter((s) => s && DEFAULT_LAYOUT.some((d) => d.id === s.id))
    .map((s) => ({ ...DEFAULT_LAYOUT.find((d) => d.id === s.id)!, ...s }) as SectionState)
  const layout = known.filter((s, i) => known.findIndex((k) => k.id === s.id) === i)
  DEFAULT_LAYOUT.forEach((d, i) => {
    if (!layout.some((s) => s.id === d.id)) layout.splice(Math.min(i, layout.length), 0, d)
  })
  return layout
}

export const titleOf = (id: SectionId, deck: DeckInfo | null | undefined): string =>
  id === 'subdecks' && !deck ? 'Decks' : TITLES[id]

/** A dashboard section: click the title to fold it, drag the handle to move it, ⋯ for size, order and hiding. */
export function Section({
  state,
  title,
  extra,
  first,
  last,
  dragging,
  drop,
  onChange,
  onStep,
  onDragStart,
  onDragEnd,
  dropProps,
  children
}: {
  state: SectionState
  title: string
  extra?: ReactNode
  first: boolean
  last: boolean
  dragging: boolean
  drop: 'before' | 'after' | null
  onChange: (patch: Partial<SectionState>) => void
  onStep: (by: -1 | 1) => void
  onDragStart: () => void
  onDragEnd: () => void
  dropProps: { onDragOver: (e: DragEvent<HTMLElement>) => void; onDrop: (e: DragEvent) => void }
  children: ReactNode
}) {
  const items: MenuItem[] = [
    [state.collapsed ? 'Expand' : 'Collapse', () => onChange({ collapsed: !state.collapsed })],
    [state.half ? 'Full width' : 'Half width', () => onChange({ half: !state.half })],
    ...(first ? [] : [['Move up', () => onStep(-1)] as MenuItem]),
    ...(last ? [] : [['Move down', () => onStep(1)] as MenuItem]),
    ['Hide', () => onChange({ hidden: true })]
  ]
  return (
    <section
      className={[
        'dash-section',
        state.half ? 'half' : '',
        state.collapsed ? 'collapsed' : '',
        dragging ? 'dragging' : '',
        drop ? `drop-${drop}` : ''
      ].join(' ')}
      {...dropProps}
    >
      <div className="section-head">
        <span
          className="drag-handle"
          draggable
          title="Drag to move"
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = 'move'
            e.dataTransfer.setData('text/plain', title)
            const section = e.currentTarget.closest('section')
            if (section) e.dataTransfer.setDragImage(section, 20, 20)
            onDragStart()
          }}
          onDragEnd={onDragEnd}
        >
          ⠿
        </span>
        <button
          className="section-toggle"
          aria-expanded={!state.collapsed}
          title={state.collapsed ? 'Expand' : 'Collapse'}
          onClick={() => onChange({ collapsed: !state.collapsed })}
        >
          <span className={`chevron ${state.collapsed ? '' : 'open'}`}>
            <ChevronIcon />
          </span>
          <h2>{title}</h2>
        </button>
        <div className="section-extra">{!state.collapsed && extra}</div>
        <RowMenu items={items} />
      </div>
      {!state.collapsed && <div className="section-body">{children}</div>}
    </section>
  )
}
