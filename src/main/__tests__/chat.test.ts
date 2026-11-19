import { aiSettings, changeAi, publicAi, AI_SETTING } from '../ai'
import type { Options, Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk/core'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChangePreview, ChatEvent, ChatMessage } from '../../shared/chat'
import {
  CHAT_TOOLS,
  ChatController,
  chatEnv,
  claudeEntrypoint,
  claudeVersion,
  classifyError,
  failureText,
  findClaude,
  withContext,
  type AgentSdk
} from '../chat'
import { PDFDocument } from 'pdf-lib'
import { storePendingFile } from '../chatFiles'
import type { ChatFile, ChatPdf } from '../../shared/chat'
import { MCP_TOOLS } from '../../shared/mcpTools'
import { Store } from '../db'
import { MediaStore } from '../media'
import { registerTools } from '../mcp'
import { Service } from '../service'

// A fake Agent SDK: each query runs a script for every message the learner sends, which plays Claude Code's
// part (emits SDK messages, asks for permission, calls BrainSpace's in-process tools). The messages are typed by
// the SDK's own types, down to the fields the app reads.

/** An SDK message with only the fields the app reads. */
type Message = { type: string; [key: string]: unknown }

type Script = (prompt: string, q: FakeQuery) => void | Promise<void>

class FakeQuery {
  private queue: Message[] = []
  private waiting: { resolve: (r: IteratorResult<SDKMessage>) => void; reject: (e: Error) => void } | null = null
  private ended = false
  private failure: Error | null = null
  interrupted = 0
  prompts: string[] = []
  inputs: SDKUserMessage[] = []
  private client: Client | null = null

  constructor(
    readonly options: Options,
    readonly server: McpServer,
    prompt: AsyncIterable<SDKUserMessage>,
    script: Script
  ) {
    void (async () => {
      for await (const m of prompt) {
        this.inputs.push(m)
        const text = typeof m.message.content === 'string' ? m.message.content : (m.message.content as { type: string; text?: string }[]).filter((b) => b.type === 'text').map((b) => b.text).join('\n')
        this.prompts.push(text)
        await script(text, this)
      }
    })()
  }

  emit(m: Message): void {
    if (this.waiting) {
      this.waiting.resolve({ value: m as SDKMessage, done: false })
      this.waiting = null
    } else this.queue.push(m)
  }

  /** The process dies. */
  crash(message: string): void {
    this.failure = new Error(message)
    this.ended = true
    this.waiting?.reject(this.failure)
    this.waiting = null
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKMessage> {
    return {
      next: () => {
        const m = this.queue.shift()
        if (m) return Promise.resolve({ value: m as SDKMessage, done: false })
        if (this.ended) return this.failure ? Promise.reject(this.failure) : Promise.resolve({ value: undefined, done: true })
        return new Promise((resolve, reject) => (this.waiting = { resolve, reject }))
      }
    }
  }

  /** Claude Code has recorded the interruption in its session. */
  interruptRecorded: Promise<undefined> = Promise.resolve(undefined)
  interrupt(): Promise<undefined> {
    this.interrupted++
    return this.interruptRecorded
  }

  supportedModels() {
    return Promise.resolve([
      { value: 'default', resolvedModel: 'claude-opus-5-5', displayName: 'Default (recommended)', description: '' },
      { value: 'claude-fable-5-1[1m]', resolvedModel: 'claude-fable-5-1', displayName: 'Fable', description: '' },
      { value: 'sonnet', resolvedModel: 'claude-sonnet-4-20250514', displayName: 'Sonnet', description: '' },
      { value: 'custom', displayName: 'Custom', description: '' }
    ])
  }

  closed = false
  close(): void {
    this.closed = true
  }

  /** Calls a BrainSpace tool the way Claude Code does, through the in-process MCP server. */
  async callTool(name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
    if (!this.client) {
      const [a, b] = InMemoryTransport.createLinkedPair()
      await this.server.connect(a)
      this.client = new Client({ name: 'claude-code', version: '1.0.0' })
      await this.client.connect(b)
    }
    const result = (await this.client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean }
    return { text: result.content[0].text, isError: !!result.isError }
  }

  async listTools(): Promise<string[]> {
    await this.callTool('list_decks', {})
    return (await this.client!.listTools()).tools.map((t) => t.name)
  }

  ask(name: string, input: Record<string, unknown>, toolUseID: string) {
    return this.options.canUseTool!(`mcp__brainspace__${name}`, input, { signal: new AbortController().signal, toolUseID, requestId: toolUseID })
  }

  // shorthands for SDK messages
  init(sessionId: string): void {
    this.emit({ type: 'system', subtype: 'init', session_id: sessionId })
  }
  delta(text: string): void {
    this.emit({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } }, parent_tool_use_id: null })
  }
  toolUse(id: string, name: string, input: Record<string, unknown>): void {
    this.emit({
      type: 'assistant',
      message: { content: [{ type: 'tool_use', id, name: `mcp__brainspace__${name}`, input }] },
      parent_tool_use_id: null
    })
  }
  toolResult(id: string, text: string, isError = false): void {
    this.emit({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text }], is_error: isError }] } })
  }
  result(sessionId: string, ok = true, text = ''): void {
    this.emit({ type: 'result', subtype: ok ? 'success' : 'error_during_execution', is_error: !ok, result: text, session_id: sessionId })
  }
}

let dir: string
let store: Store
let service: Service
let media: MediaStore
let events: ChatEvent[]
let queries: FakeQuery[]
let script: Script
let changes: number
let sdkLoads: number

const fakeSdk: AgentSdk = {
  query: ({ prompt, options }) => {
    const q = new FakeQuery(options!, fakeServer!, prompt as AsyncIterable<SDKUserMessage>, script)
    queries.push(q)
    return q as unknown as Query
  },
  createSdkMcpServer: ({ name, version }) => {
    fakeServer = new McpServer({ name, version: version ?? '1.0.0' })
    return { type: 'sdk', name, instance: fakeServer }
  }
}
let fakeServer: McpServer | null = null

