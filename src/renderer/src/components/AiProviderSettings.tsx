import { useEffect, useId, useState, type ReactNode } from 'react'
import { Asterisk, Box, Check, Plus, RefreshCw, Terminal, Trash2 } from 'lucide-react'
import type { ChatModel } from '../../../shared/chat'
import { defaultModelFor, providerKind, runtimeFor, providerName, type AiChange, type AiSettings, type ApiProvider, type RuntimeStatus } from '../../../shared/ai'
import { configureAi, useAiSettings } from '../settings'
import { useRun } from '../hooks'
import type { Notify } from '../util'
import { Button } from './shadcn/button'
import { Modal } from './Modal'
import { AddProviderDialog } from './AddProviderDialog'
import styles from '../css/AiProviderSettings.module.css'

type Health = 'ready' | 'problem' | 'checking' | 'off'

function Mark({ id, large }: { id: string; large?: boolean }) {
  const Icon = id === 'codex' ? Terminal : id === 'claude' ? Asterisk : Box
  return <span className={large ? `${styles.mark} ${styles.markLarge}` : styles.mark}><Icon aria-hidden="true" /></span>
}

function Toggle({ label, on, disabled, change }: { label: string; on: boolean; disabled: boolean; change: (on: boolean) => void }) {
  return <label className="switch">
    <input type="checkbox" role="switch" aria-label={label} checked={on} disabled={disabled} onChange={(e) => change(e.target.checked)} />
    <span className="switch-track" />
  </label>
}

