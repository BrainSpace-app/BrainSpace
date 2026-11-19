import { useState } from 'react'
import { Asterisk, Box, Cable, Terminal } from 'lucide-react'
import { configureAi } from '../settings'
import { useRun } from '../hooks'
import type { Notify } from '../util'
import { Modal } from './Modal'
import { Button } from './shadcn/button'
import styles from '../css/AiProviderSettings.module.css'

const choices = [
  { kind: 'codex', name: 'Codex', description: 'ChatGPT subscription', Icon: Terminal },
  { kind: 'claude', name: 'Claude', description: 'Claude Code subscription', Icon: Asterisk },
  { kind: 'ollama', name: 'Ollama', description: 'Local models', Icon: Box },
  { kind: 'api', name: 'OpenAI-compatible API', description: 'Custom endpoint', Icon: Cable }
] as const

export function AddProviderDialog({ close, added, notify }: { close: () => void; added: (id: string) => void; notify: Notify }) {
  const [kind, setKind] = useState<(typeof choices)[number]['kind']>('codex')
  const [setup, setSetup] = useState(false)
  const [name, setName] = useState('Codex')
  const [binary, setBinary] = useState('')
  const [home, setHome] = useState('')
  const [url, setUrl] = useState('')
  const [model, setModel] = useState('')
  const [key, setKey] = useState('')
  const [saving, setSaving] = useState(false)
  const run = useRun(notify)
  const cli = kind === 'codex' || kind === 'claude'
  const add = () => {
    setSaving(true)
    void run(async () => {
      const result = await configureAi(cli
        ? { addInstance: { kind, name, binary, home }, defaultModel: model }
        : { add: { name, baseUrl: url, model }, apiKey: key })
      added(result.active)
    }).finally(() => setSaving(false))
  }
  return <Modal title="Add provider" onClose={() => { if (!saving) close() }} footer={<>
    <Button variant="outline" disabled={saving} onClick={() => setup ? setSetup(false) : close()}>{setup ? 'Back' : 'Cancel'}</Button>
    {setup ? <Button type="submit" form="add-provider" disabled={saving}>{saving ? 'Adding…' : 'Add instance'}</Button> :
      <Button onClick={() => setSetup(true)}>Next</Button>}
  </>}>
    {setup ? <form id="add-provider" className={styles.setup} onSubmit={(e) => { e.preventDefault(); add() }}>
      <label>Display name<input required autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label>Default model<input required={!cli} value={model} placeholder={cli ? 'Use CLI default' : 'Model ID'} onChange={(e) => setModel(e.target.value)} /></label>
      {cli ? <>
        <label>Binary path<input value={binary} placeholder={kind} onChange={(e) => setBinary(e.target.value)} /></label>
        <label>{kind === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR'} path<input value={home} placeholder={kind === 'codex' ? '~/.codex' : '~/.claude'} onChange={(e) => setHome(e.target.value)} /></label>
        <p className="muted small">Leave the paths blank to use your existing CLI sign-in. Choose a different configuration directory for another account.</p>
      </> : <>
        <label>API base URL<input type="url" required value={url} placeholder="https://api.example.com/v1" onChange={(e) => setUrl(e.target.value)} /></label>
        <label>API key (optional)<input type="password" autoComplete="new-password" value={key} onChange={(e) => setKey(e.target.value)} /></label>
        <p className="muted small">API keys are saved in the local database and its backups.</p>
      </>}
    </form> : <>
      <p className="muted">Add an account or configure a provider on this computer.</p>
      <div className={styles.choices} role="group" aria-label="Provider type">{choices.map(({ kind: next, name: title, description, Icon }) =>
        <Button key={next} variant="outline" className={styles.choice} aria-pressed={kind === next} onClick={() => {
          if (kind === next) return
          setKind(next); setName(title); setUrl(next === 'ollama' ? 'http://localhost:11434/v1' : '')
          setBinary(''); setHome(''); setModel(''); setKey('')
        }}><Icon /><span>{title}<small>{description}</small></span></Button>
      )}</div>
    </>}
  </Modal>
}