const controller = (claude: string | null = '/usr/local/bin/claude', version = '2.1.0', clock?: () => number): ChatController =>
  new ChatController({
    store,
    service,
    media,
    loadSdk: () => {
      sdkLoads++
      return Promise.resolve(fakeSdk)
    },
    emit: (e) => events.push(e),
    changed: () => changes++,
    workDir: join(dir, 'assistant'),
    env: { PATH: '/usr/bin', HOME: '/Users/me', ANTHROPIC_API_KEY: 'sk-secret', ANTHROPIC_AUTH_TOKEN: 'tok', LANG: 'en' },
    findClaude: () => claude,
    version: () => Promise.resolve(version),
    clock
  })

/** Waits until `check` holds (the session runs in the background). */
async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 5))
  expect(check()).toBe(true)
}

const turnEnded = (id: number) => () => events.some((e) => e.type === 'turn' && e.conversationId === id && !e.running)
const all = (chat: ChatController, id: number): ChatMessage[] => chat.messages(id, null, 500).messages

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-chat-'))
  store = new Store(join(dir, 'test.db'))
  service = new Service(store)
  media = new MediaStore(join(dir, 'media'))
  events = []
  queries = []
  changes = 0
  sdkLoads = 0
  script = async () => {}
})
afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('the study assistant', () => {
  it('names the models by version before any conversation, without starting a turn', async () => {
    const chat = controller()
    const [models] = await Promise.all([chat.availableModels(), chat.availableModels()])

    expect(models).toEqual([
      { value: 'default', displayName: 'Default (Opus 5.5)' },
      { value: 'claude-fable-5-1[1m]', displayName: 'Fable 5.1' },
      { value: 'sonnet', displayName: 'Sonnet 4' },
      { value: 'custom', displayName: 'Custom' }
    ])
    expect(queries).toHaveLength(1)
    expect(queries[0].closed).toBe(true)
    expect(queries[0].prompts).toEqual([])
  })

  it('streams an answer, saves it, and resumes the same session', async () => {
    script = (_prompt, q) => {
      q.init('session-1')
      q.emit({ type: 'stream_event', event: { type: 'message_start' }, parent_tool_use_id: null })
      q.delta('Mitochondria ')
      q.delta('make ATP.')
      // the full message after the partial ones is not added again
      q.emit({ type: 'assistant', message: { content: [{ type: 'text', text: 'Mitochondria make ATP.' }] }, parent_tool_use_id: null })
      q.result('session-1')
    }
    let chat = controller()
    const { id } = chat.createConversation()
    const sent = await chat.send(id, 'What do mitochondria do?')
    expect(sent).toMatchObject({ role: 'user', text: 'What do mitochondria do?' })
    await until(turnEnded(id))

    expect(events.filter((e) => e.type === 'text').map((e) => (e.type === 'text' ? e.delta : ''))).toEqual(['Mitochondria ', 'make ATP.'])
    expect(all(chat, id).map((m) => [m.role, m.text, m.status])).toEqual([
      ['user', 'What do mitochondria do?', 'done'],
      ['assistant', 'Mitochondria make ATP.', 'done']
    ])
    expect(chat.conversations()[0]).toMatchObject({ title: 'What do mitochondria do?', running: false })

    // a follow-up goes to the same Claude Code process
    events = []
    await chat.send(id, 'And chloroplasts?')
    await until(turnEnded(id))
    expect(queries).toHaveLength(1)
    expect(queries[0].prompts).toEqual(['What do mitochondria do?', 'And chloroplasts?'])
    expect((await chat.availableModels()).map((m) => m.value)).toContain('sonnet')

    // after a restart, the conversation resumes Claude Code's session
    chat.closeAll()
    chat = controller()
    await chat.send(id, 'Thanks!')
    await until(() => all(chat, id).length === 6)
    expect(queries[1].options.resume).toBe('session-1')
  })

  it('applies a changed provider default to the next Claude turn while preserving the conversation', async () => {
    script = (_prompt, q) => { q.init('same-session'); q.result('same-session') }
    const chat = controller()
    const { id } = chat.createConversation()
    for (const defaultModel of ['sonnet', 'opus', '']) {
      service.setSetting(AI_SETTING, changeAi(aiSettings(service), { provider: 'claude', defaultModel }))
      events = []
      await chat.send(id, 'Continue')
      await until(turnEnded(id))
      expect(queries.at(-1)?.options.model).toBe(defaultModel || undefined)
      expect(chat.conversations()[0].model).toBeNull()
    }
    expect(queries.at(-1)?.options.resume).toBe('same-session')
    chat.closeAll()
  })

  it('runs Claude Code with only BrainSpace’s tools, no settings, and no API keys', async () => {
    const chat = controller()
    const { id } = chat.createConversation()
    await chat.setModel(id, 'opus')
    await chat.send(id, 'Hi')
    await until(() => queries.length === 1)
    const { options } = queries[0]
    expect(options).toMatchObject({
      pathToClaudeCodeExecutable: '/usr/local/bin/claude',
      cwd: join(dir, 'assistant'),
      includePartialMessages: true,
      model: 'opus',
      tools: [],
      settingSources: [],
      strictMcpConfig: true,
      plugins: [],
      skills: [],
      permissionMode: 'default'
    })
    expect(options.env).toEqual({ PATH: '/usr/bin', HOME: '/Users/me', LANG: 'en' })
    // Auto tools are allowed by canUseTool, so the SDK does not bypass that callback.
    expect(options.allowedTools).toBeUndefined()
    expect(options.disallowedTools).toEqual(expect.arrayContaining(['Bash', 'Read', 'Write', 'Edit', 'WebFetch', 'WebSearch', 'Task']))
    expect(Object.keys(options.mcpServers!)).toEqual(['brainspace'])
    expect(options.resume).toBeUndefined()

    // the in-process server offers the chat's tools, built from the external server's definitions
    expect((await queries[0].listTools()).sort()).toEqual([...CHAT_TOOLS].sort())

    // other tools are refused; reading runs without asking
    const ask = (name: string, input: Record<string, unknown>) => options.canUseTool!(name, input, { signal: new AbortController().signal, toolUseID: 't', requestId: 'r' })
    expect(await ask('Bash', { command: 'ls' })).toMatchObject({ behavior: 'deny' })
    expect(await ask('mcp__other__tool', {})).toMatchObject({ behavior: 'deny' })
    expect(await ask('mcp__brainspace__add_image', {})).toMatchObject({ behavior: 'deny' })
    expect(await ask('mcp__brainspace__search_cards', { query: 'x' })).toEqual({
      behavior: 'allow',
      updatedInput: { query: 'x' }
    })
  })

  it('keeps BrainSpace’s reason when a step fails', () => {
    expect(failureText('<tool_use_error>MCP error -32602: Error: Card type 2 (trueFalse): Say whether the statement is true or false.</tool_use_error>')).toBe(
      'Card type 2 (trueFalse): Say whether the statement is true or false.'
    )
    expect(failureText('  ')).toBeUndefined()
    expect(failureText('x'.repeat(400))?.length).toBe(298)
  })

  it('tells the assistant about card types and the learner’s settings', async () => {
    service.setSetting('cardTypes', { enabled: ['cloze', 'typed'] })
    script = (_prompt, q) => q.result('s')
    const chat = controller()
    const { id } = chat.createConversation()
    await chat.send(id, 'Hi', [])
    await until(() => queries.length === 1)
    const prompt = queries[0].options.systemPrompt as string
    expect(prompt).toMatch(/Card types: give the cards you create the types that clearly fit them/)
    expect(prompt).toMatch(/Types that come up while studying: cloze, typed answer/)
  })

  it('asks Claude Code one structured question, without tools or a saved session', async () => {
    script = (prompt, q) => {
      expect(prompt).toContain('<answer>Kraftwerk der Zelle</answer>')
      q.emit({ type: 'result', subtype: 'success', is_error: false, result: '', structured_output: { verdict: 'right', feedback: 'Stimmt.' } })
    }
    const answer = await controller().complete('<answer>Kraftwerk der Zelle</answer>', { type: 'object' })
    expect(answer).toEqual({ verdict: 'right', feedback: 'Stimmt.' })
    const [q] = queries
    expect(q.options).toMatchObject({ tools: [], settingSources: [], persistSession: false, outputFormat: { type: 'json_schema', schema: { type: 'object' } } })
    expect(q.options.mcpServers).toBeUndefined()
    expect(q.options.model).toBeUndefined()
    script = (_prompt, q2) => q2.emit({ type: 'result', subtype: 'success', is_error: false, result: '{"ok":true}' })
    expect(await controller().complete('x', {}, { model: 'sonnet' })).toEqual({ ok: true })
    expect(queries[1].options.model).toBe('sonnet')
    expect(q.options.env).not.toHaveProperty('ANTHROPIC_API_KEY')
    expect(q.closed).toBe(true)
  })

  it('says why a structured question failed', async () => {
    await expect(controller(null).complete('x', {})).rejects.toThrow(/Claude Code was not found/)
    script = (_prompt, q) => q.emit({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['Not logged in · Please run /login'] })
    await expect(controller().complete('x', {})).rejects.toThrow(/not signed in/)
    script = (_prompt, q) => q.emit({ type: 'result', subtype: 'success', is_error: false, result: 'Sure! Here you go' })
    await expect(controller().complete('x', {})).rejects.toThrow(/expected form/)
    script = () => {}
    await expect(controller().complete('x', {}, { timeoutMs: 20 })).rejects.toThrow(/too long/)
  })

  it('adds cards through the in-process tools, with counts and the deck', async () => {
    service.addCards('Biology', [{ front: 'What makes ATP?', back: 'Mitochondria' }])
    script = async (_prompt, q) => {
      q.init('s')
      q.toolUse('t1', 'add_cards', {
        deck: 'Biology',
        cards: [
          { front: 'What makes ATP?', back: 'Mitochondria' },
          { front: 'Where is DNA kept?', back: 'In the nucleus' },
          { front: 'What does a ribosome make?', back: 'Proteins' }
        ]
      })
      const { text } = await q.callTool('add_cards', {
        deck: 'Biology',
        cards: [
          { front: 'What makes ATP?', back: 'Mitochondria' },
          { front: 'Where is DNA kept?', back: 'In the nucleus' },
          { front: 'What does a ribosome make?', back: 'Proteins' }
        ]
      })
      q.toolResult('t1', text)
      q.delta('Added 2 cards.')
      q.result('s')
    }
    const chat = controller()
    const { id } = chat.createConversation()
    await chat.send(id, 'Create flashcards about what we discussed', [{ kind: 'deck', id: service.decks()[0].id, title: 'Biology' }])
    await until(turnEnded(id))

    const biology = service.decks().find((d) => d.path === 'Biology')!
    expect(biology.total).toBe(3)
    expect(changes).toBeGreaterThan(0)
    const [user, tool, answer] = all(chat, id)
    expect(user.attachments).toEqual([{ kind: 'deck', id: biology.id, title: 'Biology' }])
    expect(queries[0].prompts[0]).toBe(withContext('Create flashcards about what we discussed', user.attachments!))
    expect(queries[0].prompts[0]).toContain(`deck_id ${biology.id}`)
    expect(tool.tool).toMatchObject({ name: 'add_cards', state: 'done', deck: 'Biology', deckId: biology.id, added: 2, skipped: 1 })
    expect(answer).toMatchObject({ role: 'assistant', text: 'Added 2 cards.' })
  })

  it('puts an attached note\'s text in the prompt, cut at the limit', () => {
    const note = { kind: 'note' as const, id: 'bio/cells.md', title: 'bio/cells' }
    const prompt = withContext('Quiz me', [note], new Map([[note.id, 'Mitochondria make ATP.']]))
    expect(prompt).toContain('<note>\nMitochondria make ATP.\n</note>')
    expect(prompt.endsWith('Quiz me')).toBe(true)
    expect(withContext('Quiz me', [note], new Map([[note.id, 'x'.repeat(40_000)]]))).toContain('It was cut short.')
  })

  it('asks before deleting cards: declining keeps them, accepting deletes them with undo', async () => {
    const card = service.addCard({ deckId: service.createDeck('History', null).id, front: 'When did Rome fall?', back: '476', tags: '' })
    let decision: unknown
    script = async (_prompt, q) => {
      q.init('s')
      q.toolUse('t1', 'delete_cards', { ids: [card.id] })
      decision = await q.ask('delete_cards', { ids: [card.id] }, 't1')
      if ((decision as { behavior: string }).behavior === 'allow') {
        const { text } = await q.callTool('delete_cards', { ids: [card.id] })
        q.toolResult('t1', text)
      } else q.toolResult('t1', (decision as { message: string }).message, true)
      q.result('s')
    }
    const chat = controller()
    const { id } = chat.createConversation()

    await chat.send(id, 'Delete that card')
    await until(() => events.some((e) => e.type === 'approval'))
    const preview = (events.find((e) => e.type === 'approval') as { preview: ChangePreview }).preview
    expect(preview).toMatchObject({ title: 'Delete 1 card?', confirmLabel: 'Delete cards', cancelLabel: 'Cancel', danger: true })
    expect(preview.cards).toEqual([{ front: 'When did Rome fall?', back: '476' }])
    expect(chat.approvals(id)).toEqual([preview])
    chat.decide(preview.id, false)
    await until(turnEnded(id))
    expect(decision).toMatchObject({ behavior: 'deny' })
    expect(service.getCard(card.id).front).toBe('When did Rome fall?')
    expect(all(chat, id).find((m) => m.role === 'tool')?.tool?.state).toBe('denied')
    expect(chat.approvals(id)).toEqual([])

    events = []
    await chat.send(id, 'Yes, really delete it')
    await until(() => events.some((e) => e.type === 'approval'))
    chat.decide((events.find((e) => e.type === 'approval') as { preview: ChangePreview }).preview.id, true)
    await until(turnEnded(id))
    expect(decision).toEqual({ behavior: 'allow', updatedInput: { ids: [card.id] } })
    expect(() => service.getCard(card.id)).toThrow()
    const row = all(chat, id).filter((m) => m.role === 'tool').at(-1)!
    expect(row.tool).toMatchObject({ name: 'delete_cards', state: 'done', count: 1, cards: [{ front: 'When did Rome fall?', back: '476' }] })
    expect(row.tool?.undoToken).toEqual(expect.any(Number))

    // Undo on the row puts the card back
    expect(chat.undo(row.id, id).tool?.undone).toBe(true)
    expect(service.getCard(card.id).front).toBe('When did Rome fall?')
    expect(() => chat.undo(row.id, id)).toThrow('no longer')
  })

  it('changes many cards with one approval and one step, listing the cards it could not change', async () => {
    const deckId = service.createDeck('Italian', null).id
    const sms = service.addCard({ deckId, front: 'SMS', back: 'esse emme esse', tags: '' })
    const dna = service.addCard({ deckId, front: 'DNA', back: 'di enne a', tags: '' })
    const input = {
      cards: [
        { id: sms.id, variants: [{ type: 'ordering', prompt: 'Spell SMS', steps: ['esse', 'emme', 'esse'] }] },
        { id: dna.id, variants: [{ type: 'cloze', text: 'no gap' }] }
      ]
    }
    script = async (_prompt, q) => {
      q.init('s')
      q.toolUse('t1', 'update_cards', input)
      const decision = await q.ask('update_cards', input, 't1')
      if ((decision as { behavior: string }).behavior === 'allow') {
        const { text } = await q.callTool('update_cards', input)
        q.toolResult('t1', text)
      }
      q.result('s')
    }
    const chat = controller()
    const { id } = chat.createConversation()
    await chat.send(id, 'Add card types to the Italian deck')
    await until(() => events.some((e) => e.type === 'approval'))
    const preview = (events.find((e) => e.type === 'approval') as { preview: ChangePreview }).preview
    expect(preview).toMatchObject({ title: 'Change 2 cards?', deck: 'Italian', confirmLabel: 'Save 2 cards' })
    expect(preview.details).toContain('Card types for 2 cards: Ordering 1, Cloze 1')
    chat.decide(preview.id, true)
    await until(turnEnded(id))

    const row = all(chat, id).filter((m) => m.role === 'tool').at(-1)!
    expect(row.tool).toMatchObject({
      name: 'update_cards',
      state: 'done',
      deck: 'Italian',
      count: 1,
      cards: [{ id: sms.id, front: 'SMS', detail: 'Ordering' }],
      failures: [{ front: 'DNA', error: expect.stringMatching(/gap/) as string }]
    })
    expect(service.getCard(sms.id).variants).toHaveLength(1)
    // one Undo takes the whole batch back
    chat.undo(row.id, id)
    expect(service.getCard(sms.id).variants).toEqual([])
  })

  it('stops a turn: pending approvals are declined and late events are dropped', async () => {
    const card = service.addCard({ deckId: service.createDeck('Math', null).id, front: '2+2', back: '4', tags: '' })
    let release: () => void = () => {}
    let decision: unknown
    script = async (prompt, q) => {
      if (prompt === 'Next') {
        q.delta('Fresh answer')
        q.result('s')
        return
      }
      q.init('s')
      q.delta('Let me ')
      q.toolUse('t1', 'update_card', { id: card.id, back: 'four' })
      decision = await q.ask('update_card', { id: card.id, back: 'four' }, 't1')
      await new Promise<void>((r) => (release = r))
      // after Stop: whatever the stopped turn still sends is ignored
      q.delta('late text')
      q.result('s', false, 'interrupted')
    }
    const chat = controller()
    const { id } = chat.createConversation()
    await chat.send(id, 'Fix the card')
    await until(() => events.some((e) => e.type === 'approval') && all(chat, id).some((m) => m.role === 'tool'))
    const preview = (events.find((e) => e.type === 'approval') as { preview: ChangePreview }).preview
    expect(preview).toMatchObject({ title: 'Change this card?', confirmLabel: 'Save changes', cancelLabel: 'Keep original' })
    expect(preview.cards).toEqual([{ front: '2+2', back: '4', newBack: 'four' }])

    chat.stop(id)
    expect(queries[0].interrupted).toBe(1)
    await until(() => decision !== undefined)
    expect(decision).toMatchObject({ behavior: 'deny' })
    expect(chat.conversations()[0].running).toBe(false)
    release()
    await new Promise((r) => setTimeout(r, 20))
    expect(events.filter((e) => e.type === 'text').map((e) => (e.type === 'text' ? e.delta : ''))).toEqual(['Let me '])
    const messages = all(chat, id)
    expect(messages.find((m) => m.role === 'assistant')).toMatchObject({ text: 'Let me ', status: 'done' })
    expect(messages.find((m) => m.role === 'tool')?.status).toBe('interrupted')
    expect(messages.some((m) => m.role === 'notice')).toBe(false)
    expect(service.getCard(card.id).back).toBe('4')

    // the stopped turn's process is ended; the conversation goes on in a new one that resumes the session
    expect(queries[0].options.abortController!.signal.aborted).toBe(true)
    events = []
    await chat.send(id, 'Next')
    await until(turnEnded(id))
    expect(all(chat, id).at(-1)).toMatchObject({ role: 'assistant', text: 'Fresh answer' })
    expect(queries).toHaveLength(2)
    expect(queries[1].options.resume).toBe('s')
  })

  it('does not hang the next turn when a stopped turn never sends its result', async () => {
    script = async (prompt, q) => {
      if (prompt === 'Next') {
        q.delta('Fresh answer')
        q.result('s')
        return
      }
      q.init('s')
      q.delta('Thinking')
      // the interrupt lands before Claude Code took the message: no result comes, only later output
      await new Promise((r) => setTimeout(r, 30))
      q.delta(' late')
      q.result('s')
    }
    const chat = controller()
    const { id } = chat.createConversation()
    await chat.send(id, 'Explain enzymes')
    await until(() => events.some((e) => e.type === 'text'))
    chat.stop(id)
    events = []
    await chat.send(id, 'Next')
    await until(turnEnded(id))
    await new Promise((r) => setTimeout(r, 50))
    expect(all(chat, id).map((m) => [m.role, m.text, m.status])).toEqual([
      ['user', 'Explain enzymes', 'done'],
      ['assistant', 'Thinking', 'interrupted'],
      ['user', 'Next', 'done'],
      ['assistant', 'Fresh answer', 'done']
    ])
    expect(chat.conversations()[0].running).toBe(false)
  })

  it('resumes after a stop only once the stopped turn has recorded its interruption', async () => {
    let record: () => void = () => {}
    script = async (prompt, q) => {
      if (prompt === 'Next') {
        q.delta('Fresh answer')
        q.result('s')
        return
      }
      q.interruptRecorded = new Promise((r) => (record = () => r(undefined)))
      q.init('s')
      q.delta('Thinking')
      await new Promise(() => {})
    }
    const chat = controller()
    const { id } = chat.createConversation()
    await chat.send(id, 'Explain enzymes')
    await until(() => events.some((e) => e.type === 'text'))
    chat.stop(id)
    // sent right away: it waits instead of resuming a session the old process still writes to
    events = []
    const sending = chat.send(id, 'Next')
    await new Promise((r) => setTimeout(r, 30))
    expect(queries).toHaveLength(1)
    expect(chat.conversations()[0].running).toBe(true)
    expect(all(chat, id).at(-1)).toMatchObject({ role: 'user', text: 'Next' })
    expect(queries[0].options.abortController!.signal.aborted).toBe(false)

    record()
    await sending
    await until(turnEnded(id))
    expect(queries[0].options.abortController!.signal.aborted).toBe(true)
    expect(queries).toHaveLength(2)
    expect(queries[1].options.resume).toBe('s')
    expect(all(chat, id).at(-1)).toMatchObject({ role: 'assistant', text: 'Fresh answer', status: 'done' })
  })

  it('saves an answer while it streams, so a crash of BrainSpace keeps it', async () => {
    let now = 0
    const tick = () => new Promise((r) => setTimeout(r, 5))
    script = async (_prompt, q) => {
      q.delta('Enzymes ')
      await tick()
      now += 1500
      q.delta('lower the activation energy.')
      await tick()
      now += 200
      q.delta(' Not saved yet')
      await new Promise(() => {})
    }
    const chat = controller(undefined, undefined, () => now)
    const { id } = chat.createConversation()
    await chat.send(id, 'Explain enzymes')
    await until(() => events.filter((e) => e.type === 'text').length === 3)

    // BrainSpace quits without finishing the turn; the next start finds what was saved
    const restarted = controller()
    expect(all(restarted, id).at(-1)).toMatchObject({ role: 'assistant', text: 'Enzymes lower the activation energy.', status: 'interrupted' })
  })

  it('tells the learner to sign in to Claude Code, and keeps the transcript', async () => {
    script = (_prompt, q) => {
      q.emit({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'Not logged in · Please run /login' }] },
        parent_tool_use_id: null,
        error: 'authentication_failed'
      })
      q.result('s', false, 'Not logged in · Please run /login')
    }
    const chat = controller()
    const { id } = chat.createConversation()
    await chat.send(id, 'Explain osmosis')
    await until(turnEnded(id))
    const messages = all(chat, id)
    expect(messages[0]).toMatchObject({ role: 'user', text: 'Explain osmosis' })
    expect(messages.at(-1)).toMatchObject({ role: 'notice', error: 'not_signed_in' })
  })

  it('reports a crash once, without retrying, and starts again on the next message', async () => {
    script = (_prompt, q) => {
      q.delta('Half an')
      q.crash('Claude Code process exited with code 1')
    }
    const chat = controller()
    const { id } = chat.createConversation()
    await chat.send(id, 'Explain entropy')
    await until(turnEnded(id))
    expect(all(chat, id).map((m) => [m.role, m.status, m.error])).toEqual([
      ['user', 'done', undefined],
      ['assistant', 'error', undefined],
      ['notice', 'error', 'crashed']
    ])
    await new Promise((r) => setTimeout(r, 20))
    expect(queries).toHaveLength(1)

    script = (_prompt, q) => q.result('s')
    await chat.send(id, 'Again please')
    await until(() => queries.length === 2)
  })

  it('says when Claude Code is missing or too old, without starting it', async () => {
    let chat = controller(null)
    let { id } = chat.createConversation()
    await chat.send(id, 'Hello')
    expect(all(chat, id).at(-1)).toMatchObject({ role: 'notice', error: 'missing_claude' })
    expect(await chat.claudeStatus()).toMatchObject({ found: false, path: null })

    chat = controller('/usr/local/bin/claude', '1.0.3')
    ;({ id } = chat.createConversation())
    await chat.send(id, 'Hello')
    expect(all(chat, id).at(-1)).toMatchObject({ role: 'notice', error: 'unsupported' })
    expect(sdkLoads).toBe(0)
    expect(await chat.claudeStatus()).toMatchObject({ found: true, version: '1.0.3', error: expect.stringContaining('too old') as string })
  })

  it('keeps conversations: rename, delete, pages of messages, interrupted turns after a restart', () => {
    let chat = controller()
    const { id } = chat.createConversation()
    for (let i = 0; i < 5; i++) store.addChatMessage({ conversation_id: id, role: 'user', text: `m${i}`, status: 'done', data: null, created_at: i })
    store.addChatMessage({ conversation_id: id, role: 'assistant', text: 'half', status: 'running', data: null, created_at: 9 })

    chat = controller()
    const page = chat.messages(id, null, 3)
    expect(page.more).toBe(true)
    expect(page.messages.map((m) => m.text)).toEqual(['m3', 'm4', 'half'])
    expect(page.messages[2].status).toBe('interrupted')
    const older = chat.messages(id, page.messages[0].id, 3)
    expect(older).toMatchObject({ more: false })
    expect(older.messages.map((m) => m.text)).toEqual(['m0', 'm1', 'm2'])

    expect(chat.renameConversation(id, 'Cells').title).toBe('Cells')
    chat.deleteConversation(id)
    expect(chat.conversations()).toEqual([])
    expect(store.chatMessages(id, null, 10)).toEqual([])
  })
})

