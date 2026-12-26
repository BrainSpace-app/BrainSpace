import { useState } from 'react'
import { TriangleAlertIcon } from 'lucide-react'
import { EXTENSION_POINTS, PERMISSIONS, type InstallPreview, type InstallResult } from '../../../shared/plugins'
import styles from '../css/InstallPluginDialog.module.css'
import { useRun } from '../hooks'
import type { Notify } from '../util'
import { Modal } from './Modal'
import { Alert, AlertDescription } from './shadcn/alert'

export const PLUGIN_WARNING =
  'A plug-in is a program. It can do anything you can do on this computer: read and change your files, use the internet and start other programs. Install it only if you trust who made it. BrainSpace cannot check that.'

/** The last look at an unpacked plug-in: nothing of it has run, and nothing is installed until the user agrees. */
export function InstallPluginDialog({
  preview,
  notify,
  onInstalled,
  onClose
}: {
  preview: InstallPreview
  notify: Notify
  onInstalled: (result: InstallResult) => void
  onClose: () => void
}) {
  const [busy, setBusy] = useState(false)
  const run = useRun(notify)
  const { installed, newPermissions, inPlace } = preview

  const cancel = (): void => {
    if (busy) return
    void run(() => window.api.pluginDiscardStaged(preview.token)).finally(onClose)
  }
  const install = (): void => {
    setBusy(true)
    void run(async () => {
      onInstalled(await window.api.pluginInstall(preview.token))
      onClose()
    }).finally(() => setBusy(false))
  }

  return (
    <Modal
      title={`${inPlace ? 'Run' : 'Install'} ${preview.name} ${preview.version}?`}
      onClose={cancel}
      footer={
        <>
          <span className="spacer" />
          <button disabled={busy} onClick={cancel}>
            Cancel
          </button>
          <button className="primary" disabled={busy} onClick={install}>
            {inPlace ? (busy ? 'Starting…' : 'Agree and run') : busy ? 'Installing…' : 'Install'}
          </button>
        </>
      }
    >
      <div className={styles.body}>
        <p className={styles.author}>{preview.author ? `by ${preview.author}` : 'No author given'}</p>
        {preview.description && <p className={styles.description}>{preview.description}</p>}
        {inPlace && (
          <p className={styles.update}>
            {installed ? `Its files changed outside BrainSpace since you agreed to version ${installed.version}.` : 'It was copied in from outside BrainSpace.'}
          </p>
        )}
        {installed && !inPlace && (
          <p className={styles.update}>
            Update from {installed.version || 'an earlier version'} to {preview.version}
          </p>
        )}
        <Alert variant="destructive" className={styles.warning}>
          <TriangleAlertIcon />
          <AlertDescription className={styles.warningText}>{PLUGIN_WARNING}</AlertDescription>
        </Alert>
        <div>
          <h3 className={styles.heading}>What the plug-in says it does (not checked by BrainSpace)</h3>
          <div className={styles.facts}>
            <div>
              <h4 className={styles.factTitle}>Hooks into</h4>
              {preview.extends.length === 0 ? (
                <span className="muted small">Nothing</span>
              ) : (
                <ul className={styles.bullets}>
                  {preview.extends.map((point) => (
                    <li key={point}>{EXTENSION_POINTS[point] ?? point}</li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <h4 className={styles.factTitle}>Declared permissions</h4>
              {preview.permissions.length === 0 ? (
                <span className="muted small">Declares nothing (not checked)</span>
              ) : (
                <ul className={styles.bullets}>
                  {preview.permissions.map((permission) => (
                    <li key={permission}>{PERMISSIONS[permission] ?? permission}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
          {installed && newPermissions.length > 0 && (
            <p className={styles.newlyDeclared}>Newly declared: {newPermissions.map((p) => PERMISSIONS[p] ?? p).join('; ')}</p>
          )}
        </div>
      </div>
    </Modal>
  )
}
