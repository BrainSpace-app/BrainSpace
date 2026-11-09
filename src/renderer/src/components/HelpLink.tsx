import { createContext, useContext, useState } from 'react'
import { findHelp, renderHelp } from '../help'
import { isMac } from '../platform'
import { onHelpLink } from '../views/Help'
import { Modal } from './Modal'
import styles from '../css/Help.module.css'

/** Opens the help page at a section, e.g. "studying#deck-options"; provided by App. */
export const HelpContext = createContext<(to: string) => void>(() => {})

/**
 * A small "?" next to something that raises questions. It shows the matching help section in a dialog, so that
 * whatever is open (a deck's options, the card editor) stays open; the dialog leads on to the whole help page.
 */
export function HelpLink({ to, label = 'Help' }: { to: string; label?: string }) {
  const openPage = useContext(HelpContext)
  const [shown, setShown] = useState(to)
  const [open, setOpen] = useState(false)
  const found = findHelp(shown)
  if (!findHelp(to)) return null

  const show = (next: string): void => {
    setShown(next)
    setOpen(true)
  }
  return (
    <>
      <button
        type="button"
        className={styles.link}
        title={label}
        aria-label={label}
        onClick={(e) => {
          // the "?" may sit in a clickable row
          e.stopPropagation()
          show(to)
        }}
      >
        ?
      </button>
      {open && found && (
        <Modal
          title={found.section?.title ?? found.topic.title}
          onClose={() => setOpen(false)}
          footer={
            <>
              <span className="spacer" />
              <button
                onClick={() => {
                  setOpen(false)
                  openPage(shown)
                }}
              >
                Open in Help
              </button>
              <button className="primary" onClick={() => setOpen(false)}>
                Done
              </button>
            </>
          }
        >
          <div
            className={styles.text}
            onClick={onHelpLink(show)}
            // the section without its own heading, which is the dialog's title
            dangerouslySetInnerHTML={{
              __html: renderHelp((found.section?.markdown ?? found.topic.intro).replace(/^## .*\n/, ''), isMac)
            }}
          />
        </Modal>
      )}
    </>
  )
}