function Field({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return <label className={styles.field}><span className={styles.label}>{title}{hint && <small>{hint}</small>}</span>{children}</label>
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className={styles.section}><h3>{title}</h3><div className={styles.group}>{children}</div></section>
}

function healthOf(status: RuntimeStatus | undefined, api: ApiProvider | undefined, on: boolean): Health {
  if (!on) return 'off'
  if (api) return 'ready'
  if (!status) return 'checking'
  return status.version && !/required|unavailable|not found/i.test(status.status) ? 'ready' : 'problem'
}

type Save = (change: AiChange) => Promise<AiSettings>

function ProviderForm({ ai, id, status, save, done, notify }: {
  ai: AiSettings; id: string; status?: RuntimeStatus; save: Save; done: (selected?: string) => void; notify: Notify
}) {
  const kind = providerKind(ai, id)
  const runtime = runtimeFor(ai, id)
  const api = ai.providers.find((p) => p.id === id)
  const initial = {
    name: providerName(ai, id),
    model: defaultModelFor(ai, id) ?? '',
    binary: id === 'claude' ? status?.binary ?? '' : runtime?.binary ?? '',
    home: runtime?.home ?? ''
  }
  const [name, setName] = useState(initial.name)
  const [model, setModel] = useState(initial.model)
  const [models, setModels] = useState<ChatModel[]>([])
  const listId = useId()
  useEffect(() => {
    if (kind === 'api') return
    let live = true
    void window.api.chatModels(id).then((items) => {
      if (live) setModels(items.filter((m) => m.value !== 'default'))
    }).catch(() => {})
    return () => { live = false }
  }, [id, kind, runtime?.home, runtime?.binary, status?.binary])
  const [key, setKey] = useState('')
  const [binary, setBinary] = useState(initial.binary)
  const [home, setHome] = useState(initial.home)
  const run = useRun(notify)
  const [saving, setSaving] = useState(false)
  const dirty = name !== initial.name || model.trim() !== initial.model || binary !== initial.binary || home !== initial.home || key !== ''
  const removable = id !== 'claude' && id !== 'codex'
  const saveForm = async () => {
    setSaving(true)
    try {
      if (!api && model.trim() !== initial.model) await save({ provider: id, defaultModel: model })
      if (api && (model !== api.model || key)) await save({ edit: id, model, ...(key && { apiKey: key }) })
      if (!api && id !== 'claude' && (binary !== initial.binary || home !== initial.home)) await save({ id, runtime: { binary, home } })
      if (id === 'claude' && binary !== status?.binary) await window.api.chatSetClaudePath(binary.trim() || null)
      if (name !== initial.name) await save({ rename: id, name })
      setKey('')
      notify('Provider settings saved')
      done()
    } finally { setSaving(false) }
  }
  const [removing, setRemoving] = useState(false)
  const remove = () => void run(async () => done((await save({ remove: id })).active))
  return <form className={styles.form} onSubmit={(e) => { e.preventDefault(); void run(saveForm) }}>
    <fieldset className={styles.fields} disabled={saving}>
      <Section title="General">
        <Field title="Display name" hint="Shown in the assistant's model picker.">
          <input required value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field title="Default model" hint={api ? 'The model ID served by this endpoint.' : 'Pick a model or type its ID. Leave blank for the CLI default.'}>
          <input required={!!api} value={model} list={models.length ? listId : undefined} placeholder={api ? 'Model ID' : 'CLI default'} onChange={(e) => setModel(e.target.value)} />
        </Field>
        <datalist id={listId}>{models.map((m) => <option key={m.value} value={m.value}>{m.displayName}</option>)}</datalist>
      </Section>
      {api ? <Section title="Connection">
        <Field title="API base URL" hint="To use another endpoint, add a new provider.">
          <input type="url" value={api.baseUrl} readOnly />
        </Field>
        <Field title="API key" hint="Optional. Saved in your local database and its backups.">
          <input type="password" autoComplete="new-password" placeholder="Unchanged" value={key} onChange={(e) => setKey(e.target.value)} />
        </Field>
      </Section> : <Section title="Runtime">
        <Field title="Binary path" hint="Leave blank to find the installed CLI.">
          <input value={binary} placeholder={kind} spellCheck={false} onChange={(e) => setBinary(e.target.value)} />
        </Field>
        {id !== 'claude' && <Field title={kind === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR'} hint="The configuration folder that holds your sign-in.">
          <input value={home} placeholder={kind === 'codex' ? '~/.codex' : '~/.claude'} spellCheck={false} onChange={(e) => setHome(e.target.value)} />
        </Field>}
      </Section>}
      <footer className={styles.actions}>
        {removable && <Button type="button" variant="ghost" className={styles.remove} onClick={() => setRemoving(true)}><Trash2 /> Remove provider</Button>}
        <span className={styles.spacer} />
        {dirty && <Button type="button" variant="ghost" onClick={() => {
          setName(initial.name); setModel(initial.model); setBinary(initial.binary); setHome(initial.home); setKey('')
        }}>Discard</Button>}
        <Button type="submit" disabled={!dirty}>{saving ? 'Saving…' : 'Save changes'}</Button>
      </footer>
    </fieldset>
    {removing && <Modal title={`Remove “${initial.name}”?`} onClose={() => setRemoving(false)} footer={<>
      <span className="spacer" />
      <Button type="button" variant="outline" onClick={() => setRemoving(false)}>Cancel</Button>
      <Button type="button" variant="destructive" autoFocus onClick={remove}>Remove</Button>
    </>}>
      <p className="dialog-text">{api ? 'Its settings and API key are deleted.' : 'Its settings are deleted. Your CLI sign-in stays as it is.'}</p>
    </Modal>}
  </form>
}

export function AiProviderSettings({ notify }: { notify: Notify }) {
  const ai = useAiSettings()
  const [selected, setSelected] = useState(ai.active)
  const [adding, setAdding] = useState(false)
  const [revision, refresh] = useState(0)
  const [statuses, setStatuses] = useState<Record<string, RuntimeStatus>>({})
  const [busy, setBusy] = useState(false)
  const run = useRun(notify)
  useEffect(() => {
    if (!ai.enabled) return
    let live = true
    for (const id of ['codex', 'claude', ...(ai.instances ?? []).map((p) => p.id)]) {
      void window.api.aiRuntimeStatus(id).then((result) => {
        if (live) setStatuses((prev) => ({ ...prev, [id]: result }))
      }).catch(() => {
        if (live) setStatuses((prev) => ({ ...prev, [id]: { binary: '', version: null, status: 'Status unavailable' } }))
      })
    }
    return () => { live = false }
  }, [ai.enabled, ai.instances, revision])
  const change = (value: AiChange) => {
    setBusy(true)
    void run(() => configureAi(value)).finally(() => setBusy(false))
  }
  const providers = ['codex', 'claude', ...(ai.instances ?? []).map((p) => p.id), ...ai.providers.map((p) => p.id)]
  const apiOf = (id: string) => ai.providers.find((p) => p.id === id)
  const isOn = (id: string) => !ai.disabled?.includes(id)
  const summary = (id: string) => apiOf(id)?.model ?? statuses[id]?.status ?? 'Checking CLI…'
  const current = apiOf(selected)
  const status = statuses[selected]
  const health = healthOf(status, current, isOn(selected))
  return <section className={styles.root} aria-label="AI providers">
    <header className={styles.global}>
      <div><h2>AI features</h2><p>Chat with the assistant, generate cards and get explanations.</p></div>
      <Toggle label="AI features" on={ai.enabled} disabled={busy} change={(enabled) => change({ enabled })} />
    </header>
    {ai.enabled && <div className={styles.manager}>
      <nav className={styles.sidebar} aria-label="Providers">
        <ul>{providers.map((id) => <li key={id}>
          <button type="button" className={styles.item} aria-current={selected === id ? 'true' : undefined} onClick={() => setSelected(id)}>
            <Mark id={providerKind(ai, id)} />
            <span className={styles.itemText}><strong>{providerName(ai, id)}</strong><small>{isOn(id) ? summary(id) : 'Turned off'}</small></span>
            {ai.active === id ? <span className={styles.badge}>In use</span> : <span className={styles.dot} data-health={healthOf(statuses[id], apiOf(id), isOn(id))} />}
          </button>
        </li>)}</ul>
        <Button variant="ghost" className={styles.add} onClick={() => setAdding(true)}><Plus /> Add provider</Button>
      </nav>
      <div className={styles.detail}>
        <header className={styles.heading}>
          <Mark id={providerKind(ai, selected)} large />
          <div className={styles.title}>
            <h2>{providerName(ai, selected)}</h2>
            <p><span className={styles.dot} data-health={health} />
              {health === 'off' ? 'Turned off' : current ? current.baseUrl : summary(selected)}
              {status?.version && <code>v{status.version}</code>}</p>
          </div>
          {!current && <Button variant="ghost" size="icon-sm" aria-label="Check status again" title="Check status again" onClick={() => refresh((n) => n + 1)}><RefreshCw /></Button>}
          {ai.active === selected
            ? <span className={styles.inUse}><Check /> In use</span>
            : <Button size="sm" disabled={busy || !isOn(selected)} onClick={() => change({ active: selected })}>Use this provider</Button>}
        </header>
        <div className={styles.enable}>
          <span className={styles.label}>Available in the assistant<small>When off, the assistant does not offer this provider.</small></span>
          <Toggle label={'Enable ' + providerName(ai, selected)} disabled={busy} on={isOn(selected)} change={(on) => change({ toggle: selected, on })} />
        </div>
        {(current || status) && <ProviderForm key={selected + (status?.binary ?? '')} id={selected} ai={ai} status={status} save={configureAi} notify={notify} done={(id) => { if (id) setSelected(id); refresh((n) => n + 1) }} />}
      </div>
    </div>}
    {adding && ai.enabled && <AddProviderDialog notify={notify} close={() => setAdding(false)} added={(id) => { setSelected(id); setAdding(false) }} />}
  </section>
}
