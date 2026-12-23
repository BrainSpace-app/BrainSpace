import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import styles from './css/parts.module.css'

/** A screen's scrolling content under a large title, with buttons beside the title (an iOS large-title bar). */
export function Page({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className={styles.page}>
      <header className={styles.largeHeader}>
        <h1 className={styles.largeTitle}>{title}</h1>
        {actions && <div className={styles.headerActions}>{actions}</div>}
      </header>
      {children}
    </div>
  )
}

/** A screen pushed over the tabs: a bar with the way back and its title, then its content. */
export function Pushed({ title, back, onBack, children }: { title: string; back: string; onBack: () => void; children: ReactNode }) {
  return (
    <div className={styles.pushed}>
      <header className={styles.navBar}>
        <button type="button" className={styles.backButton} onClick={onBack}>
          <ChevronLeft size={26} strokeWidth={2.2} />
          {back}
        </button>
        <span className={styles.navTitle}>{title}</span>
      </header>
      <div className={styles.pushedBody}>{children}</div>
    </div>
  )
}

/** A group of rows on an inset card, with a heading above and a note below, as in iOS settings. */
export function Group({ heading, note, children }: { heading?: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className={styles.group}>
      {heading && <h2 className={styles.groupHeading}>{heading}</h2>}
      <div className={styles.groupCard}>{children}</div>
      {note && <p className={styles.groupNote}>{note}</p>}
    </section>
  )
}

/** A row in a group: an icon, a label with an optional line below, something at the end, and a chevron if it opens something. */
export function Row({
  icon,
  label,
  detail,
  end,
  indent = 0,
  onClick,
  chevron = !!onClick
}: {
  icon?: ReactNode
  label: ReactNode
  detail?: ReactNode
  end?: ReactNode
  indent?: number
  onClick?: () => void
  chevron?: boolean
}) {
  const content = (
    <>
      {icon && <span className={styles.rowIcon}>{icon}</span>}
      <span className={styles.rowText}>
        <span className={styles.rowLabel}>{label}</span>
        {detail && <span className={styles.rowDetail}>{detail}</span>}
      </span>
      {end && <span className={styles.rowEnd}>{end}</span>}
      {chevron && <ChevronRight className={styles.chevron} size={18} />}
    </>
  )
  const style = indent ? { paddingLeft: `${1 + indent * 1.25}rem` } : undefined
  return onClick ? (
    <button type="button" className={styles.row} style={style} onClick={onClick}>
      {content}
    </button>
  ) : (
    <div className={styles.row} style={style}>
      {content}
    </div>
  )
}
