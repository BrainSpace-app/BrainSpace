import { isEnforcedPermission, permissionLabel, runsInSandbox, type Permission } from '../../../shared/plugins'
import styles from '../css/PluginPermissions.module.css'

export function PluginPermissions({
  api,
  permissions,
  hasUi,
  hasBackend
}: {
  api: number
  permissions: Permission[]
  hasUi: boolean
  hasBackend: boolean
}) {
  if (api < 1) return null

  const enforced = permissions.filter(isEnforcedPermission)
  const stated = permissions.filter((permission) => !isEnforcedPermission(permission))
  const fullAccess = api < 2 || hasUi
  const limitsScript = api >= 2 && hasBackend
  const hasHosts = permissions.some((permission) => permission.startsWith('net:'))
  const sandboxed = runsInSandbox(api, hasBackend, permissions)

  return (
    <>
      <div>
        <h4 className={styles.factTitle}>May do in BrainSpace</h4>
        {fullAccess && <p className={styles.line}>Full access to the decks, cards and notes in BrainSpace.</p>}
        {hasBackend && !sandboxed && (
          <p className={`muted small ${styles.note}`}>Its script is an ordinary program: it can do anything you can do on this computer.</p>
        )}
        {limitsScript && (
          <p className={`muted small ${styles.note}`}>
            {hasUi
              ? `${sandboxed ? 'Its script runs in a sandbox. ' : ''}Its window part is not limited yet. These permissions apply to its script only:`
              : sandboxed
                ? `Its script runs in a sandbox: it cannot reach your files${hasHosts ? ' or other programs, and on the internet only the hosts listed here' : ', the internet or other programs'}. In BrainSpace it can do only what is listed here, and use what the plug-ins it needs offer it.`
                : 'BrainSpace refuses other calls of its script, but the script could read BrainSpace’s files directly.'}
          </p>
        )}
        {limitsScript && enforced.length > 0 && (
          <ul className={styles.bullets}>
            {enforced.map((permission) => (
              <li key={permission}>{permissionLabel(permission)}</li>
            ))}
          </ul>
        )}
        {!fullAccess && enforced.length === 0 && <span className="muted small">Nothing</span>}
      </div>
      {(hasUi || !sandboxed) && (
        <div>
          <h4 className={styles.factTitle}>Says it also</h4>
          <p className={`muted small ${styles.note}`}>Declared by the plug-in; BrainSpace does not check or limit it.</p>
          {stated.length === 0 ? (
            <span className="muted small">Declares nothing</span>
          ) : (
            <ul className={styles.bullets}>
              {stated.map((permission) => (
                <li key={permission}>{permissionLabel(permission)}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  )
}