it('registers every tool for the external MCP server, and all but add_image for the assistant', async () => {
  const names = async (addImage: boolean): Promise<string[]> => {
    const server = new McpServer({ name: 'brainspace', version: '1.0.0' })
    registerTools(server, service, media, () => {}, { addImage })
    const [a, b] = InMemoryTransport.createLinkedPair()
    await server.connect(a)
    const client = new Client({ name: 'test', version: '1.0.0' })
    await client.connect(b)
    return (await client.listTools()).tools.map((t) => t.name)
  }
  expect(await names(true)).toEqual(MCP_TOOLS.map((t) => t.name))
  expect((await names(false)).sort()).toEqual([...CHAT_TOOLS].sort())
})

describe('Claude Code on this computer', () => {
  it('removes credentials, provider routing and parent session settings from its environment', () => {
    expect(chatEnv({ ANTHROPIC_API_KEY: 'a', ANTHROPIC_AUTH_TOKEN: 'b', CLAUDECODE: '1', ANTHROPIC_BASE_URL: 'https://proxy.example', CLAUDE_CODE_SESSION_ID: 'parent', CLAUDE_CODE_MESSAGING_SOCKET: '/socket', CLAUDE_CODE_MESSAGING_TOKEN: 'secret', CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_USE_VERTEX: '1', CLAUDE_CODE_USE_FOUNDRY: '1', ANTHROPIC_MODEL: 'c', PATH: '/bin' })).toEqual({
      ANTHROPIC_MODEL: 'c',
      PATH: '/bin'
    })
  })

  it.each(process.platform === 'win32' ? ['claude.exe', 'claude.cmd'] : ['claude'])('finds %s on PATH, in the usual folders, or where Settings says', (executable) => {
    const at = (...files: string[]) => (file: string) => files.includes(file)
    expect(findClaude({ PATH: ['/a', '/b'].join(delimiter) }, null, at(join('/b', executable)))).toBe(join('/b', executable))
    expect(findClaude({ PATH: '', HOME: '/Users/me' }, null, at(join('/Users/me', '.local', 'bin', executable)))).toBe(join('/Users/me', '.local', 'bin', executable))
    expect(findClaude({ PATH: '/b' }, '/opt/claude', at('/opt/claude', join('/b', executable)))).toBe('/opt/claude')
    expect(findClaude({ PATH: '/b' }, '/nowhere/claude', at(join('/b', executable)))).toBeNull()
  })

  it('uses the npm CLI entrypoint for a Windows command shim without a shell', async () => {
    const shim = join(dir, 'npm', 'claude.cmd')
    const entrypoint = join(dir, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js')
    expect(claudeEntrypoint(shim, (file) => file === entrypoint)).toBe(entrypoint)
    expect(claudeEntrypoint(join(dir, 'claude.exe'), () => false)).toBe(join(dir, 'claude.exe'))
    expect(() => claudeEntrypoint(shim, () => false)).toThrow('native Claude Code executable')

    // Exercise execFile with a script path containing spaces, as in a Windows user directory.
    const script = join(dir, 'fake claude.mjs')
    writeFileSync(script, "if (process.argv[2] !== '--version') process.exit(1); console.log('2.1.226 (Claude Code)')")
    expect(await claudeVersion(script, process.env)).toBe('2.1.226')
  })

  it('words Claude Code’s errors for the learner', () => {
    expect(classifyError('Invalid API key · Please run /login')).toBe('not_signed_in')
    expect(classifyError('Claude AI usage limit reached|1700000000')).toBe('limit')
    expect(classifyError('getaddrinfo ENOTFOUND api.anthropic.com')).toBe('offline')
    expect(classifyError('spawn /usr/local/bin/claude ENOENT')).toBe('missing_claude')
    expect(classifyError('No conversation found with session ID: abc')).toBe('resume_failed')
    expect(classifyError('Claude Code process exited with code 1')).toBe('crashed')
  })
})


const PNG_DATA = 'iVBORw0KGgo='
const draftFile = async (title: string, bytes: Buffer): Promise<ChatFile> => ({ title, ...await storePendingFile(join(media.dir, 'chat-files'), bytes) })
const draftImage = (bytes = Buffer.from(PNG_DATA, 'base64')) => draftFile('Screenshot.png', bytes)
const pdfBytes = async (pages: number): Promise<Buffer> => {
  const pdf = await PDFDocument.create()
  for (let i = 0; i < pages; i++) pdf.addPage()
  return Buffer.from(await pdf.save())
}

it('sends actual image blocks with references, persists metadata, reloads and removes only owned images', async () => {
  script = (_prompt, q) => { q.init('images-session'); q.delta('A diagram.'); q.result('images-session') }
  const chat = controller()
  const { id } = chat.createConversation()
  const deck = service.createDeck('Biology', null)
  const card = service.addCard({ deckId: deck.id, front: '<b>Cell</b>', back: 'Life', tags: '' })
  const pending = await draftImage()
  const sent = await chat.send(id, 'Explain this', [pending, { kind: 'deck', id: deck.id, title: 'Biology' }, { kind: 'card', id: card.id, title: 'Cell' }])
  await until(turnEnded(id))
  const content = queries[0].inputs[0].message.content
  expect(content).toEqual([
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG_DATA } },
    { type: 'text', text: withContext('Explain this', [{ kind: 'deck', id: deck.id, title: 'Biology' }, { kind: 'card', id: card.id, title: 'Cell' }]) }
  ])
  const image = sent.attachments!.find((a) => a.kind === 'image')!
  expect(image).toMatchObject({ kind: 'image', title: 'Screenshot.png', mediaType: 'image/png', size: Buffer.from(PNG_DATA, 'base64').length })
  expect(image.id).toMatch(/^chat-\d+-[a-f0-9-]+\.png$/)
  const file = join(media.dir, 'chat-files', String(image.id))
  expect(readFileSync(file).toString('base64')).toBe(PNG_DATA)
  expect(existsSync(join(media.dir, 'chat-files', pending.id))).toBe(false)
  expect(store.chatMessages(id, null, 10)[0].data).not.toContain(PNG_DATA)
  chat.closeAll()
  const reopened = controller()
  expect(reopened.messages(id).messages[0].attachments).toEqual(sent.attachments)
  expect(existsSync(file)).toBe(true)
  writeFileSync(join(media.dir, 'user-original.png'), Buffer.from(PNG_DATA, 'base64'))
  reopened.deleteConversation(id)
  expect(existsSync(file)).toBe(false)
  expect(existsSync(join(media.dir, 'user-original.png'))).toBe(true)
})

