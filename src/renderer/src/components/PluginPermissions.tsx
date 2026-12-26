import { isEnforcedPermission, PERMISSIONS, type Permission } from '../../../shared/plugins'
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

  return (
    <>
      <div>
        <h4 className={styles.factTitle}>May do in BrainSpace</h4>
        {fullAccess && <p className={styles.line}>Full access to the decks, cards and notes in BrainSpace.</p>}
        {limitsScript && (
          <p className={`muted small ${styles.note}`}>
            {hasUi
              ? 'Its window part is not limited yet. These permissions apply to its script only:'
              : 'BrainSpace refuses other calls of its script. The plug-in is still a program and could read BrainSpace’s files directly.'}
          </p>
        )}
        {limitsScript && enforced.length > 0 && (
          <ul className={styles.bullets}>
            {enforced.map((permission) => (
              <li key={permission}>{PERMISSIONS[permission]}</li>
            ))}
          </ul>
        )}
        {!fullAccess && enforced.length === 0 && <span className="muted small">Nothing</span>}
      </div>
      <div>
        <h4 className={styles.factTitle}>Says it also</h4>
        <p className={`muted small ${styles.note}`}>Declared by the plug-in; BrainSpace does not check or limit it.</p>
        {stated.length === 0 ? (
          <span className="muted small">Declares nothing</span>
        ) : (
          <ul className={styles.bullets}>
            {stated.map((permission) => (
              <li key={permission}>{PERMISSIONS[permission]}</li>
            ))}
          </ul>
        )}
      </div>
    </>
  )
}
