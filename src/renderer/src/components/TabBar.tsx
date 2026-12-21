import { CalendarDays, House, Library } from 'lucide-react'
import type { ReactNode } from 'react'
import styles from '../css/TabBar.module.css'

export type Tab = 'home' | 'decks' | 'calendar'

const TABS: { tab: Tab; label: string; icon: ReactNode }[] = [
  { tab: 'home', label: 'Home', icon: <House size={24} /> },
  { tab: 'decks', label: 'Decks', icon: <Library size={24} /> },
  { tab: 'calendar', label: 'Calendar', icon: <CalendarDays size={24} /> }
]

/** The phone's top-level navigation, at the bottom of the screen in place of the desktop's sidebar. */
export function TabBar({ active, onSelect }: { active: Tab; onSelect: (tab: Tab) => void }) {
  return (
    <nav className={styles.bar} aria-label="Sections">
      {TABS.map(({ tab, label, icon }) => (
        <button
          key={tab}
          type="button"
          className={`${styles.tab} ${tab === active ? styles.active : ''}`}
          aria-current={tab === active ? 'page' : undefined}
          onClick={() => onSelect(tab)}
        >
          {icon}
          <span className={styles.label}>{label}</span>
        </button>
      ))}
    </nav>
  )
}
