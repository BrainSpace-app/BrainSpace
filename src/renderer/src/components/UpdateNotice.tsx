import { useEffect, useState } from 'react'
import { DownloadIcon, ShieldAlertIcon } from 'lucide-react'
import type { UpdateInfo } from '../../../shared/api'
import { readDismissed, showUpdateNotice } from '../../../shared/updateNotice'
import { useSetting } from '../settings'
import { Alert, AlertDescription } from './shadcn/alert'
import { Button } from './shadcn/button'
import styles from '../css/UpdateNotice.module.css'

/** Tells at startup about a release with breaking changes or a security fix; see showUpdateNotice for when a dismissed notice returns. */
export function UpdateNotice() {
  const [update, setUpdate] = useState<UpdateInfo | null>(null)
  const [dismissed, setDismissed] = useSetting('dismissedUpdate', readDismissed)

  useEffect(() => {
    window.api
      .checkForUpdate()
      .then(setUpdate)
      .catch(() => {})
  }, [])

  if (!update || !showUpdateNotice(update, dismissed, Date.now())) return null
  const Icon = update.security ? ShieldAlertIcon : DownloadIcon
  return (
    // only a security fix interrupts a screen reader at every start
    <Alert className={styles.notice} role={update.security ? 'alert' : 'status'}>
      <Icon />
      <AlertDescription className={styles.description}>
        <p>
          {update.security
            ? `BrainSpace ${update.version} fixes a security problem. Update to stay safe.`
            : `BrainSpace ${update.version} is available.`}
        </p>
        <div className={styles.actions}>
          <Button size="sm" onClick={() => void window.api.openExternal(update.url).catch(() => {})}>
            View release
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setDismissed({ version: update.version, at: Date.now() })}>
            Not now
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  )
}