it('allows image-only questions and keeps saved images when Claude cannot start', async () => {
  const chat = controller(null)
  const { id } = chat.createConversation()
  const sent = await chat.send(id, '', [await draftImage()])
  expect(sent.text).toBe('')
  expect(chat.messages(id).messages.some((m) => m.error === 'missing_claude')).toBe(true)
  expect(readdirSync(join(media.dir, 'chat-files'))).toHaveLength(1)
  expect(chat.conversations()[0].title).toBe('Screenshot.png')
})

it('rejects invalid images before saving any message or file', async () => {
  const chat = controller()
  const { id } = chat.createConversation()
  const secret = join(media.dir, 'secret.png')
  writeFileSync(secret, Buffer.from(PNG_DATA, 'base64'))
  const image = await draftImage()
  await expect(chat.send(id, 'Hello', [{ ...image, id: '../secret.png' }])).rejects.toThrow('Attach it again')
  await expect(chat.send(id, 'Hello', [{ ...image, id: `pending-${'0'.repeat(36)}.png` }])).rejects.toThrow('Attach it again')
  await expect(chat.send(id, '', Array.from({ length: 6 }, () => image))).rejects.toThrow('5 files')
  expect(chat.messages(id).messages).toEqual([])
  expect(readdirSync(join(media.dir, 'chat-files'))).toEqual([image.id])
  expect(queries).toEqual([])
})

