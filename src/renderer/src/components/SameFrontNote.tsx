import { useEffect, useState } from 'react'
import type { CardRecord } from '../../../shared/api'
import styles from '../css/SameFrontNote.module.css'
import { CardContent } from './CardContent'
import { Alert, AlertDescription } from './shadcn/alert'
import { Button } from './shadcn/button'

const CHECK_DELAY = 300

export function SameFrontNote({ front, deckId, exceptId = null }: { front: string; deckId: number; exceptId?: number | null }) {
  const [same, setSame] = useState<CardRecord | null>(null)
  const [shown, setShown] = useState(false)

  useEffect(() => {
    let current = true
    const timer = setTimeout(() => {
      window.api.sameFront(front, deckId, exceptId).then(
        (card) => current && setSame(card),
        () => current && setSame(null)
      )
    }, CHECK_DELAY)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [front, deckId, exceptId])

  if (!same || !front.trim()) return null
  return (
    <Alert role="status">
      <AlertDescription className={styles.note}>
        <div className={styles.line}>
          <span>This deck already has a card with this front.</span>
          <Button type="button" variant="outline" size="xs" aria-expanded={shown} onClick={() => setShown(!shown)}>
            {shown ? 'Hide card' : 'Show card'}
          </Button>
        </div>
        {shown && (
          <div className={styles.card}>
            <CardContent content={same.front} side="front" cardId={same.id} />
            <hr />
            <CardContent content={same.back} side="back" cardId={same.id} />
          </div>
        )}
      </AlertDescription>
    </Alert>
  )
}
