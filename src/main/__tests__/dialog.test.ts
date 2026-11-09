import type { Options, Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk/core'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AgentSdk } from '../chat'
import { ClaudeTurns, jsonIn } from '../claudeTurns'
import { Store } from '../db'
import { DEFAULT_DIALOG, DialogController, PRIVATE_SETTINGS, SYSTEM_PROMPT } from '../dialog'
import { MediaStore } from '../media'
import { Service } from '../service'

// A fake Agent SDK: each query answers every message the quiz sends with `reply`, the way Claude Code would.

type Reply = (text: string, message: SDKUserMessage) => SDKMessage[] | Promise<SDKMessage[]> | 'hang'

class FakeQuery {
  private queue: SDKMessage[] = []
  private waiting: ((r: IteratorResult<SDKMessage>) => void) | null = null
  private ended = false
  inputs: SDKUserMessage[] = []
  closed = false

  constructor(
    readonly options: Options,
    prompt: AsyncIterable<SDKUserMessage>,
    reply: () => Reply
  ) {
    void (async () => {
      for await (const m of prompt) {
        this.inputs.push(m)
        const content = m.message.content
        const text = typeof content === 'string' ? content : content.filter((b) => b.type === 'text').map((b) => ('text' in b ? b.text : '')).join('')
        const out = await reply()(text, m)
        if (out !== 'hang') for (const message of out) this.emit(message)
      }
      this.end()
    })()
  }

  private emit(m: SDKMessage): void {
    if (this.waiting) {
      this.waiting({ value: m, done: false })
      this.waiting = null
    } else this.queue.push(m)
  }

  end(): void {
    this.ended = true
    this.waiting?.({ value: undefined, done: true })
    this.waiting = null
  }

  close(): void {
    this.closed = true
    this.end()
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKMessage> {
    return {
      next: () => {
        const m = this.queue.shift()
        if (m) return Promise.resolve({ value: m, done: false })
        if (this.ended) return Promise.resolve({ value: undefined, done: true })
        return new Promise((resolve) => (this.waiting = resolve))
      }
    }
  }
}

const answer = (result: string): SDKMessage[] => [{ type: 'result', subtype: 'success', is_error: false, result } as unknown as SDKMessage]
const failed = (text: string): SDKMessage[] => [{ type: 'result', subtype: 'success', is_error: true, result: text } as unknown as SDKMessage]

let dir: string
let store: Store
let service: Service
let media: MediaStore
let queries: FakeQuery[]
let reply: Reply
let claude: { found: boolean; path: string | null; error: string | null }

const sdk: AgentSdk = {
  query: ({ prompt, options }) => {
    const q = new FakeQuery(options!, prompt as AsyncIterable<SDKUserMessage>, () => reply)
    queries.push(q)
    return q as unknown as Query
  },
  createSdkMcpServer: () => {
    throw new Error('not used')
  }
}

const deps = (extra: Partial<{ timeoutMs: number }> = {}) => ({
  loadSdk: () => Promise.resolve(sdk),
  claude: () => Promise.resolve(claude),
  env: { PATH: '/usr/bin', HOME: '/Users/me', ANTHROPIC_API_KEY: 'sk-secret', ANTHROPIC_AUTH_TOKEN: 'tok' },
  workDir: join(dir, 'assistant'),
  speechHelper: () => null,
  ...extra
})

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-dialog-'))
  store = new Store(join(dir, 'test.db'))
  service = new Service(store)
  media = new MediaStore(join(dir, 'media'))
  queries = []
  reply = () => answer('{}')
  claude = { found: true, path: '/usr/local/bin/claude', error: null }
})
afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('the voice quiz with Claude Code', () => {
  it('words a question and grades an answer through one Claude Code process', async () => {
    const deck = service.createDeck('Biology', null)
    const card = service.addCard({ deckId: deck.id, front: 'What is <b>osmosis</b>?', back: 'Water moving through a membrane', tags: '' })
    reply = (text) =>
      text.startsWith('TASK: QUESTION')
        ? answer('```json\n{"question": "What is osmosis?", "language": "en"}\n```')
        : answer('Here you go: {"rating": 3, "feedback": "Right, water moves through the membrane."}')
    const dialog = new DialogController(service, media, deps())

    const q = await dialog.question(card.id, deck.id)
    expect(q).toEqual({ question: 'What is osmosis?', language: 'en' })
    const g = await dialog.grade(card.id, q.question, 'water going through a membrane')
    expect(g).toEqual({ rating: 3, feedback: 'Right, water moves through the membrane.' })

    expect(queries).toHaveLength(1)
    const sent = queries[0].inputs.map((m) => m.message.content as string)
    expect(sent[0]).toMatch(/^TASK: QUESTION\n\nFront:\nWhat is osmosis\?\n\nBack:\nWater moving/)
    expect(sent[1]).toMatch(/^TASK: GRADE\n[\s\S]*Student's answer: water going through a membrane$/)
    dialog.end()
    expect(queries[0].closed).toBe(true)
  })

  it('runs on the subscription: no API key, no tools, no settings, no saved session', async () => {
    reply = () => answer('{"question": "Q?", "language": "de"}')
    const deck = service.createDeck('Deck', null)
    const card = service.addCard({ deckId: deck.id, front: 'a', back: 'b', tags: '' })
    await new DialogController(service, media, deps()).question(card.id, deck.id)
    const o = queries[0].options
    expect(o.env).not.toHaveProperty('ANTHROPIC_API_KEY')
    expect(o.env).not.toHaveProperty('ANTHROPIC_AUTH_TOKEN')
    expect(o.pathToClaudeCodeExecutable).toBe('/usr/local/bin/claude')
    expect(o).toMatchObject({ model: 'haiku', tools: [], settingSources: [], strictMcpConfig: true, persistSession: false, systemPrompt: SYSTEM_PROMPT })
  })

  it('starts a new process when the model changes', async () => {
    reply = () => answer('{"question": "Q?", "language": "en"}')
    const deck = service.createDeck('Deck', null)
    const card = service.addCard({ deckId: deck.id, front: 'a', back: 'b', tags: '' })
    const dialog = new DialogController(service, media, deps())
    await dialog.question(card.id, deck.id)
    await dialog.configure({ model: 'sonnet' })
    await dialog.question(card.id, deck.id)
    expect(queries.map((q) => q.options.model)).toEqual(['haiku', 'sonnet'])
    expect(queries[0].closed).toBe(true)
  })

  it('passes no model for Claude Code\'s default, as the assistant does', async () => {
    reply = () => answer('{"question": "Q?", "language": "en"}')
    const deck = service.createDeck('Deck', null)
    const card = service.addCard({ deckId: deck.id, front: 'a', back: 'b', tags: '' })
    const dialog = new DialogController(service, media, deps())
    await dialog.configure({ model: 'default' })
    await dialog.question(card.id, deck.id)
    expect(queries[0].options).not.toHaveProperty('model')
  })

  it('says in words what is wrong with Claude Code', async () => {
    const deck = service.createDeck('Deck', null)
    const card = service.addCard({ deckId: deck.id, front: 'a', back: 'b', tags: '' })
    reply = () => failed('Not logged in · Please run /login')
    await expect(new DialogController(service, media, deps()).question(card.id, deck.id)).rejects.toThrow(/not signed in/)

    claude = { found: false, path: null, error: null }
    const dialog = new DialogController(service, media, deps())
    await expect(dialog.question(card.id, deck.id)).rejects.toThrow(/not installed/)
    expect(await dialog.status()).toMatchObject({ claudeReady: false, claudeProblem: 'Claude Code is not installed.' })
  })

  it('gives up on a turn that takes too long, and starts over with the next', async () => {
    const deck = service.createDeck('Deck', null)
    const card = service.addCard({ deckId: deck.id, front: 'a', back: 'b', tags: '' })
    reply = () => 'hang'
    const dialog = new DialogController(service, media, deps({ timeoutMs: 30 }))
    await expect(dialog.question(card.id, deck.id)).rejects.toThrow(/too long/)
    reply = () => answer('{"question": "Again?", "language": "en"}')
    expect((await dialog.question(card.id, deck.id)).question).toBe('Again?')
    expect(queries).toHaveLength(2)
  })

  it('sends card images only when allowed', async () => {
    const name = media.saveImage('pic.png', new Uint8Array(Buffer.from('fake png')))
    const deck = service.createDeck('Deck', null)
    const card = service.addCard({ deckId: deck.id, front: `Name this <img src="${name}">`, back: 'A cell', tags: '' })
    reply = () => answer('{"question": "What is shown?", "language": "en"}')
    const dialog = new DialogController(service, media, deps())
    await dialog.question(card.id, deck.id)
    expect(typeof queries[0].inputs[0].message.content).toBe('string')

    await dialog.configure({ sendImages: true })
    await dialog.question(card.id, deck.id)
    const content = queries[0].inputs[1].message.content as { type: string; source?: { media_type: string } }[]
    expect(content.map((b) => b.type)).toEqual(['image', 'text'])
    expect(content[0].source?.media_type).toBe('image/png')
  })

  it('moves settings from the OpenAI days over, and deletes the old key', async () => {
    service.setSetting('dialog', { model: 'gpt-5.4-nano', engine: 'openai', openaiVoice: 'coral', language: 'de', voice: null, rate: 1.15, sendImages: false })
    service.setSetting('dialogKey', 'sk-old-key')
    const status = await new DialogController(service, media, deps()).status()
    expect(status).toMatchObject({ model: 'haiku', engine: 'system', language: 'de', rate: 1.15, claudeReady: true, speechAvailable: false })
    expect(status).not.toHaveProperty('openaiVoice')
    expect(service.settings().dialogKey).toBeNull()
    expect(PRIVATE_SETTINGS).toEqual(['dialogKey'])
    // models of Claude Code stay, also ones the app does not know
    await new DialogController(service, media, deps()).configure({ model: 'claude-fable-5-1[1m]' })
    expect((await new DialogController(service, media, deps()).status()).model).toBe('claude-fable-5-1[1m]')
    expect(DEFAULT_DIALOG.model).toBe('haiku')
  })
})

describe('jsonIn', () => {
  it('finds the JSON in a reply', () => {
    expect(jsonIn<{ a: number }>('{"a": 1}')).toEqual({ a: 1 })
    expect(jsonIn<{ a: number }>('Sure!\n```json\n{"a": 2}\n```')).toEqual({ a: 2 })
    expect(jsonIn('no json here')).toEqual({})
    expect(jsonIn('{broken')).toEqual({})
  })
})

describe('ClaudeTurns', () => {
  it('answers turns one after another, each with its own reply', async () => {
    let n = 0
    reply = async (text) => {
      // the first turn is slower than the second: the answers must still match their messages
      await new Promise((r) => setTimeout(r, text === 'first' ? 20 : 0))
      return answer(`reply ${++n} to ${text}`)
    }
    const turns = new ClaudeTurns(deps(), 'system')
    const [a, b] = await Promise.all([turns.ask('first', 'haiku'), turns.ask('second', 'haiku')])
    expect([a, b]).toEqual(['reply 1 to first', 'reply 2 to second'])
    turns.close()
  })
})
