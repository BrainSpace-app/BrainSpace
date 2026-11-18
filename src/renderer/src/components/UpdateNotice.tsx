import { useEffect, useState } from 'react'
import { ShieldAlertIcon, TriangleAlertIcon } from 'lucide-react'
import type { UpdateInfo } from '../../../shared/api'
import { useSetting } from '../settings'
import { Alert, AlertDescription } from './shadcn/alert'
import { Button } from './shadcn/button'
import styles from '../css/UpdateNotice.module.css'

/** Tells at startup when the app is far behind the latest release; dismissing it holds until the next release. */
export function UpdateNotice() {
  const [update, setUpdate] = useState<UpdateInfo | null>(null)
  const [dismissed, setDismissed] = useSetting('dismissedUpdate', (stored) => (typeof stored === 'string' ? stored : ''))

  useEffect(() => {
    window.api
      .checkForUpdate()
      .then(setUpdate)
      .catch(() => {})
  }, [])

  if (!update || update.version === dismissed) return null
  const Icon = update.security ? ShieldAlertIcon : TriangleAlertIcon
  return (
    <Alert className={styles.notice}>
      <Icon />
      <AlertDescription className={styles.description}>
        <p>
          {update.security
            ? `BrainSpace ${update.version} fixes a security problem. Update to stay safe.`
            : `BrainSpace ${update.version} has changes that this version does not work with. Update to avoid problems.`}
        </p>
        <div className={styles.actions}>
          <Button size="sm" onClick={() => void window.api.openExternal(update.url).catch(() => {})}>
            View release
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setDismissed(update.version)}>
            Not now
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  )
}
