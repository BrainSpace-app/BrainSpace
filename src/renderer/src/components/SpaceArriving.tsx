import type { SharedSpaceSummary } from '../../../shared/sharedSpaces'
import styles from '../css/SpaceArriving.module.css'
import { useSharedSpaces } from '../sharedSpaces'
import { progressText } from '../syncProgress'
import { useWork } from './ServerAccess'
import { Button } from './shadcn/button'
import { Spinner } from './shadcn/spinner'
import { useSyncStatus } from './SyncProgressText'

export function SpaceArriving({ space }: { space: SharedSpaceSummary }) {
  const server = useSyncStatus()?.server
  const { busy, work } = useWork()
  const { share } = useSharedSpaces()
  if (!server?.target) return null
  const isShut = server.locked !== null || server.signedOut
  const stopped = !busy && (server.state === 'error' || isShut)
  if (!stopped)
    return (
      <p role="status" className={styles.arriving}>
        <Spinner />
        {server.progress?.phase === 'downloading' ? `Getting decks, notes and files: ${progressText(server.progress)}` : 'Getting decks, notes and files…'}
      </p>
    )
  return (
    <p role="status" className={styles.arriving}>
      <span>
        Not everything is here yet. {isShut ? (server.locked ? 'Sync is locked.' : 'You are signed out.') : server.error}
      </span>
      {isShut ? (
        <Button size="xs" variant="outline" onClick={() => share(space.path)}>
          {server.locked ? 'Unlock' : 'Sign in'}
        </Button>
      ) : (
        <Button size="xs" variant="outline" onClick={() => work(() => window.api.syncNow())}>
          Try again
        </Button>
      )}
    </p>
  )
}
