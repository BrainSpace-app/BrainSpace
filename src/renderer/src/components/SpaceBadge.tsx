import type { SpaceInfo } from '../../../shared/api'
import { initials } from '../../../shared/spaces'
import styles from '../css/SpaceBadge.module.css'

/** A space's initials on its color. */
export function SpaceBadge({ space, size = 'md' }: { space: Pick<SpaceInfo, 'name' | 'color'>; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <span className={`${styles.badge} ${styles[size]}`} style={{ background: space.color }} aria-hidden="true">
      {initials(space.name)}
    </span>
  )
}
