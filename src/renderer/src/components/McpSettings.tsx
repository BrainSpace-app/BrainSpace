import { useEffect, useState } from 'react'
import { MCP_TOOLS, type McpStatus } from '../../../shared/mcpTools'
import { useRun } from '../hooks'
import type { Notify } from '../util'
import { Segmented, SettingRow } from './ui'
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
  const state = status.error ? 'error' : status.running ? 'on' : 'off'

  return (
    <section className="panel settings">
      <h2>
        MCP server <HelpLink to="ai#mcp-server" label="About the MCP server" />
      </h2>
      <p className="muted small mcp-intro">
        Lets AI assistants such as Claude use BrainSpace through the Model Context Protocol: create cards from your
        notes, look things up, or quiz you. It only listens on this computer, while BrainSpace is open, and every
        request needs the token below.
      </p>

      <SettingRow label="Server">
        <label className="switch">
          <input
            type="checkbox"
            checked={status.enabled}
            onChange={(e) => void run(async () => update(await window.api.mcpConfigure({ enabled: e.target.checked })))}
          />
          <span className="switch-track" />
          {status.enabled ? 'On' : 'Off'}
        </label>
        <span className={`mcp-state ${state}`}>
          {status.error ?? (status.running ? 'Running' : 'Not running')}
        </span>
      </SettingRow>

      {status.enabled && (
        <>
          <SettingRow label="Address">
            <code className="selectable mcp-value">{status.url}</code>
            <button className="small-button" onClick={() => copy(status.url, 'Address')}>
              Copy
            </button>
          </SettingRow>
          <SettingRow label="Port">
            <input
              className="mcp-port"
              type="number"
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
            <code className="selectable mcp-value">{showToken ? status.token : '•'.repeat(24)}</code>
            <button className="small-button" onClick={() => setShowToken(!showToken)}>
              {showToken ? 'Hide' : 'Show'}
            </button>
            <button className="small-button" onClick={() => copy(status.token, 'Token')}>
              Copy
            </button>
            <button
              className="small-button"
              title="Clients set up with the old token stop working"
              onClick={() =>
                void run(async () => {
                  update(await window.api.mcpNewToken())
                  notify('New token: update it in your clients')
                })
              }
            >
              New token
            </button>
          </SettingRow>

          <div className="mcp-setup">
            <Segmented
              value={client}
              options={[
                ['claude-code', 'Claude Code'],
                ['claude-desktop', 'Claude Desktop'],
                ['other', 'Cursor & others']
              ]}
              onChange={setClient}
            />
            <p className="muted small">{hint}</p>
            <div className="mcp-code">
              <pre className="selectable">{code}</pre>
              <button className="small-button" onClick={() => copy(code, 'Setup')}>
                Copy
              </button>
            </div>
            <p className="muted small">The setup contains your token: keep it to yourself.</p>
          </div>
        </>
      )}

      <details className="mcp-tools">
        <summary>{MCP_TOOLS.length} tools for assistants</summary>
        <ul>
          {MCP_TOOLS.map((t) => (
            <li key={t.name}>
              <code>{t.name}</code>
              <span className="muted">{t.description}</span>
            </li>
          ))}
        </ul>
      </details>
    </section>
  )
}
