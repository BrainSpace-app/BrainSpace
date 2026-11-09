import type { Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk/core'
import { mkdirSync } from 'node:fs'
import { DEFAULT_MODEL } from '../shared/chat'
import { chatEnv, classifyError, Inbox, type AgentSdk } from './chat'

// Short, separate questions to the learner's own Claude Code, for the voice quiz: like the study assistant it
// runs on their subscription, without an API key. One process stays open for a series of turns, so a turn does
// not wait for Claude Code to start; it has no tools, no settings and no saved session.

/** An image for Claude, as base64. */
export interface ClaudeImage {
  mediaType: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'
  data: string
}

export interface ClaudeTurnsDeps {
  loadSdk: () => Promise<AgentSdk>
  /** The installed Claude Code, as the study assistant finds it. */
  claude: () => Promise<{ found: boolean; path: string | null; error: string | null }>
  env: NodeJS.ProcessEnv
  /** An empty folder of BrainSpace's own, where Claude Code runs. */
  workDir: string
  /** How long a turn may take. */
  timeoutMs?: number
  /** After how long without a turn the process is let go. */
  idleMs?: number
}

/** What went wrong, in words for the learner. */
const MESSAGES: Record<string, string> = {
  missing_claude: 'Claude Code is not installed. Set it up in Settings › Study assistant.',
  unsupported: 'This Claude Code is too old. Update it with “claude update”.',
  not_signed_in: 'Claude Code is not signed in. Run “claude” in a terminal once and sign in.',
  limit: 'Your Claude usage limit is reached. Try again later.',
  offline: 'Claude cannot be reached. Check your internet connection.'
}

export class ClaudeTurnsError extends Error {}

const failure = (text: string): ClaudeTurnsError =>
  new ClaudeTurnsError(MESSAGES[classifyError(text)] ?? `Claude Code stopped: ${text.slice(0, 200) || 'no answer'}`)

interface Session {
  query: Query
  inbox: Inbox
  model: string
  turn: { text: string; resolve: (text: string) => void; reject: (e: Error) => void } | null
}

export class ClaudeTurns {
  private session: Session | null = null
  /** Turns run one after another: each answer belongs to the message before it. */
  private queue: Promise<unknown> = Promise.resolve()
  private idle: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly deps: ClaudeTurnsDeps,
    private readonly systemPrompt: string
  ) {}

  /** Sends one message and resolves to Claude's reply as text. */
  ask(text: string, model: string, images: ClaudeImage[] = []): Promise<string> {
    const run = this.queue.then(() => this.turn(text, model, images))
    this.queue = run.catch(() => undefined)
    return run
  }

  private async turn(text: string, model: string, images: ClaudeImage[]): Promise<string> {
    if (this.idle) clearTimeout(this.idle)
    if (this.session && this.session.model !== model) this.close()
    const session = this.session ?? (await this.start(model))
    const content: SDKUserMessage['message']['content'] = images.length
      ? [...images.map((i) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: i.mediaType, data: i.data } })), { type: 'text' as const, text }]
      : text
    try {
      return await new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new ClaudeTurnsError('Claude took too long to answer. Try again.'))
          // the late answer would belong to this turn, so this process is let go
          if (this.session === session) this.close()
        }, this.deps.timeoutMs ?? 60_000)
        session.turn = {
          text: '',
          resolve: (t) => (clearTimeout(timer), resolve(t)),
          reject: (e) => (clearTimeout(timer), reject(e))
        }
        session.inbox.push({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, session_id: '' })
      })
    } finally {
      session.turn = null
      if (this.session === session) this.idle = setTimeout(() => this.close(), this.deps.idleMs ?? 10 * 60_000)
      this.idle?.unref?.()
    }
  }

  private async start(model: string): Promise<Session> {
    const status = await this.deps.claude()
    if (!status.found || !status.path) throw new ClaudeTurnsError(MESSAGES.missing_claude)
    if (status.error) throw new ClaudeTurnsError(status.error)
    const sdk = await this.deps.loadSdk()
    mkdirSync(this.deps.workDir, { recursive: true })
    const inbox = new Inbox()
    const query = sdk.query({
      prompt: inbox,
      options: {
        pathToClaudeCodeExecutable: status.path,
        ...(/\.m?js$/i.test(status.path) && { executable: 'node' as const }),
        cwd: this.deps.workDir,
        env: chatEnv(this.deps.env),
        // Claude Code's default is no model at all
        ...(model !== DEFAULT_MODEL && { model }),
        systemPrompt: this.systemPrompt,
        tools: [],
        settingSources: [],
        strictMcpConfig: true,
        plugins: [],
        skills: [],
        persistSession: false
      }
    })
    const session: Session = { query, inbox, model, turn: null }
    this.session = session
    void this.pump(session)
    return session
  }

  private async pump(session: Session): Promise<void> {
    let error = ''
    try {
      for await (const m of session.query) this.handle(session, m)
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    }
    if (this.session === session) this.session = null
    session.turn?.reject(failure(error || 'the process ended'))
  }

  private handle(session: Session, m: SDKMessage): void {
    const turn = session.turn
    if (!turn) return
    if (m.type === 'assistant' && !m.parent_tool_use_id) {
      for (const block of m.message.content) if (block.type === 'text') turn.text += block.text
      if (m.error) turn.reject(failure(String(m.error)))
    } else if (m.type === 'result') {
      if (m.subtype === 'success' && !m.is_error) turn.resolve(m.result || turn.text)
      else turn.reject(failure(m.subtype === 'success' ? m.result : m.errors.join('\n')))
    }
  }

  /** Lets the process go; the next turn starts a new one. */
  close(): void {
    if (this.idle) clearTimeout(this.idle)
    this.idle = null
    const session = this.session
    if (!session) return
    this.session = null
    session.inbox.end()
    session.query.close()
    session.turn?.reject(new ClaudeTurnsError('The quiz ended.'))
  }
}

/** The first JSON object in a reply, which may be wrapped in a code fence or a sentence. */
export function jsonIn<T>(reply: string): Partial<T> {
  const match = /\{[\s\S]*\}/.exec(reply)
  if (!match) return {}
  try {
    return JSON.parse(match[0]) as Partial<T>
  } catch {
    return {}
  }
}
