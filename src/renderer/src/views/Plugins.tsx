import { useEffect, useState } from 'react'
import { CheckIcon, FileUpIcon, FolderUpIcon, PlayIcon, PuzzleIcon, RefreshCwIcon, TriangleAlertIcon, XIcon } from 'lucide-react'
import { CHECK_STEP_LABELS, EXTENSION_POINTS, PERMISSIONS, type InstallPreview, type InstallResult, type PluginInfo, type PluginStatus } from '../../../shared/plugins'
import { HelpLink } from '../components/HelpLink'
import { InstallPluginDialog } from '../components/InstallPluginDialog'
import { Modal } from '../components/Modal'
import { SettingRow, SettingsSection, SettingsSwitch } from '../components/SettingsFields'
import { Alert, AlertDescription } from '../components/shadcn/alert'
import { Button } from '../components/shadcn/button'
import { Spinner } from '../components/shadcn/spinner'
import styles from '../css/Plugins.module.css'
import { useRun } from '../hooks'
import { refreshPluginInfos, usePlugins } from '../plugins/info'
import { useRunMenuItem } from '../plugins/menuItems'
import { isMac } from '../platform'
import { acceleratorLabel } from '../../../shared/shortcuts'
import { errorMessage, type Notify } from '../util'

const STATUS: Record<PluginStatus, { label: string; style: string }> = {
  ok: { label: 'Working', style: styles.statusOk },
  checking: { label: 'Checking…', style: styles.statusChecking },
  failed: { label: 'Turned off: failed its check', style: styles.statusFailed },
  disabled: { label: 'Off', style: styles.statusDisabled },
  waiting: { label: 'Waiting for another plug-in', style: styles.statusChecking },
  unconfirmed: { label: 'Needs your agreement', style: styles.statusFailed }
}

const nameOf = (plugins: readonly PluginInfo[], id: string): string => plugins.find((p) => p.id === id)?.name ?? id

const checkTime = (at: number): string => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** What an install or update came to, in words for the user. */
export function installMessage(result: InstallResult): { ok: boolean; text: string; detail?: string } {
  const what = `${result.name} ${result.version}`
  if (result.ok) {
    return { ok: true, text: result.updated ? `${result.name} was updated from ${result.previousVersion ?? 'an earlier version'} to ${result.version}.` : `${what} was installed and passed its checks.` }
  }
  if (result.updated) {
    return {
      ok: false,
      text: `The update of ${result.name} to ${result.version} failed its checks and was rolled back${result.previousVersion ? `: ${result.previousVersion} is still installed` : ''}.`,
      detail: result.error
    }
  }
  return { ok: false, text: `${what} was installed but is turned off because it failed its checks.`, detail: result.error }
}

