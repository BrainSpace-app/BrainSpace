import { Badge } from './shadcn/badge'
import styles from '../css/SettingsFields.module.css'
import { Input } from './shadcn/input'
import { Button } from './shadcn/button'
import { useEffect, useState } from 'react'
import { MCP_TOOLS, type McpStatus } from '../../../shared/mcpTools'
import { useRun } from '../hooks'
import type { Notify } from '../util'
import { SettingsChoices, SettingRow, SettingsSection, SettingsSwitch, SettingsDetails } from './SettingsFields'
import { HelpLink } from './HelpLink'

type Client = 'claude-code' | 'claude-desktop' | 'other'

/** How each client connects; Claude Desktop needs the mcp-remote bridge for a local HTTP server. */
function setup(client: Client, url: string, token: string): { hint: string; code: string } {
  const header = `Authorization: Bearer ${token}`
  if (client === 'claude-code')
    return {
      hint: 'Run this once in a terminal:',
      code: `claude mcp add --transport http brainspace ${url} --header "${header}"`
    }
  if (client === 'claude-desktop')
    return {
      hint: 'Add this to claude_desktop_config.json (Settings › Developer › Edit Config), then restart Claude:',
      code: JSON.stringify(
        { mcpServers: { brainspace: { command: 'npx', args: ['-y', 'mcp-remote', url, '--header', header] } } },
        null,
        2
      )
    }
  return {
    hint: 'For clients that connect by URL (e.g. Cursor in ~/.cursor/mcp.json):',
    code: JSON.stringify({ mcpServers: { brainspace: { url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2)
  }
}

/** The Settings section for BrainSpace's MCP server: switch it on, see how to connect, see the tools. */
export function McpSettings({ notify }: { notify: Notify }) {
  const [status, setStatus] = useState<McpStatus | null>(null)
  const [port, setPort] = useState('')
  const [showToken, setShowToken] = useState(false)
  const [client, setClient] = useState<Client>('claude-code')
  const run = useRun(notify)

  const update = (next: McpStatus): void => {
    setStatus(next)
    setPort(String(next.port))
  }

  useEffect(() => {
    void run(async () => update(await window.api.mcpStatus()))
  }, [run])

  const copy = (value: string, what: string): void =>
    void run(async () => {
      await window.api.copyText(value)
      notify(`${what} copied`)
    })

  if (!status) return null
  const { code, hint } = setup(client, status.url, status.token)

  return (
    <SettingsSection title="MCP server" actions={<HelpLink to="ai#mcp-server" label="About the MCP server" />}>
      <p className={styles.description}>
        Lets AI assistants such as Claude use BrainSpace through the Model Context Protocol: create cards from your
        notes, look things up, or quiz you. It only listens on this computer, while BrainSpace is open, and every
        request needs the token below.
      </p>

      <SettingRow label="Server">
        <SettingsSwitch checked={status.enabled}
          onCheckedChange={(enabled) => void run(async () => update(await window.api.mcpConfigure({ enabled })))} />
        <Badge variant={status.error ? 'destructive' : 'secondary'}>
          {status.error ?? (status.running ? 'Running' : 'Not running')}
        </Badge>
      </SettingRow>

      {status.enabled && (
        <>
          <SettingRow label="Address">
            <code className={styles.value}>{status.url}</code>
            <Button variant="outline" size="sm" onClick={() => copy(status.url, 'Address')}>
              Copy
            </Button>
          </SettingRow>
          <SettingRow label="Port">
            <Input
              className={styles.port}
              type="number"
              aria-label="MCP server port"
              min={1024}
              max={65535}
              value={port}
              onChange={(e) => setPort(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              onBlur={() => {
                if (Number(port) !== status.port) void run(async () => update(await window.api.mcpConfigure({ port: Number(port) })))
              }}
            />
          </SettingRow>
          <SettingRow label="Token">
            <code className={styles.value}>{showToken ? status.token : '•'.repeat(24)}</code>
            <Button variant="outline" size="sm" onClick={() => setShowToken(!showToken)}>
              {showToken ? 'Hide' : 'Show'}
            </Button>
            <Button variant="outline" size="sm" onClick={() => copy(status.token, 'Token')}>
              Copy
            </Button>
            <Button variant="outline" size="sm"
              title="Clients set up with the old token stop working"
              onClick={() =>
                void run(async () => {
                  update(await window.api.mcpNewToken())
                  notify('New token: update it in your clients')
                })
              }
            >
              New token
            </Button>
          </SettingRow>

          <div className={styles.setup}>
            <SettingsChoices
              label="MCP client"
              value={client}
              options={[
                ['claude-code', 'Claude Code'],
                ['claude-desktop', 'Claude Desktop'],
                ['other', 'Cursor & others']
              ]}
              onChange={setClient}
            />
            <p className={styles.description}>{hint}</p>
            <div className={styles.setup}>
              <pre className={styles.code}>{code}</pre>
              <Button variant="outline" size="sm" onClick={() => copy(code, 'Setup')}>
                Copy
              </Button>
            </div>
            <p className={styles.description}>The setup contains your token: keep it to yourself.</p>
          </div>
        </>
      )}

      <SettingsDetails title={`${MCP_TOOLS.length} tools for assistants`}>
        <div className={styles.tools}>
        <ul>
          {MCP_TOOLS.map((t) => (
            <li key={t.name}>
              <code>{t.name}</code>
              <span className={styles.description}>{t.description}</span>
            </li>
          ))}
        </ul>
        </div>
      </SettingsDetails>
    </SettingsSection>
  )
}
