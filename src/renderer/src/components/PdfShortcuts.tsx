import { Modal } from './Modal'
import styles from '../css/PdfViewer.module.css'

const SHORTCUTS: [keys: string, action: string][] = [
  ['← →', 'Previous / next page'],
  ['⌥←', 'Back to where you jumped from'],
  ['⌘F', 'Find in PDF'],
  ['+ −', 'Zoom in / out'],
  ['⌘ + scroll', 'Zoom (or pinch)'],
  ['0', 'Automatic zoom'],
  ['H', 'Highlight the selected text'],
  ['R', 'Mark a region'],
  ['P', 'Pin a comment'],
  ['Esc', 'Cancel']
]

export function PdfShortcuts({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Keyboard shortcuts" onClose={onClose}>
      <dl className={styles.shortcutList}>
        {SHORTCUTS.map(([keys, action]) => (
          <div key={keys} className={styles.shortcutRow}>
            <dt>{action}</dt>
            <dd>
              <kbd className={styles.keys}>{keys}</kbd>
            </dd>
          </div>
        ))}
      </dl>
    </Modal>
  )
}
