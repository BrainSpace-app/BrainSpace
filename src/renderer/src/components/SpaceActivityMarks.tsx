import { useEffect, useState, type ReactNode } from 'react'
import type { ActivityEntry, WorkingOn } from '../../../shared/spaceActivity'
import styles from '../css/SpaceActivityMarks.module.css'
import { openActivity, useActivity, type HistoryOf } from '../spaceActivityStore'
import { lastEditParts } from '../spaceActivityText'
import { MemberAvatars, type AvatarMember } from './MemberAvatars'

const TICK_MS = 60_000

const avatarOf = ({ name }: WorkingOn): AvatarMember => ({ name, here: false, state: 'member', me: false })

export function WorkerMark({ corner = false, ...item }: { corner?: boolean } & ({ path: string } | { deckId: number })) {
  const workers = useActivity((state) => state.workers)
  const here = workers.filter((one) => ('path' in item ? one.path === item.path : one.deckId === item.deckId))
  if (here.length === 0) return null
  const label = `Open now: ${here.map((one) => one.name).join(', ')}`
  return (
    <span role="img" aria-label={label} title={label} className={`${styles.working} ${corner ? styles.corner : ''}`}>
      <MemberAvatars members={here.map(avatarOf)} small />
    </span>
  )
}

function useNow(): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS)
    return () => clearInterval(timer)
  }, [])
  return now
}

function useLastEntry(space: string, item: HistoryOf): ActivityEntry | null {
  const [entry, setEntry] = useState<ActivityEntry | null>(null)
  const version = useActivity((state) => state.versions[space] ?? 0)
  const query = 'path' in item ? item.path : item.deckId
  useEffect(() => {
    let current = true
    window.api.spaceActivity(space, { limit: 1, ...(typeof query === 'string' ? { path: query } : { deckId: query }) }).then(
      (page) => current && setEntry(page.entries[0] ?? null),
      () => {}
    )
    return () => {
      current = false
    }
  }, [space, query, version])
  return entry
}

export function LastEdit({ space, item, keepsBoth, separated, children }: { space: string; item: HistoryOf; keepsBoth: boolean; separated: boolean; children: ReactNode }) {
  const now = useNow()
  const entry = useLastEntry(space, item)
  if (!entry) return children
  const [what, who, when] = lastEditParts(entry, Math.max(now, entry.at))
  const label = `${what}${who}${when}`
  return (
    <>
      {keepsBoth && children}
      {(separated || (keepsBoth && children)) && ' · '}
      <button type="button" className={styles.lastEdit} aria-label={`${label}. Show its history`} title={label} onClick={(e) => openActivity({ space, item, from: e.currentTarget })}>
        <span>{what}</span>
        <span className={styles.who}>{who}</span>
        <span>{when}</span>
      </button>
    </>
  )
}