it('sends a PDF as a document block, saves it with the message, and removes it with the conversation', async () => {
  script = (_prompt, q) => { q.init('pdf-session'); q.delta('A summary.'); q.result('pdf-session') }
  const chat = controller()
  const { id } = chat.createConversation()
  const bytes = await pdfBytes(3)
  const sent = await chat.send(id, '', [await draftFile('Lecture 1.pdf', bytes)])
  await until(turnEnded(id))
  expect(queries[0].inputs[0].message.content).toEqual([
    { type: 'document', title: 'Lecture 1.pdf', source: { type: 'base64', media_type: 'application/pdf', data: bytes.toString('base64') } },
    { type: 'text', text: 'Help me understand the attached files.' }
  ])
  const pdf = sent.attachments![0] as ChatPdf
  expect(pdf).toMatchObject({ kind: 'pdf', title: 'Lecture 1.pdf', mediaType: 'application/pdf', pages: 3, size: bytes.length })
  expect(pdf.id).toMatch(/^chat-\d+-[a-f0-9-]+\.pdf$/)
  expect(chat.conversations()[0].title).toBe('Lecture 1.pdf')
  expect(readdirSync(join(media.dir, 'chat-files'))).toEqual([pdf.id])
  chat.deleteConversation(id)
  expect(readdirSync(join(media.dir, 'chat-files'))).toEqual([])
})

