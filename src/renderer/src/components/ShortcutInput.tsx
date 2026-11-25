import { Keyboard } from 'lucide-react'
import { useState } from 'react'
import { acceleratorLabel, acceleratorOf, shortcutTaken } from '../../../shared/shortcuts'
import { isMac } from '../platform'
import styles from '../css/ShortcutInput.module.css'
import { Button } from './shadcn/button'

const MODIFIERS = ['Meta', 'Control', 'Shift', 'Alt']

/**
 * A shortcut, set by pressing it: click, then press the keys. Escape leaves it as it was; one that a menu item or
 * the system uses already is refused, saying which.
 */
export function ShortcutInput({ label, value, fallback, onChange }: { label: string; value: string; fallback: string; onChange: (accelerator: string) => void }) {
  const [recording, setRecording] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const stop = (): void => {
    setRecording(false)
    setProblem(null)
  }
  return (
    <div className={styles.field}>
      <div className={styles.buttons}>
        <Button
          variant="outline"
          size="sm"
          className={recording ? styles.recording : ''}
          // Settings leaves Escape to this while it listens
          data-recording-shortcut={recording || undefined}
          aria-label={recording ? `Press the new shortcut for ${label}` : `${label}: ${acceleratorLabel(value, isMac)}, click to change it`}
          onClick={() => (recording ? stop() : setRecording(true))}
          onBlur={stop}
          onKeyDown={(e) => {
            if (!recording || e.key === 'Tab') return
            e.preventDefault()
            e.stopPropagation()
            if (e.key === 'Escape') return stop()
            if (MODIFIERS.includes(e.key)) return
            const accelerator = acceleratorOf(e, isMac)
            if (!accelerator) return setProblem(`Press it together with ${isMac ? '⌘' : 'Ctrl'}`)
            const taken = shortcutTaken(accelerator, isMac)
            if (taken) return setProblem(`${acceleratorLabel(accelerator, isMac)} is taken by ${taken}`)
            onChange(accelerator)
            stop()
          }}
        >
          <Keyboard /> {recording ? 'Press the keys…' : acceleratorLabel(value, isMac)}
        </Button>
        {value !== fallback && !recording && (
          <Button variant="ghost" size="sm" onClick={() => onChange(fallback)}>
            Reset to {acceleratorLabel(fallback, isMac)}
          </Button>
        )}
      </div>
      {problem && (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      )}
    </div>
  )
}
