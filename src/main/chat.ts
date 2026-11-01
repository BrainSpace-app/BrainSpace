import { execFile } from 'node:child_process'
import { accessSync, constants, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { PermissionResult, Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk/core'
import type {
  ChangePreview,
  ChatAttachment,
  ChatErrorKind,
  ChatEvent,
  ChatMessage,
  ChatModel,
  ChatPage,
  ChatRole,
  ChatStatus,
  ChatToolName,
  ClaudeStatus,
  Conversation,
  ToolInfo
} from '../shared/chat'
import type { ChatConversationRow, ChatMessageRow, Store } from './db'
import type { MediaStore } from './media'
import { registerTools } from './mcp'
import type { Service } from './service'

// The study assistant: conversations with the user's installed Claude Code, run through the Claude Agent SDK,
// which can use BrainSpace's tools from an MCP server inside this process. Claude Code signs in by itself;
// BrainSpace never sees a credential. The window only gets the normalized events of shared/chat.ts.

/** The part of the Agent SDK used here; the tests pass a fake. */
export type AgentSdk = Pick<typeof import('@anthropic-ai/claude-agent-sdk/core'), 'query' | 'createSdkMcpServer'>

// --- tools and their approval ---

const SERVER = 'brainspace'
const PREFIX = `mcp__${SERVER}__`

/** Run without asking: they only read, or add cards (which the learner asked for). */
export const AUTO_TOOLS: readonly ChatToolName[] = ['list_decks', 'get_deck', 'list_cards', 'search_cards', 'get_stats', 'study_next', 'add_cards']
/** Change existing material: each shows the learner a preview first (`canUseTool`). */
export const APPROVAL_TOOLS: readonly ChatToolName[] = [
  'create_deck',
  'update_deck',
  'delete_deck',
  'update_card',
  'suspend_cards',
  'move_cards',
  'delete_cards',
  'undo_change',
  'answer_card'
]
/** add_image is left out: it reads files and the web, which the assistant does not get. */
export const CHAT_TOOLS: readonly ChatToolName[] = [...AUTO_TOOLS, ...APPROVAL_TOOLS]

/** Claude Code's own tools, refused on top of offering none (`tools: []`). */
const BUILT_IN_TOOLS = [
  'Agent',
  'Bash',
  'BashOutput',
  'Edit',
  'ExitPlanMode',
  'Glob',
  'Grep',
  'KillShell',
  'ListMcpResourcesTool',
  'MultiEdit',
  'NotebookEdit',
  'Read',
  'ReadMcpResourceTool',
  'Skill',
  'SlashCommand',
  'Task',
  'TodoWrite',
  'WebFetch',
  'WebSearch',
  'Write'
]

const DENIED = 'The learner chose to keep things as they are. Do not try again; carry on with the conversation.'

export const SYSTEM_PROMPT = `You are BrainSpace's study assistant, inside a flashcard app. You help one learner understand topics, practice
recalling them, and turn what they learn into good flashcards. Write in the learner's language; use Markdown.

Explaining: start with a clear, manageable answer, and go deeper or simpler when asked, without losing the topic.
Prefer concrete examples, comparisons and step-by-step reasoning that fit the question.

Practicing ("practice with me", quizzing): ask one question at a time and wait for the answer. Give specific
feedback, explain misunderstandings, and adapt the next question to the answer. Offer a hint before revealing an
answer. Never dump a whole quiz or give away the answers. Informal practice never records study ratings; only use
answer_card when the learner explicitly asks to record a real study rating.

The learner's material: when a deck or card is attached, look it up with BrainSpace's tools and ground your answer
in it. Say clearly what the learner's cards say and what is your own additional explanation. Never claim something
comes from their deck when it does not. Refer to decks and cards by their names, not by ids.

Flashcards: only create cards when the learner asks for them, never just because they asked for an explanation.
Make focused, self-contained questions and answers, following add_cards' card guide; add_cards skips duplicates.
Use the attached deck unless the learner names another; when the destination is unclear, ask a short question
first. Do not keep suggesting to make cards. After adding, say how many cards went into which deck.

Changing or deleting existing cards or decks needs the learner's approval, which the app asks for; if they decline,
accept it and go on. You have no access to files, the shell or the web.`

// --- Claude Code on this computer ---

/** The environment for Claude Code: without API keys, so a key in the shell cannot switch it to API billing. */
export function chatEnv(env: NodeJS.ProcessEnv): Record<string, string | undefined> {
  const { ANTHROPIC_API_KEY: _key, ANTHROPIC_AUTH_TOKEN: _token, CLAUDECODE: _parentSession, ...rest } = env
  return rest
}

const isExecutable = (file: string): boolean => {
  try {
    accessSync(file, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/**
 * The `claude` executable: the path chosen in Settings, else the first on PATH or in the usual install folders
 * (apps started from the Dock get a short PATH).
 */
export function findClaude(env: NodeJS.ProcessEnv, override: string | null, exists: (file: string) => boolean = isExecutable): string | null {
  if (override) return exists(override) ? override : null
  const names = process.platform === 'win32' ? ['claude.exe', 'claude.cmd'] : ['claude']
  const home = env.HOME ?? homedir()
  const dirs = [...(env.PATH ?? '').split(delimiter), join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin']
  for (const dir of dirs.filter(Boolean)) for (const name of names) if (exists(join(dir, name))) return join(dir, name)
  return null
}

/** The oldest Claude Code known to work with the Agent SDK. */
export const MIN_CLAUDE_VERSION = '2.0.0'

const versionAtLeast = (version: string, min: string): boolean => {
  const [a, b] = [version, min].map((v) => v.split('.').map(Number))
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0)
  return true
}

const claudeVersion = (path: string, env: NodeJS.ProcessEnv): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile(path, ['--version'], { timeout: 15_000, env: chatEnv(env) }, (error, out) => {
      const version = /\d+\.\d+\.\d+/.exec(out)?.[0]
      if (error || !version) reject(error ?? new Error('Claude Code did not tell its version'))
      else resolve(version)
    })
  })

/** Which of the learner-facing problems an error from Claude Code is. */
export function classifyError(text: string): ChatErrorKind {
  if (/no conversation found|session.*(not found|does not exist)|could not resume/i.test(text)) return 'resume_failed'
  if (/not logged in|log ?in|\/login|authenticat|unauthori[sz]ed|invalid api key|oauth|credential|sign(ed)? in/i.test(text)) return 'not_signed_in'
  if (/usage limit|rate.?limit|limit reached|quota|\b429\b/i.test(text)) return 'limit'
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|network|connection error|fetch failed|offline|unable to connect/i.test(text))
    return 'offline'
  if (/ENOENT|executable not found|not found at|spawn/i.test(text)) return 'missing_claude'
  if (/unsupported|unknown option|too old/i.test(text)) return 'unsupported'
  return 'crashed'
}

// --- the conversations ---

/** A queue the SDK reads the learner's messages from, so one Claude Code process serves the whole conversation. */
class Inbox implements AsyncIterable<SDKUserMessage> {
  private items: SDKUserMessage[] = []
  private waiting: ((r: IteratorResult<SDKUserMessage>) => void) | null = null
  private ended = false

  push(item: SDKUserMessage): void {
    if (this.waiting) {
      this.waiting({ value: item, done: false })
      this.waiting = null
    } else this.items.push(item)
  }

  end(): void {
    this.ended = true
    this.waiting?.({ value: undefined, done: true })
    this.waiting = null
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    return {
      next: () => {
        const item = this.items.shift()
        if (item) return Promise.resolve({ value: item, done: false })
        if (this.ended) return Promise.resolve({ value: undefined, done: true })
        return new Promise((resolve) => (this.waiting = resolve))
      }
    }
  }
}

interface Turn {
  /** The assistant message being written, until a tool or the end interrupts it. */
  segment: { message: ChatMessage } | null
  /** Running tools by their tool use id. */
  tools: Map<string, ChatMessage>
  /** Text came as partial messages for the current API message (so its full copy is not added again). */
  streamed: boolean
  /** An error Claude Code reported during the turn. */
  error: ChatErrorKind | null
}

interface Session {
  conversationId: number
  inbox: Inbox
  query: Query | null
  abort: AbortController
  turn: Turn | null
  /** Tool uses the learner declined. */
  denied: Set<string>
  /** The end of Claude Code's error output, to tell why it stopped. */
  stderr: string
}

interface Pending {
  conversationId: number
  preview: ChangePreview
  resolve: (result: PermissionResult) => void
}

export interface ChatDeps {
  store: Store
  service: Service
  media: MediaStore
  /** Imports the Agent SDK; a fake in the tests. */
  loadSdk: () => Promise<AgentSdk>
  emit: (event: ChatEvent) => void
  /** Cards or decks changed: the window reloads. */
  changed: () => void
  /** An empty folder of BrainSpace's own, where Claude Code runs. */
  workDir: string
  env?: NodeJS.ProcessEnv
  clock?: () => number
  /** Finds the executable; `findClaude` by default. */
  findClaude?: (env: NodeJS.ProcessEnv, override: string | null) => string | null
  /** Asks the executable for its version. */
  version?: (path: string, env: NodeJS.ProcessEnv) => Promise<string>
}

const SETTING = 'assistant'
/** How long a stopped turn's process gets to wind down before it is ended. */
const INTERRUPT_GRACE = 3000
const NEW_TITLE = 'New conversation'
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

export class ChatController {
  private readonly sessions = new Map<number, Session>()
  private readonly pending = new Map<string, Pending>()
  private models: ChatModel[] = []
  private nextApproval = 0
  private readonly env: NodeJS.ProcessEnv
  private readonly clock: () => number

  constructor(private readonly deps: ChatDeps) {
    this.env = deps.env ?? process.env
    this.clock = deps.clock ?? Date.now
    // turns that ran when the app last ended did not finish
    deps.store.interruptRunningChats()
  }

  // --- Claude Code ---

  private override(): string | null {
    const stored = this.deps.service.settings()[SETTING] as { claudePath?: string | null } | undefined
    return stored?.claudePath || null
  }

  async claudeStatus(): Promise<ClaudeStatus> {
    const override = this.override()
    const path = (this.deps.findClaude ?? findClaude)(this.env, override)
    if (!path)
      return { found: false, path: null, version: null, override, error: override ? `There is no Claude Code at ${override}` : null }
    try {
      const version = await (this.deps.version ?? claudeVersion)(path, this.env)
      const error = versionAtLeast(version, MIN_CLAUDE_VERSION) ? null : `Version ${version} is too old; BrainSpace needs ${MIN_CLAUDE_VERSION} or newer.`
      return { found: true, path, version, override, error }
    } catch (e) {
      return { found: false, path, version: null, override, error: `Could not run ${path}: ${e instanceof Error ? e.message : String(e)}` }
    }
  }

  /** Uses this executable instead of the one found; null finds it again. */
  async setClaudePath(path: string | null): Promise<ClaudeStatus> {
    this.deps.service.setSetting(SETTING, { claudePath: path?.trim() || null })
    return this.claudeStatus()
  }

  // --- conversations ---

  private conversation(row: ChatConversationRow): Conversation {
    return {
      id: row.id,
      title: row.title,
      model: row.model,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      running: !!this.sessions.get(row.id)?.turn
    }
  }

  private row(id: number): ChatConversationRow {
    const row = this.deps.store.chatConversation(id)
    if (!row) throw new Error('This conversation was deleted')
    return row
  }

  private announce(id: number): void {
    this.deps.emit({ type: 'conversation', conversation: this.conversation(this.row(id)) })
  }

  conversations(): Conversation[] {
    return this.deps.store.chatConversations().map((r) => this.conversation(r))
  }

  createConversation(title = NEW_TITLE): Conversation {
    return this.conversation(this.deps.store.createChatConversation(title.trim() || NEW_TITLE, this.clock()))
  }

  renameConversation(id: number, title: string): Conversation {
    this.row(id)
    this.deps.store.updateChatConversation(id, { title: title.trim() || NEW_TITLE })
    return this.conversation(this.row(id))
  }

  /** Deletes it with its messages; a running turn is stopped first. */
  deleteConversation(id: number): void {
    this.close(id)
    this.deps.store.deleteChatConversation(id)
  }

  async setModel(id: number, model: string | null): Promise<Conversation> {
    this.row(id)
    if (this.sessions.get(id)?.turn) throw new Error('Wait for the answer before changing models')
    await this.sessions.get(id)?.query?.setModel?.(model ?? undefined)
    this.deps.store.updateChatConversation(id, { model })
    return this.conversation(this.row(id))
  }

  /** The models Claude Code offers, once a conversation has run; empty before. */
  async availableModels(): Promise<ChatModel[]> {
    if (!this.models.length) {
      const query = [...this.sessions.values()].find((s) => s.query?.supportedModels)?.query
      if (query) this.models = await query.supportedModels!().catch(() => [])
    }
    return this.models
  }

  messages(conversationId: number, beforeId: number | null = null, limit = 50): ChatPage {
    const rows = this.deps.store.chatMessages(conversationId, beforeId, limit + 1)
    const more = rows.length > limit
    return { messages: (more ? rows.slice(1) : rows).map(toMessage), more }
  }

  /** Changes waiting for the learner's decision, e.g. to show them again after the window navigated. */
  approvals(conversationId: number): ChangePreview[] {
    return [...this.pending.values()].filter((p) => p.conversationId === conversationId).map((p) => p.preview)
  }

  // --- messages ---

  private addMessage(
    conversationId: number,
    role: ChatRole,
    text: string,
    status: ChatStatus,
    data: Pick<ChatMessage, 'tool' | 'attachments' | 'error'> = {}
  ): ChatMessage {
    const json = Object.keys(data).length ? JSON.stringify(data) : null
    const message = toMessage(
      this.deps.store.addChatMessage({ conversation_id: conversationId, role, text, status, data: json, created_at: this.clock() })
    )
    this.deps.emit({ type: 'message', message })
    return message
  }

  private saveMessage(message: ChatMessage): void {
    const { tool, attachments, error } = message
    const data = { ...(tool && { tool }), ...(attachments && { attachments }), ...(error && { error }) }
    this.deps.store.updateChatMessage(message.id, {
      text: message.text,
      status: message.status,
      data: Object.keys(data).length ? JSON.stringify(data) : null
    })
    this.deps.emit({ type: 'message', message })
  }

  /**
   * Sends the learner's message and starts the answer, which arrives as events. Resolves once the message is
   * saved, not when the answer is done.
   */
  async send(conversationId: number, text: string, attachments: ChatAttachment[] = []): Promise<ChatMessage> {
    const row = this.row(conversationId)
    if (!text.trim()) throw new Error('Write a message first')
    if (this.sessions.get(conversationId)?.turn) throw new Error('Wait for the answer, or stop it first')
    const message = this.addMessage(conversationId, 'user', text, 'done', attachments.length ? { attachments } : {})
    this.deps.store.updateChatConversation(conversationId, {
      updated_at: this.clock(),
      ...(row.title === NEW_TITLE && { title: titleFrom(text) })
    })

    let session = this.sessions.get(conversationId)
    if (!session) {
      session = { conversationId, inbox: new Inbox(), query: null, abort: new AbortController(), turn: null, denied: new Set(), stderr: '' }
      this.sessions.set(conversationId, session)
    }
    session.turn = { segment: null, tools: new Map(), streamed: false, error: null }
    this.deps.emit({ type: 'turn', conversationId, running: true })
    this.announce(conversationId)

    if (!session.query) {
      try {
        await this.start(session, row)
      } catch (e) {
        if (this.sessions.get(conversationId) === session) this.sessions.delete(conversationId)
        this.finish(session, errorKindOf(e))
        return message
      }
    }
    // stopped while Claude Code started: the message is not sent
    if (!session.turn) return message
    session.inbox.push({
      type: 'user',
      message: { role: 'user', content: withContext(text, attachments) },
      parent_tool_use_id: null,
      session_id: ''
    })
    return message
  }

  /** Starts Claude Code for the conversation, resuming its session. */
  private async start(session: Session, row: ChatConversationRow): Promise<void> {
    const status = await this.claudeStatus()
    if (session.abort.signal.aborted) return
    if (!status.found || !status.path) throw new ChatError('missing_claude')
    if (status.error) throw new ChatError('unsupported')
    const sdk = await this.deps.loadSdk()
    if (session.abort.signal.aborted) return
    const server = sdk.createSdkMcpServer({ name: SERVER, version: '1.0.0', tools: [] })
    registerTools(server.instance, this.deps.service, this.deps.media, this.deps.changed, CHAT_TOOLS)
    mkdirSync(this.deps.workDir, { recursive: true })
    const query = sdk.query({
      prompt: session.inbox,
      options: {
        pathToClaudeCodeExecutable: status.path,
        cwd: this.deps.workDir,
        env: chatEnv(this.env),
        includePartialMessages: true,
        ...(row.session_id && { resume: row.session_id }),
        ...(row.model && { model: row.model }),
        systemPrompt: SYSTEM_PROMPT,
        tools: [],
        allowedTools: AUTO_TOOLS.map((t) => PREFIX + t),
        disallowedTools: BUILT_IN_TOOLS,
        settingSources: [],
        mcpServers: { [SERVER]: server },
        strictMcpConfig: true,
        plugins: [],
        skills: [],
        permissionMode: 'default',
        canUseTool: (name, input, options) => this.canUseTool(session, name, input, options),
        abortController: session.abort,
        // Claude Code's own diagnostics; never the learner's transcript
        stderr: (data) => {
          session.stderr = (session.stderr + data).slice(-2000)
          console.error('[claude]', data.trimEnd())
        }
      }
    })
    session.query = query
    void this.pump(session, query)
  }

  private async pump(session: Session, query: Query): Promise<void> {
    let failure: unknown = null
    try {
      for await (const message of query) this.handle(session, message)
    } catch (e) {
      failure = e
    }
    session.inbox.end()
    if (this.sessions.get(session.conversationId) === session) this.sessions.delete(session.conversationId)
    // the process ended: a turn still waiting for its answer has failed
    if (session.turn) this.finish(session, session.turn.error ?? (failure || session.stderr ? errorKindOf(failure, session.stderr) : 'crashed'))
  }

  private handle(session: Session, m: SDKMessage): void {
    const id = session.conversationId
    // stopped, deleted, or the app quits: this process is done, and whatever it still sends is dropped
    if (this.sessions.get(id) !== session) return
    if ('session_id' in m && m.session_id && this.deps.store.chatConversation(id)?.session_id !== m.session_id)
      this.deps.store.updateChatConversation(id, { session_id: m.session_id })
    const turn = session.turn
    if (!turn) return
    switch (m.type) {
      case 'stream_event':
        if (m.parent_tool_use_id) return
        if (m.event.type === 'message_start') turn.streamed = false
        if (m.event.type === 'content_block_delta' && m.event.delta?.type === 'text_delta' && m.event.delta.text) {
          turn.streamed = true
          this.write(session, m.event.delta.text)
        }
        return
      case 'assistant':
        if (m.parent_tool_use_id) return
        if (m.error) turn.error = classifyError(m.error)
        for (const block of m.message.content) {
          if (block.type === 'text' && !turn.streamed && 'text' in block) this.write(session, block.text)
          if (block.type === 'tool_use') this.toolStarted(session, { ...block, input: (block.input ?? {}) as Record<string, unknown> })
        }
        return
      case 'user':
        if (typeof m.message.content === 'string') return
        for (const block of m.message.content) if (block.type === 'tool_result' && 'tool_use_id' in block) this.toolFinished(session, block)
        return
      case 'result': {
        const failed = m.is_error || m.subtype !== 'success'
        const text = m.subtype === 'success' ? m.result : m.errors.join('\n')
        this.finish(session, failed ? (turn.error ?? classifyError(text)) : turn.error)
        return
      }
    }
  }

  /** Adds answer text, starting a new assistant message after a tool. */
  private write(session: Session, delta: string): void {
    const turn = session.turn!
    if (!turn.segment) turn.segment = { message: this.addMessage(session.conversationId, 'assistant', '', 'running') }
    turn.segment.message.text += delta
    this.deps.emit({ type: 'text', conversationId: session.conversationId, messageId: turn.segment.message.id, delta })
  }

  private endSegment(turn: Turn, status: ChatStatus): void {
    if (!turn.segment) return
    turn.segment.message.status = status
    this.saveMessage(turn.segment.message)
    turn.segment = null
  }

  private toolStarted(session: Session, block: { id: string; name: string; input: Record<string, unknown> }): void {
    const turn = session.turn!
    this.endSegment(turn, 'done')
    const name = block.name.startsWith(PREFIX) ? (block.name.slice(PREFIX.length) as ChatToolName) : null
    if (!name || !CHAT_TOOLS.includes(name)) return
    const tool: ToolInfo = { name, ...this.toolSubject(name, block.input), state: 'running' }
    turn.tools.set(block.id, this.addMessage(session.conversationId, 'tool', '', 'running', { tool }))
  }

  /** The deck a tool works on, and the cards it changes (read now, before they change). */
  private toolSubject(name: ChatToolName, input: Record<string, unknown>): Pick<ToolInfo, 'deck' | 'deckId' | 'cards'> {
    const { service } = this.deps
    const decks = service.decks()
    const deckId = typeof input.deck_id === 'number' ? input.deck_id : null
    let deck = decks.find((d) => d.id === deckId)?.path ?? null
    if (name === 'add_cards' && typeof input.deck === 'string') deck = input.deck
    if (name === 'create_deck' && typeof input.name === 'string') deck = input.name
    const cardIds = Array.isArray(input.ids) ? (input.ids as number[]) : typeof input.id === 'number' ? [input.id] : typeof input.card_id === 'number' ? [input.card_id] : []
    const cards = cardIds.slice(0, 50).flatMap((id) => {
      try {
        const card = service.getCard(id)
        if (!deck && cardIds.length === 1) deck = card.deckName
        return [{ front: card.front, back: card.back }]
      } catch {
        return []
      }
    })
    if (name === 'add_cards' && Array.isArray(input.cards))
      return { deck, deckId, cards: (input.cards as { front: string; back: string }[]).slice(0, 50).map(({ front, back }) => ({ front, back })) }
    return { deck, deckId: deckId ?? decks.find((d) => d.path === deck)?.id ?? null, ...(cards.length && { cards }) }
  }

  private toolFinished(session: Session, block: { tool_use_id: string; content?: string | { type: string; text?: string }[]; is_error?: boolean }): void {
    const turn = session.turn!
    const message = turn.tools.get(block.tool_use_id)
    if (!message?.tool) return
    turn.tools.delete(block.tool_use_id)
    const text = typeof block.content === 'string' ? block.content : (block.content ?? []).map((c) => c.text ?? '').join('')
    const tool = message.tool
    if (block.is_error) tool.state = session.denied.has(block.tool_use_id) || text.includes(DENIED) ? 'denied' : 'failed'
    else {
      tool.state = 'done'
      let result: Record<string, unknown> | unknown[] = {}
      try {
        result = JSON.parse(text) as Record<string, unknown> | unknown[]
      } catch {
        // a sentence such as "Answered."
      }
      Object.assign(tool, toolResult(tool, result))
      if (tool.name === 'add_cards' && tool.deck) tool.deckId = this.deps.service.decks().find((d) => d.path === tool.deck)?.id ?? tool.deckId
    }
    message.status = 'done'
    this.saveMessage(message)
  }

  /** Ends the turn: saves the answer, and adds a notice of what went wrong, if anything did. */
  private finish(session: Session, error: ChatErrorKind | null, status: ChatStatus = error ? 'error' : 'done'): void {
    const turn = session.turn
    if (!turn) return
    session.turn = null
    this.endSegment(turn, status)
    for (const message of turn.tools.values()) {
      message.status = status === 'done' ? 'interrupted' : status
      if (message.tool) message.tool.state = 'failed'
      this.saveMessage(message)
    }
    this.cancelApprovals(session.conversationId)
    if (error) this.addMessage(session.conversationId, 'notice', '', 'error', { error })
    if (this.deps.store.chatConversation(session.conversationId)) {
      this.deps.store.updateChatConversation(session.conversationId, { updated_at: this.clock() })
      this.deps.emit({ type: 'turn', conversationId: session.conversationId, running: false })
      this.announce(session.conversationId)
    }
  }

  /**
   * Stops the running turn; what it changed already stays. The turn's Claude Code process is let go, so none of
   * its late events can reach a later turn; the next message resumes the session in a new one.
   */
  stop(conversationId: number): void {
    if (this.sessions.get(conversationId)?.turn) this.close(conversationId, true)
  }

  /** Ends the conversation's Claude Code process (Stop, deleting it, quitting the app). */
  private close(conversationId: number, interrupt = false): void {
    const session = this.sessions.get(conversationId)
    if (!session) return
    this.sessions.delete(conversationId)
    this.finish(session, null, 'interrupted')
    session.inbox.end()
    const end = (): void => session.abort.abort()
    if (!interrupt || !session.query) return end()
    // first let Claude Code record the interruption in its session, so the next message resumes cleanly
    setTimeout(end, INTERRUPT_GRACE).unref?.()
    void session.query.interrupt().then(end, end)
  }

  closeAll(): void {
    for (const id of [...this.sessions.keys()]) this.close(id)
  }

  // --- approvals ---

  private async canUseTool(
    session: Session,
    toolName: string,
    input: Record<string, unknown>,
    { signal, toolUseID }: { signal: AbortSignal; toolUseID?: string }
  ): Promise<PermissionResult> {
    if (signal.aborted || !session.turn || this.sessions.get(session.conversationId) !== session)
      return { behavior: 'deny', message: 'The learner stopped this answer.', interrupt: true }
    const name = toolName.startsWith(PREFIX) ? (toolName.slice(PREFIX.length) as ChatToolName) : null
    if (!name || !CHAT_TOOLS.includes(name)) return { behavior: 'deny', message: 'Only BrainSpace’s own tools are available here.' }
    if (AUTO_TOOLS.includes(name)) return { behavior: 'allow', updatedInput: input }
    let preview: ChangePreview
    try {
      preview = this.preview(session.conversationId, name, input)
    } catch (e) {
      return { behavior: 'deny', message: e instanceof Error ? e.message : String(e) }
    }
    return new Promise((resolve) => {
      const done = (result: PermissionResult): void => {
        if (result.behavior === 'deny' && toolUseID) session.denied.add(toolUseID)
        resolve(result)
      }
      this.pending.set(preview.id, {
        conversationId: session.conversationId,
        preview,
        resolve: (result) => done(result.behavior === 'allow' ? { behavior: 'allow', updatedInput: input } : result)
      })
      const onAbort = (): void => this.decide(preview.id, false)
      signal.addEventListener('abort', onAbort, { once: true })
      const pending = this.pending.get(preview.id)!
      const resolvePending = pending.resolve
      pending.resolve = (result) => {
        signal.removeEventListener('abort', onAbort)
        resolvePending(result)
      }
      this.deps.emit({ type: 'approval', preview })
    })
  }

  /** The learner's answer to a change preview. */
  decide(id: string, allow: boolean): void {
    const pending = this.pending.get(id)
    if (!pending) return
    this.pending.delete(id)
    pending.resolve(allow ? { behavior: 'allow', updatedInput: {} } : { behavior: 'deny', message: DENIED })
    this.deps.emit({ type: 'approval_closed', conversationId: pending.conversationId, id })
  }

  private cancelApprovals(conversationId: number): void {
    for (const [id, p] of this.pending) if (p.conversationId === conversationId) this.decide(id, false)
  }

  /** What a change would do, in the learner's terms. */
  private preview(conversationId: number, name: ChatToolName, input: Record<string, unknown>): ChangePreview {
    const { service } = this.deps
    const decks = service.decks()
    const deckPath = (id: unknown): string => {
      const deck = decks.find((d) => d.id === id)
      if (!deck) throw new Error(`There is no deck ${String(id)}`)
      return deck.path
    }
    const ids = Array.isArray(input.ids) ? (input.ids as number[]) : []
    const cards = ids.slice(0, 50).map((id) => {
      const card = service.getCard(id)
      return { front: card.front, back: card.back }
    })
    const more = ids.length > cards.length ? [`and ${plural(ids.length - cards.length, 'more card')}`] : []
    const base = { id: `approval-${++this.nextApproval}`, conversationId, details: [] as string[], cards: [] as ChangePreview['cards'], danger: false }
    const changes = (labels: Record<string, string>): string[] =>
      Object.entries(labels).flatMap(([key, label]) => (input[key] === undefined ? [] : [`${label}: ${input[key] === null ? 'none' : String(input[key])}`]))

    switch (name) {
      case 'update_card': {
        const card = service.getCard(input.id as number)
        return {
          ...base,
          title: 'Change this card?',
          deck: card.deckName,
          cards: [
            {
              front: card.front,
              back: card.back,
              ...(typeof input.front === 'string' && { newFront: input.front }),
              ...(typeof input.back === 'string' && { newBack: input.back })
            }
          ],
          details: [
            ...(typeof input.tags === 'string' ? [`Tags: ${input.tags || 'none'}`] : []),
            ...(input.deck_id !== undefined && input.deck_id !== card.deckId ? [`Moves to ${deckPath(input.deck_id)}`] : [])
          ],
          confirmLabel: 'Save changes',
          cancelLabel: 'Keep original'
        }
      }
      case 'delete_cards':
        return { ...base, title: `Delete ${plural(ids.length, 'card')}?`, deck: null, cards, details: [...more, 'You can undo this afterwards.'], confirmLabel: 'Delete cards', cancelLabel: 'Cancel', danger: true }
      case 'move_cards':
        return { ...base, title: `Move ${plural(ids.length, 'card')} to ${deckPath(input.deck_id)}?`, deck: deckPath(input.deck_id), cards, details: [...more, 'Their study progress stays as it is.'], confirmLabel: 'Move cards', cancelLabel: 'Cancel' }
      case 'suspend_cards': {
        const resume = input.suspended === false
        return {
          ...base,
          title: resume ? `Bring back ${plural(ids.length, 'card')} into study?` : `Pause ${plural(ids.length, 'card')}?`,
          deck: null,
          cards,
          details: [...more, resume ? 'They come up in study again.' : 'They will not come up in study until you bring them back.'],
          confirmLabel: resume ? 'Bring back' : 'Pause cards',
          cancelLabel: 'Cancel'
        }
      }
      case 'delete_deck': {
        const deck = decks.find((d) => d.id === input.deck_id)
        if (!deck) throw new Error(`There is no deck ${String(input.deck_id)}`)
        return { ...base, title: `Delete the deck ${deck.path}?`, deck: deck.path, details: [`Its ${plural(deck.total, 'card')} and subdecks are deleted too. You can undo this afterwards.`], confirmLabel: 'Delete deck', cancelLabel: 'Cancel', danger: true }
      }
      case 'update_deck': {
        const options = input.options && typeof input.options === 'object' ? Object.keys(input.options) : []
        return {
          ...base,
          title: `Change the deck ${deckPath(input.deck_id)}?`,
          deck: deckPath(input.deck_id),
          details: [
            ...changes({ name: 'New name', description: 'Description', icon: 'Icon', background_image: 'Background image' }),
            ...(input.parent_id !== undefined ? [`Moves to ${input.parent_id === null ? 'the top level' : `below ${deckPath(input.parent_id)}`}`] : []),
            ...(options.length ? [`Study options: ${options.map((o) => o.replace(/_/g, ' ')).join(', ')}`] : [])
          ],
          confirmLabel: 'Save changes',
          cancelLabel: 'Keep original'
        }
      }
      case 'create_deck':
        return {
          ...base,
          title: `Create the deck ${String(input.name)}?`,
          deck: typeof input.parent_id === 'number' ? deckPath(input.parent_id) : null,
          details: changes({ description: 'Description', icon: 'Icon' }),
          confirmLabel: 'Create deck',
          cancelLabel: 'Cancel'
        }
      case 'answer_card': {
        const card = service.getCard(input.card_id as number)
        const rating = ['Again', 'Hard', 'Good', 'Easy'][(input.rating as number) - 1] ?? String(input.rating)
        return {
          ...base,
          title: 'Record a study rating?',
          deck: card.deckName,
          cards: [{ front: card.front, back: card.back }],
          details: [`Rating: ${rating}. This counts as a real review and changes when the card comes up next.`],
          confirmLabel: `Record “${rating}”`,
          cancelLabel: 'Cancel'
        }
      }
      case 'undo_change':
        return { ...base, title: 'Undo an earlier change?', deck: null, details: ['Puts the cards or deck back as they were before that change.'], confirmLabel: 'Undo it', cancelLabel: 'Cancel' }
      default:
        throw new Error(`${name} does not need approval`)
    }
  }

  /** Undoes what a tool row did (its Undo button). */
  undo(messageId: number, conversationId: number): ChatMessage {
    const row = this.deps.store.chatMessages(conversationId, messageId + 1, 1)[0]
    const message = row && row.id === messageId ? toMessage(row) : null
    if (!message?.tool?.undoToken || message.tool.undone) throw new Error('This change can no longer be undone')
    this.deps.service.undoChange(message.tool.undoToken)
    message.tool.undone = true
    this.saveMessage(message)
    this.deps.changed()
    return message
  }
}

class ChatError extends Error {
  constructor(readonly kind: ChatErrorKind) {
    super(kind)
  }
}

const errorKindOf = (e: unknown, stderr = ''): ChatErrorKind => {
  if (e instanceof ChatError) return e.kind
  if (e) console.error('Study assistant:', e)
  const text = e instanceof Error ? `${e.message} ${(e as NodeJS.ErrnoException).code ?? ''}` : e ? String(e) : ''
  return classifyError(`${text}\n${stderr}`)
}

const titleFrom = (text: string): string => {
  const line = text.trim().split('\n')[0].replace(/\s+/g, ' ')
  return line.length > 60 ? `${line.slice(0, 57).trimEnd()}…` : line
}

/** The learner's message, with what they attached, so Claude can look it up. */
export function withContext(text: string, attachments: ChatAttachment[]): string {
  if (!attachments.length) return text
  const items = attachments.map((a) => (a.kind === 'deck' ? `the deck “${a.title}” (deck_id ${a.id})` : `the card “${a.title}” (card id ${a.id})`))
  return `[The learner attached ${items.join(' and ')}. Look it up with BrainSpace's tools before answering.]\n\n${text}`
}

/** What a finished tool's result says, for its row. */
function toolResult(tool: ToolInfo, result: Record<string, unknown> | unknown[]): Partial<ToolInfo> {
  if (Array.isArray(result)) return { count: result.length }
  const r = result as Record<string, unknown>
  const num = (key: string): number | undefined => (typeof r[key] === 'number' ? (r[key] as number) : undefined)
  switch (tool.name) {
    case 'add_cards':
      return { added: num('added') ?? 0, skipped: (num('duplicates') ?? 0) + (num('skipped') ?? 0) + (num('updated') ?? 0) }
    case 'delete_deck':
      return { count: num('cards'), undoToken: num('undo_token') }
    case 'delete_cards':
    case 'move_cards':
    case 'suspend_cards':
      return { count: num('deleted') ?? num('moved') ?? tool.cards?.length, undoToken: num('undo_token') }
    case 'list_cards':
      return { count: Array.isArray(r.cards) ? r.cards.length : undefined }
    default:
      return {}
  }
}

function toMessage(row: ChatMessageRow): ChatMessage {
  const data = row.data ? (JSON.parse(row.data) as Pick<ChatMessage, 'tool' | 'attachments' | 'error'>) : {}
  return {
    id: row.id,
    conversationId: row.conversation_id,
    role: row.role as ChatRole,
    text: row.text,
    status: row.status as ChatStatus,
    ...data,
    createdAt: row.created_at
  }
}
