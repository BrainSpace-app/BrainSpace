import { useEffect, useState } from 'react'
import { TriangleAlertIcon } from 'lucide-react'
import type { PluginNotice } from '../../../shared/plugins'
import { Alert, AlertDescription } from '../components/shadcn/alert'
import { Button } from '../components/shadcn/button'
import styles from '../css/PluginNotices.module.css'

/** Tells which plug-ins were turned off and why: the ones missed while the window was closed, and new ones as they happen. */
export function PluginNotices({ onOpenManager }: { onOpenManager: () => void }) {
  const [notices, setNotices] = useState<PluginNotice[]>([])

  useEffect(() => {
    const add = (notice: PluginNotice): void => setNotices((list) => [...list.filter((n) => n.id !== notice.id), notice])
    let live = true
    window.api
      .pluginNotices?.()
      .then((missed) => live && missed.forEach(add))
      .catch(() => {})
    const off = window.api.onPluginNotice?.(add)
    return () => {
      live = false
      off?.()
    }
  }, [])

  const dismiss = (id: string): void => {
    setNotices((list) => list.filter((n) => n.id !== id))
    window.api.pluginDismissNotice(id).catch(() => {})
  }

  if (notices.length === 0) return null
  return (
    <div className={styles.notices}>
      {notices.map((notice) => (
        <Alert key={notice.id} variant="destructive" className={styles.notice}>
          <TriangleAlertIcon />
          <AlertDescription className={styles.text}>
            <p>
              <b>{notice.name}</b> was turned off: {notice.reason}
            </p>
            <div className={styles.actions}>
              <Button size="sm" onClick={onOpenManager}>
                Open the plug-in manager
              </Button>
              <Button size="sm" variant="ghost" onClick={() => dismiss(notice.id)}>
                Dismiss
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      ))}
    </div>
  )
}