it('refuses a PDF that would take the conversation past the page limit, counting the file and not the window', async () => {
  script = (_prompt, q) => { q.init('pages-session'); q.result('pages-session') }
  const chat = controller()
  const { id } = chat.createConversation()
  await chat.send(id, 'First', [await draftFile('A.pdf', await pdfBytes(60))])
  await until(turnEnded(id))
  const second = { ...await draftFile('B.pdf', await pdfBytes(60)), pages: 1 }
  await expect(chat.send(id, 'Second', [second])).rejects.toThrow('at most 100 PDF pages')
  expect(chat.messages(id).messages.filter((m) => m.role === 'user')).toHaveLength(1)
  expect(existsSync(join(media.dir, 'chat-files', second.id))).toBe(true)
  await chat.send(id, 'A question with no new PDF')
  await until(turnEnded(id))
  expect(queries[0].inputs).toHaveLength(2)
})

describe('AI provider selection', () => {
  it('keeps selection separate from availability and restores a provider when AI is re-enabled', () => {
    let ai = aiSettings(service)
    ai = changeAi(ai, { toggle: 'claude', on: false })
    expect(ai.active).toBe('codex')
    expect(() => changeAi(ai, { active: 'claude' })).toThrow('Enable')
    ai = changeAi(ai, { toggle: 'codex', on: false })
    expect(ai.enabled).toBe(false)
    ai = changeAi(ai, { enabled: true })
    expect(ai.disabled).toEqual(['claude'])
    expect(ai.active).toBe('codex')
  })

  it.skipIf(process.platform === 'win32')('uses the signed-in Codex CLI and sends the prompt through stdin', async () => {
    const executable = join(dir, 'codex')
    writeFileSync(executable, `#!/usr/bin/env node
      if (process.argv[2] === 'app-server') {
        require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
          const { id, method, params } = JSON.parse(line)
          if (method === 'initialized') return
          const result = method === 'initialize' ? {} : params.cursor
            ? { data: [{ model: 'study', displayName: 'Study' }] }
            : { data: [{ model: 'internal', hidden: true }], nextCursor: 'next' }
          console.log(JSON.stringify({ id, result }))
        })
      } else {
        const messages = JSON.parse(require('node:fs').readFileSync(0, 'utf8'))
        console.log(JSON.stringify({ prompt: messages.at(-1).content, args: process.argv.slice(2), home: process.env.CODEX_HOME, hasKey: Boolean(process.env.OPENAI_API_KEY) }))
      }
    `, { mode: 0o700 })
    vi.stubEnv('PATH', dir + delimiter + process.env.PATH)
    vi.stubEnv('OPENAI_API_KEY', 'ignore-this-key')
    const chat = controller()
    try {
      service.setSetting(AI_SETTING, changeAi(aiSettings(service), { addInstance: { kind: 'codex', name: 'Work Codex', home: dir, binary: executable } }))
      const reply = await chat.complete('Explain ATP', {}) as { args: string[] }
      expect(reply).toMatchObject({ prompt: 'Explain ATP', home: dir, hasKey: false })
      expect(reply.args).toEqual(expect.arrayContaining(['exec', '--ephemeral', 'read-only', 'forced_login_method="chatgpt"']))
      expect(reply.args).not.toContain('--model')
      const instanceId = aiSettings(service).active
      service.setSetting(AI_SETTING, changeAi(aiSettings(service), { provider: instanceId, defaultModel: 'preferred' }))
      const generated = await chat.complete('Explain ATP', {}) as { args: string[] }
      expect(generated.args.slice(-3)).toEqual(['--model', 'preferred', '-'])
      expect(await chat.availableModels()).toEqual([{ value: 'study', displayName: 'Study' }])
      const { id } = chat.createConversation()
      await chat.setModel(id, 'study')
      await chat.send(id, 'Explain ATP')
      await until(turnEnded(id))
      const turn = JSON.parse(all(chat, id).at(-1)!.text) as { args: string[] }
      expect(turn.args.slice(-3)).toEqual(['--model', 'study', '-'])
      expect(sdkLoads).toBe(0)
    } finally {
      chat.closeAll()
      vi.unstubAllEnvs()
    }
  })

  it('keeps provider histories separate and sends chat and structured requests to the selected endpoint', async () => {
    const chat = controller()
    const original = chat.createConversation()
    const settings = changeAi(aiSettings(service), {
      add: { name: 'Local model', baseUrl: 'http://localhost:11434/v1/', model: 'study' }, apiKey: 'test-key'
    })
    service.setSetting(AI_SETTING, settings)
    expect(publicAi(settings)).not.toHaveProperty('keys')
    expect(chat.conversations()).toEqual([])
    await expect(chat.send(original.id, 'Private history')).rejects.toThrow('provider')
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true, json: () => Promise.resolve({ choices: [{ message: { content: '{"answer":"ATP"}' } }] })
    } as Response)
    try {
      const { id } = chat.createConversation()
      await chat.send(id, 'Energy?')
      await until(turnEnded(id))
      expect(all(chat, id).at(-1)?.text).toBe('{"answer":"ATP"}')
      await chat.send(id, 'Explain.')
      const request = JSON.parse(fetch.mock.calls[1][1]!.body as string) as { messages: unknown[]; model: string }
      expect(request.model).toBe('study')
      expect(request.messages).toContainEqual({ role: 'user', content: 'Energy?' })
      expect(await chat.complete('Energy?', {})).toEqual({ answer: 'ATP' })
      expect(fetch).toHaveBeenCalledWith('http://localhost:11434/v1/chat/completions', expect.objectContaining({
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-key' }
      }))
      expect(sdkLoads).toBe(0)
      chat.closeAll()
      service.setSetting(AI_SETTING, changeAi(settings, { enabled: false }))
      await expect(chat.send(id, 'Again')).rejects.toThrow('off')
      await expect(chat.complete('Again', {})).rejects.toThrow('off')
      expect(fetch).toHaveBeenCalledTimes(3)
    } finally {
      fetch.mockRestore()
      chat.closeAll()
    }
  })
})
