import styles from '../css/SettingsFields.module.css'
import { Input } from './shadcn/input'
import { Button } from './shadcn/button'
import { useEffect, useState } from 'react'
import type { ClaudeStatus } from '../../../shared/chat'
import { useRun } from '../hooks'
import type { Notify } from '../util'
import { SettingRow, SettingsSection, SettingsDetails } from './SettingsFields'

const INSTALL = 'curl -fsSL https://claude.ai/install.sh | bash'
const DOCS = 'https://code.claude.com/docs/en/setup'

/** The Settings section for the study assistant: which Claude Code it uses, and what that means for privacy. */
export function AssistantSettings({ notify }: { notify: Notify }) {
  const [status, setStatus] = useState<ClaudeStatus | null>(null)
  const [path, setPath] = useState('')
  const run = useRun(notify)

  const update = (next: ClaudeStatus): void => {
    setStatus(next)
    setPath(next.override ?? '')
  }
  useEffect(() => {
    void run(async () => update(await window.api.chatClaudeStatus()))
  }, [run])

  return (
    <SettingsSection title="Study assistant">
      <p className={styles.description}>
        The Assistant uses Claude Code, installed on this computer and signed in with your own Claude subscription.
        BrainSpace never asks for or stores a password, API key or token, and never installs or updates Claude Code.
      </p>

      <SettingRow label="Claude Code">
        {status === null ? (
          <span className={styles.description}>Looking for it…</span>
        ) : status.found && !status.error ? (
          <span>
            Version {status.version} <span className={styles.description}>· {status.path}</span>
          </span>
        ) : (
          <span className={styles.error}>{status.error ?? 'Not found'}</span>
        )}
      </SettingRow>

      {status && !status.found && (
        <div className={styles.setup}>
          <p className={styles.description}>To use the Assistant, install Claude Code in a terminal, then run <code>claude</code> once and sign in:</p>
          <pre className={styles.code}>
            <code>{INSTALL}</code>
          </pre>
          <p className={styles.description}>
            Other ways to install it:{' '}
            <a
              href={DOCS}
              onClick={(e) => {
                e.preventDefault()
                void window.api.openExternal(DOCS)
              }}
            >
              Claude Code setup
            </a>
            . If it is installed somewhere BrainSpace does not look, enter its path below.
          </p>
        </div>
      )}

      <SettingRow label="Path">
        <form
          className={styles.actions}
          onSubmit={(e) => {
            e.preventDefault()
            void run(async () => update(await window.api.chatSetClaudePath(path.trim() || null)))
          }}
        >
          <Input value={path} placeholder={status?.path ?? '/usr/local/bin/claude'} onChange={(e) => setPath(e.target.value)} aria-label="Path to claude" />
          <Button variant="outline" size="sm" type="submit">Use this path</Button>
          {status?.override && (
            <Button variant="outline" size="sm" type="button" onClick={() => void run(async () => update(await window.api.chatSetClaudePath(null)))}>
              Find automatically
            </Button>
          )}
        </form>
      </SettingRow>

      <SettingsDetails title="Privacy and permissions">
      <p className={styles.description}>
        Your messages, and the decks and cards Claude looks at to answer them, are sent to Anthropic, and your
        subscription's usage limits apply. Claude can read your decks and cards and add new cards; editing, moving,
        pausing or deleting cards or decks, changing deck options and recording study ratings each wait for your
        approval. It has no access to your files, the terminal or the web. Conversations are kept in BrainSpace's
        database on this computer; delete one from its ⋯ menu in the Assistant.
      </p>
      </SettingsDetails>
    </SettingsSection>
  )
}
