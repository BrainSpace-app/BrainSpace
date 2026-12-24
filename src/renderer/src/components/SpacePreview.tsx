import {
  Bookmark,
  CalendarDays,
  ChartNoAxesColumn,
  File,
  FileText,
  Folder,
  Grid3x3,
  Layers,
  ListTodo,
  Target,
  type LucideIcon
} from 'lucide-react'
import type { CSSProperties } from 'react'
import type { Space, SpaceModule } from '../../../shared/spaces'
import styles from '../css/SpacePreview.module.css'
import { useSpaceBackgrounds } from '../plugins/backgrounds'
import { spaceSurface } from '../spaceLook'
import { NamedIcon } from './SpaceIcon'

const SHOWN_GROUPS = 5
const SHOWN_MODULES = 4

const ICONS: Partial<Record<SpaceModule['kind'], LucideIcon>> = {
  deck: Layers,
  folder: Folder,
  note: FileText,
  file: File,
  stats: ChartNoAxesColumn,
  progress: ChartNoAxesColumn,
  counts: ChartNoAxesColumn,
  heatmap: Grid3x3,
  bookmarks: Bookmark,
  calendar: CalendarDays,
  todo: ListTodo,
  exam: Target
}

const delay = (index: number): CSSProperties => ({ animationDelay: `${index * 60}ms` })

function PreviewModule({ module }: { module: SpaceModule }) {
  const Icon = ICONS[module.kind] ?? Layers
  return (
    <span className={styles.module} style={{ gridColumn: `span ${module.w}` }}>
      <Icon />
    </span>
  )
}

export function SpacePreview({ name, space, start, playful }: { name: string; space: Space; start: string; playful: boolean }) {
  const surface = spaceSurface(space, useSpaceBackgrounds())
  return (
    <div className={`${styles.preview} ${surface.className} ${playful ? styles.playful : ''}`} style={surface.style} aria-hidden="true">
      <div className={styles.header}>
        <span key={space.icon ?? ''} className={styles.icon}>
          <NamedIcon name={space.icon} />
        </span>
        <span className={name ? styles.name : styles.unnamed}>{name || 'Your space'}</span>
      </div>
      <div key={start} className={styles.groups}>
        {space.groups.slice(0, SHOWN_GROUPS).map((group, index) => (
          <div key={group.id} className={styles.group} style={delay(index)}>
            <span className={styles.groupTitle}>{group.title}</span>
            <div className={styles.modules}>
              {group.modules.length ? (
                group.modules.slice(0, SHOWN_MODULES).map((module) => <PreviewModule key={module.id} module={module} />)
              ) : (
                <span className={styles.blank} />
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