/** Settings of what the user installed: every plug-in with what it hooks into, its switch and its last check. */
export function Plugins({ notify }: { notify: Notify }) {
  const plugins = usePlugins()
  const run = useRun(notify)
  const [installing, setInstalling] = useState(false)
  const [preview, setPreview] = useState<InstallPreview | null>(null)
  const [result, setResult] = useState<InstallResult | null>(null)
  const [uninstalling, setUninstalling] = useState<PluginInfo | null>(null)

  useEffect(() => {
    refreshPluginInfos().catch((e) => notify(errorMessage(e), 'error'))
  }, [notify])

  const install = (folder: boolean): void => {
    setInstalling(true)
    void run(async () => {
      const staged = await (folder ? window.api.pluginStageFolder() : window.api.pluginStage())
      if (staged) setPreview(staged)
    }).finally(() => setInstalling(false))
  }
  const message = result && installMessage(result)

  return (
    <div className={styles.root}>
      <div className={styles.toolbar}>
        <div className={styles.headerActions}>
          <Button variant="outline" size="sm" disabled={installing} onClick={() => install(false)}>
            <FileUpIcon /> Install from file…
          </Button>
          <Button variant="outline" size="sm" disabled={installing} onClick={() => install(true)}>
            <FolderUpIcon /> Install from folder…
          </Button>
        </div>
        <HelpLink to="plugins" label="About plug-ins" />
      </div>

      {result && message && (
        <Alert variant={message.ok ? 'default' : 'destructive'} className={styles.result}>
          {message.ok ? <CheckIcon /> : <TriangleAlertIcon />}
          <AlertDescription className={styles.resultText}>
            <p>{message.text}</p>
            {message.detail && <p className="muted small">{message.detail}</p>}
            <Button size="sm" variant="ghost" onClick={() => setResult(null)}>
              Dismiss
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {plugins.length === 0 ? (
        <section className={`panel ${styles.empty}`}>
          <PuzzleIcon className={styles.emptyIcon} />
          <h2>No plug-ins installed</h2>
          <p className="muted">
            A plug-in is a file (.bsplugin) or a folder that adds pages, buttons, card tools, import and export formats
            or study features. Install one with the buttons above; BrainSpace checks it before it is turned on.
          </p>
        </section>
      ) : (
        <div className={styles.list}>
          {plugins.map((plugin) => (
            <PluginRow
              key={plugin.id}
              plugin={plugin}
              plugins={plugins}
              notify={notify}
              onReview={() => void run(async () => setPreview(await window.api.pluginReview(plugin.id)))}
              onUninstall={() => setUninstalling(plugin)}
            />
          ))}
        </div>
      )}

      <DeveloperMode notify={notify} />

      {preview && (
        <InstallPluginDialog preview={preview} notify={notify} onInstalled={setResult} onClose={() => setPreview(null)} />
      )}
      {uninstalling && <UninstallDialog plugin={uninstalling} plugins={plugins} notify={notify} onClose={() => setUninstalling(null)} />}
    </div>
  )
}

function DeveloperMode({ notify }: { notify: Notify }) {
  const [on, setOn] = useState(false)
  const run = useRun(notify)

  useEffect(() => {
    window.api.pluginDeveloperMode?.().then(setOn).catch((e) => notify(errorMessage(e), 'error'))
  }, [notify])

  const change = (next: boolean): void => {
    setOn(next)
    void run(() =>
      window.api.pluginSetDeveloperMode(next).catch((e) => {
        setOn(!next)
        throw e
      })
    )
  }

  return (
    <SettingsSection title="For plug-in authors">
      <SettingRow
        label="Developer mode"
        description="Runs plug-ins that were copied in or changed outside BrainSpace without asking you; when you turn it off, those you have not agreed to stop until you do."
      >
        <SettingsSwitch checked={on} onCheckedChange={change} />
      </SettingRow>
    </SettingsSection>
  )
}

function PluginRow({ plugin, plugins, notify, onReview, onUninstall }: { plugin: PluginInfo; plugins: readonly PluginInfo[]; notify: Notify; onReview: () => void; onUninstall: () => void }) {
  const run = useRun(notify)
  const runItem = useRunMenuItem()
  const status = STATUS[plugin.status]
  const { check } = plugin
  return (
    <section className={`panel ${styles.plugin} ${plugin.enabled ? '' : styles.pluginOff}`} aria-label={plugin.name}>
      <div className={styles.head}>
        <div className={styles.identity}>
          <span className={styles.icon}>{plugin.icon ? <img src={plugin.icon} alt="" /> : <PuzzleIcon />}</span>
          <div className={styles.title}>
            <h2 className={styles.name}>
              {plugin.name} <span className={styles.version}>{plugin.version}</span>
            </h2>
            {plugin.author && <span className={styles.author}>by {plugin.author}</span>}
          </div>
        </div>
        <div className={styles.controls}>
          <span className={`${styles.status} ${status.style}`}>
            {plugin.status === 'checking' ? <Spinner /> : plugin.status === 'failed' || plugin.status === 'unconfirmed' ? <TriangleAlertIcon /> : plugin.status === 'ok' ? <CheckIcon /> : null}
            {status.label}
          </span>
          <label className="switch">
            <input
              type="checkbox"
              role="switch"
              aria-label={`Turn ${plugin.name} ${plugin.enabled ? 'off' : 'on'}`}
              checked={plugin.enabled}
              disabled={plugin.status === 'checking'}
              onChange={(e) => void run(() => window.api.pluginSetEnabled(plugin.id, e.target.checked))}
            />
            <span className="switch-track" />
          </label>
        </div>
      </div>

      {plugin.description && <p className={styles.description}>{plugin.description}</p>}

      {plugin.status === 'unconfirmed' && (
        <p className={styles.description}>It was copied in or changed outside BrainSpace. It does not run until you agree.</p>
      )}

      {(plugin.requires.length > 0 || plugin.neededBy.length > 0) && (
        <div className={`muted small ${styles.relations}`}>
          {plugin.requires.length > 0 && (
            <p>
              Needs: {plugin.requires.map((id) => `${nameOf(plugins, id)}${plugin.waitingFor.includes(id) ? ' (waiting)' : ''}`).join(', ')}
            </p>
          )}
          {plugin.waitingReason && <p>{plugin.waitingReason}</p>}
          {plugin.neededBy.length > 0 && <p>Needed by: {plugin.neededBy.map((id) => nameOf(plugins, id)).join(', ')}</p>}
        </div>
      )}

      <div className={styles.facts}>
        <div>
          <h3 className={styles.factTitle}>Hooks into</h3>
          {plugin.extends.length === 0 ? (
            <span className="muted small">Nothing</span>
          ) : (
            <ul className={styles.bullets}>
              {plugin.extends.map((point) => (
                <li key={point}>{EXTENSION_POINTS[point] ?? point}</li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <h3 className={styles.factTitle}>What it says it does</h3>
          <p className={`muted small ${styles.note}`}>Declared by the plug-in; BrainSpace does not check or limit it.</p>
          {plugin.permissions.length === 0 ? (
            <span className="muted small">Declares nothing (not checked)</span>
          ) : (
            <ul className={styles.bullets}>
              {plugin.permissions.map((permission) => (
                <li key={permission}>{PERMISSIONS[permission] ?? permission}</li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {plugin.menuItems.length > 0 && (
        <div className={styles.menuItems}>
          <h3 className={styles.factTitle}>Menu items</h3>
          <ul className={styles.items}>
            {plugin.menuItems.map((item) => (
              <li key={item.id} className={styles.item}>
                <span>{item.label}</span>
                {item.shortcut && <kbd>{acceleratorLabel(item.shortcut, isMac)}</kbd>}
                <Button variant="outline" size="sm" disabled={plugin.status !== 'ok'} onClick={() => runItem(plugin.id, item.id)}>
                  <PlayIcon /> Run
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className={styles.check}>
        <div className={styles.checkHead}>
          <h3 className={styles.factTitle}>Last check</h3>
          {check && <span className="muted small">{checkTime(check.at)}</span>}
        </div>
        <p className={`muted small ${styles.note}`}>The checks find plug-ins that crash or break the app, not harmful ones.</p>
        {!check ? (
          <span className="muted small">{plugin.status === 'checking' ? 'Being checked…' : 'Not checked yet'}</span>
        ) : (
          <>
            <ul className={styles.steps}>
              {check.steps.map((step) => (
                <li key={step.name} className={`${styles.step} ${step.ok ? styles.stepOk : styles.stepFailed}`}>
                  {step.ok ? <CheckIcon aria-label="Passed" /> : <XIcon aria-label="Failed" />}
                  <span>{CHECK_STEP_LABELS[step.name]}</span>
                  <span className={styles.ms}>{step.ms} ms</span>
                  {step.error && <p className={styles.error}>{step.error}</p>}
                </li>
              ))}
            </ul>
            {check.error && !check.steps.some((s) => s.error === check.error) && (
              <p className={styles.error}>
                {check.error}
              </p>
            )}
          </>
        )}
      </div>

      {plugin.runtimeErrors.length > 0 && (
        <div className={styles.runtime}>
          <h3 className={styles.factTitle}>Errors while it ran</h3>
          {plugin.runtimeErrors.map((error, i) => (
            <p key={i} className={styles.error}>
              {error}
            </p>
          ))}
        </div>
      )}

      <div className={styles.actions}>
        {plugin.status === 'unconfirmed' && (
          <Button size="sm" onClick={onReview}>
            Review…
          </Button>
        )}
        <Button variant="outline" size="sm" disabled={plugin.status === 'checking'} onClick={() => void run(() => window.api.pluginReload(plugin.id))}>
          <RefreshCwIcon /> Reload
        </Button>
        <Button variant="outline" size="sm" onClick={onUninstall}>
          Uninstall…
        </Button>
      </div>
    </section>
  )
}

function UninstallDialog({ plugin, plugins, notify, onClose }: { plugin: PluginInfo; plugins: readonly PluginInfo[]; notify: Notify; onClose: () => void }) {
  const [removeData, setRemoveData] = useState(false)
  const [busy, setBusy] = useState(false)
  const run = useRun(notify)
  const stopping = plugin.neededBy.filter((id) => plugins.find((p) => p.id === id)?.enabled).map((id) => nameOf(plugins, id))
  const uninstall = (): void => {
    setBusy(true)
    void run(async () => {
      await window.api.pluginUninstall(plugin.id, removeData)
      notify(`${plugin.name} was uninstalled`)
      onClose()
    }).finally(() => setBusy(false))
  }
  return (
    <Modal
      title={`Uninstall ${plugin.name}?`}
      onClose={onClose}
      footer={
        <>
          <span className="spacer" />
          <button onClick={onClose}>Cancel</button>
          <button className="danger-solid" disabled={busy} onClick={uninstall}>
            Uninstall
          </button>
        </>
      }
    >
      <p className={styles.confirmText}>
        {plugin.name} and its parts of the app go away. Your decks and cards stay as they are.
      </p>
      {stopping.length > 0 && (
        <p className={styles.confirmText}>
          {stopping.join(', ')} {stopping.length === 1 ? 'needs' : 'need'} it and will stop.
        </p>
      )}
      <label className={styles.dataOption}>
        <input type="checkbox" checked={removeData} onChange={(e) => setRemoveData(e.target.checked)} />
        <span>
          Also delete its data (its settings and files)
          <span className="muted small"> · Without this, they are kept in case you install it again.</span>
        </span>
      </label>
    </Modal>
  )
}
