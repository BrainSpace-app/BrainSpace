import { createContext, useContext } from 'react'
import { findHelp } from '../help'
import styles from '../css/Help.module.css'

/** Opens the help over the app at a section, e.g. "studying#deck-options"; provided by App. */
export const HelpContext = createContext<(to: string) => void>(() => {})

/**
 * A small "?" next to something that raises questions. It opens the help at the matching section, over whatever
 * is open (a deck's options, the card editor), which stays open.
 */
export function HelpLink({ to, label = 'Help' }: { to: string; label?: string }) {
  const openHelp = useContext(HelpContext)
  if (!findHelp(to)) return null
  return (
    <button
      type="button"
      className={styles.link}
      title={label}
      aria-label={label}
      onClick={(e) => {
        // the "?" may sit in a clickable row
        e.stopPropagation()
        openHelp(to)
      }}
    >
      ?
    </button>
  )
}
