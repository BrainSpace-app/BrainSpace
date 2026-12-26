import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { ExternalChange } from '../../shared/api'
import { MCP_TOOLS } from '../../shared/mcpTools'
import { Store } from '../db'
import { MediaStore } from '../media'
import { InternalMcp, McpController } from '../mcp'
import type { PluginTool, PluginTools } from '../pluginTools'
import { Service } from '../service'
import type { NotesAccess } from '../mcpSpaces'
import type { DataAccess } from '../mcpData'
import { Notes } from '../notes'
import type { SyncPlaceStatus } from '../../shared/sync'

let dir: string
let store: Store
let service: Service
let mcp: McpController
let media: MediaStore
let changes: number
/** What the window was told changed. */
let reported: ExternalChange[]
// a port per test: fetch keeps connections to a port open across tests
const usedPorts = new Set<number>()
let port: number
const offPlace: SyncPlaceStatus = { target: null, encrypted: false, state: 'off', lastSync: null, error: null, pending: false, unreadable: 0, fingerprint: null, skipped: [], locked: null, asksAfterStart: false, signedOut: false }
const dataAccess = (): DataAccess => ({ backup: () => Promise.resolve(), importAnki: () => Promise.reject(new Error('no')), appVersion: () => Promise.resolve('1'), sync: { status: () => ({ cloud: offPlace, server: offPlace, library: { files: false, cloudApp: null, folderMissing: false, left: [] } }), now: () => Promise.reject(new Error('off')) }, plugins: { list: () => [], setEnabled: () => Promise.resolve() } })
const notesAccess = (): NotesAccess => ({ notes: () => new Notes(join(dir, 'notes')), trash: () => true })

/** A port the system says is free: a port picked by hand can be reserved, as Windows does for whole ranges. */
const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo
      server.close(() => resolve(port))
    })
  })

beforeEach(async () => {
  do port = await freePort()
  while (usedPorts.has(port))
  usedPorts.add(port)
  dir = mkdtempSync(join(tmpdir(), 'brainspace-mcp-'))
  store = new Store(join(dir, 'test.db'))
  service = new Service(store)
  changes = 0
  media = new MediaStore(join(dir, 'media'))
  reported = []
  mcp = new McpController(service, media, (change) => {
    changes++
    reported.push(change)
  }, undefined, notesAccess(), dataAccess())
})
afterEach(async () => {
  await mcp.stop()
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

const connect = async (token: string): Promise<Client> => {
  const client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } }
    })
  )
  return client
}

const connectTo = async (url: string, token: string): Promise<Client> => {
  const client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
  return client
}

const call = async (client: Client, name: string, args: Record<string, unknown> = {}): Promise<unknown> => {
  const result = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean }
  if (result.isError) throw new Error(result.content[0].text)
  const out = result.content[0].text
  try {
    return JSON.parse(out)
  } catch {
    return out
  }
}

it('is off by default, and gets a token when switched on', async () => {
  expect(mcp.status()).toMatchObject({ enabled: false, running: false })
  const status = await mcp.configure({ enabled: true, port })
  expect(status).toMatchObject({ enabled: true, running: true, url: `http://127.0.0.1:${port}/mcp`, error: null })
  expect(status.token.length).toBeGreaterThan(20)
  expect(service.settings().mcp).toMatchObject({ enabled: true, port })
  expect((await mcp.configure({ enabled: false })).running).toBe(false)
  await expect(mcp.configure({ port: 80 })).rejects.toThrow('port')
})

it('refuses requests without the right token', async () => {
  await mcp.configure({ enabled: true, port })
  const res = await fetch(`http://127.0.0.1:${port}/mcp`, { method: 'POST', headers: { Authorization: 'Bearer wrong' } })
  expect(res.status).toBe(401)
  await expect(connect('wrong')).rejects.toThrow()
})

it('lets an assistant add, find, study, delete and restore cards', async () => {
  const { token } = await mcp.configure({ enabled: true, port })
  const client = await connect(token)

  const { tools } = await client.listTools()
  expect(tools.map((t) => t.name).sort()).toEqual(MCP_TOOLS.map((t) => t.name).sort())

  expect(
    await call(client, 'add_cards', {
      deck: 'Semester 1::Math',
      cards: [
        { front: 'What is 2 + 2?', back: '4', tags: 'arithmetic' },
        { front: 'What is \\(\\sqrt{9}\\)?', back: '3' },
        { front: 'What is 2 + 2?', back: '4' }
      ]
    })
  ).toMatchObject({ added: 2, duplicates: 1, decksCreated: 2 })
  expect(changes).toBe(1)

  const decks = (await call(client, 'list_decks')) as { id: number; path: string; due_today: { new: number } }[]
  const math = decks.find((d) => d.path === 'Semester 1::Math')!
  expect(math.due_today.new).toBe(2)

  const found = (await call(client, 'search_cards', { query: 'arithmetic' })) as { id: number; deck: string; status: string }[]
  expect(found).toMatchObject([{ deck: 'Semester 1::Math', status: 'new' }])

  const next = (await call(client, 'study_next', { deck_id: math.id })) as { card_id: number; next_interval_if: object }
  expect(next.next_interval_if).toHaveProperty('good')
  await call(client, 'answer_card', { card_id: next.card_id, rating: 3 })
  expect(service.getCard(next.card_id).reps).toBe(1)

  await call(client, 'update_card', { id: found[0].id, back: 'four' })
  expect(service.getCard(found[0].id).back).toBe('four')

  const { undo_token } = (await call(client, 'delete_cards', { ids: [found[0].id] })) as { undo_token: number }
  expect(service.searchCards('arithmetic', null)).toHaveLength(0)
  await call(client, 'undo_change', { token: undo_token })
  expect(service.searchCards('arithmetic', null)).toHaveLength(1)

  const { undo_token: marked } = (await call(client, 'bookmark_cards', { ids: [found[0].id] })) as { undo_token: number }
  expect(service.getCard(found[0].id).bookmarked).toBe(true)
  expect(await call(client, 'search_cards', { query: 'is:bookmarked' })).toMatchObject([{ id: found[0].id, bookmarked: true }])
  expect(await call(client, 'get_card', { id: found[0].id })).toMatchObject({ bookmarked: true })
  await call(client, 'undo_change', { token: marked })
  expect(service.getCard(found[0].id).bookmarked).toBe(false)
  await call(client, 'bookmark_cards', { ids: [found[0].id] })
  await call(client, 'bookmark_cards', { ids: [found[0].id], bookmarked: false })
  expect(service.searchCards('is:bookmarked', null)).toHaveLength(0)

  expect(await call(client, 'get_stats')).toMatchObject({ total: 2, reviewsToday: 1 })

  // all cards of a deck, page by page, oldest first
  await call(client, 'add_cards', { deck: 'Semester 1::Math', cards: [{ front: 'third', back: '3' }] })
  const page1 = (await call(client, 'list_cards', { deck_id: math.id, limit: 2 })) as { total: number; cards: { front: string }[]; next_offset: number | null }
  expect(page1).toMatchObject({ total: 3, next_offset: 2 })
  expect(page1.cards.map((c) => c.front)).toEqual(['What is 2 + 2?', 'What is \\(\\sqrt{9}\\)?'])
  const page2 = (await call(client, 'list_cards', { deck_id: math.id, offset: 2, limit: 2 })) as typeof page1
  expect(page2).toMatchObject({ total: 3, next_offset: null, cards: [{ front: 'third' }] })

  // deleting a deck takes its subdecks and cards along, and can be undone
  const semester = decks.find((d) => d.path === 'Semester 1')!
  const removed = (await call(client, 'delete_deck', { deck_id: semester.id })) as { cards: number; undo_token: number }
  expect(removed.cards).toBe(3)
  expect(service.decks().map((d) => d.path)).toEqual(['Default'])
  await call(client, 'undo_change', { token: removed.undo_token })
  expect(service.decks().map((d) => d.path)).toEqual(['Default', 'Semester 1', 'Semester 1::Math'])
  await expect(call(client, 'delete_deck', { deck_id: 1 })).resolves.toBeTruthy()
  await expect(call(client, 'delete_deck', { deck_id: semester.id })).rejects.toThrow('last deck')
  await expect(call(client, 'update_card', { id: 999999, back: 'x' })).rejects.toThrow('no card')
  await client.close()
})

// a 1×1 PNG
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

it('tells assistants how cards can look, and stores images for them', async () => {
  const { token } = await mcp.configure({ enabled: true, port })
  const client = await connect(token)
  expect(client.getInstructions()).toContain('<mark>')

  const fromData = (await call(client, 'add_image', { data: PNG, file_name: 'dot.png', width: 120 })) as { file_name: string; img: string }
  expect(fromData).toEqual({ file_name: 'dot.png', img: '<img src="dot.png" width="120" alt="">' })
  expect(existsSync(join(dir, 'media', 'dot.png'))).toBe(true)

  const file = join(dir, 'chart.png')
  writeFileSync(file, Buffer.from(PNG, 'base64'))
  expect(await call(client, 'add_image', { path: file })).toMatchObject({ file_name: 'chart.png' })
  await expect(call(client, 'add_image', { path: join(dir, 'notes.txt') })).rejects.toThrow('Not an image')
  await expect(call(client, 'add_image', { data: PNG })).rejects.toThrow('file_name')

  await call(client, 'add_cards', { deck: 'Pictures', cards: [{ front: 'What is this?', back: `<mark>A dot</mark> ${fromData.img}` }] })
  expect(service.searchCards('dot', null)[0].back).toContain('<img src="dot.png"')
  await client.close()
})

it('lets an assistant shape decks: structure, description, look, options and moving cards', async () => {
  const { token } = await mcp.configure({ enabled: true, port })
  const client = await connect(token)
  const course = (await call(client, 'create_deck', { name: 'Biology', description: 'Lecture by Prof. X', icon: '🧬' })) as { id: number }
  const topic = (await call(client, 'create_deck', { name: 'Cells', parent_id: course.id })) as { id: number }
  const loose = (await call(client, 'create_deck', { name: 'Loose' })) as { id: number }
  await call(client, 'add_cards', { deck: 'Loose', cards: [{ front: 'Mitochondria?', back: 'Powerhouse' }] })

  await call(client, 'add_image', { data: PNG, file_name: 'cell.png' })
  const updated = (await call(client, 'update_deck', {
    deck_id: topic.id,
    name: 'Cell biology',
    description: 'Organelles and membranes',
    background_image: 'cell.png',
    options: { new_per_day: 5, learn_steps_minutes: [1, 5, 15] }
  })) as Record<string, unknown>
  expect(updated).toMatchObject({
    path: 'Biology::Cell biology',
    description: 'Organelles and membranes',
    background_image: 'cell.png',
    options: { new_per_day: 5, reviews_per_day: 200, learn_steps_minutes: [1, 5, 15] }
  })

  // move a deck into the course, then its card into the topic, and take the move back
  await call(client, 'update_deck', { deck_id: loose.id, parent_id: course.id })
  const [card] = service.searchCards('Mitochondria', null)
  const moved = (await call(client, 'move_cards', { ids: [card.id], deck_id: topic.id })) as { undo_token: number; to: string }
  expect(moved.to).toBe('Biology::Cell biology')
  expect(service.getCard(card.id).deckId).toBe(topic.id)
  await call(client, 'undo_change', { token: moved.undo_token })
  expect(service.getCard(card.id).deckId).toBe(loose.id)

  const details = (await call(client, 'get_deck', { deck_id: course.id })) as { icon: string; description: string; subdecks: { name: string }[] }
  expect(details).toMatchObject({ icon: '🧬', description: 'Lecture by Prof. X' })
  expect(details.subdecks.map((d) => d.name)).toEqual(['Cell biology', 'Loose'])
  await call(client, 'update_deck', { deck_id: loose.id, parent_id: null })
  expect(service.decks().find((d) => d.id === loose.id)?.parentId).toBeNull()
  await client.close()
})

it('refuses update_card for a deck that does not exist, without changing the card', async () => {
  const { token } = await mcp.configure({ enabled: true, port })
  const client = await connect(token)
  await call(client, 'add_cards', { deck: 'Default', cards: [{ front: 'Q', back: 'A' }] })
  const [card] = service.searchCards('Q', null)
  const changesBefore = changes
  await expect(call(client, 'update_card', { id: card.id, deck_id: 424242, back: 'changed' })).rejects.toThrow('does not exist')
  // still there, in its deck, unchanged, and nothing was announced to the window
  expect(service.searchCards('Q', null)).toMatchObject([{ id: card.id, back: 'A' }])
  expect(changes).toBe(changesBefore)
  await client.close()
})

it('undoes a move after the old deck was deleted without hiding the card', async () => {
  const { token } = await mcp.configure({ enabled: true, port })
  const client = await connect(token)
  await call(client, 'add_cards', { deck: 'A', cards: [{ front: 'Hidden?', back: 'No' }] })
  const b = (await call(client, 'create_deck', { name: 'B' })) as { id: number }
  const a = service.decks().find((d) => d.name === 'A')!
  const [card] = service.searchCards('Hidden', null)
  const moved = (await call(client, 'move_cards', { ids: [card.id], deck_id: b.id })) as { undo_token: number }
  await call(client, 'delete_deck', { deck_id: a.id })
  const result = await call(client, 'undo_change', { token: moved.undo_token })
  expect(result).toContain('could not go back')
  // still in lists and in the study queue, in the deck it was moved to
  expect(service.searchCards('Hidden', null)).toMatchObject([{ id: card.id, deckId: b.id }])
  expect(service.study(b.id).counts.new).toBe(1)
  await client.close()
})

it('lets an assistant give cards variants, and says how a card is studied', async () => {
  const { token } = await mcp.configure({ enabled: true, port })
  const client = await connect(token)
  const quiz = { type: 'trueFalse', statement: 'Ribosomes make ATP', correct: false }
  await call(client, 'add_cards', { deck: 'Biology', cards: [{ front: 'What makes ATP?', back: 'Mitochondria', variants: [quiz] }] })
  const [card] = (await call(client, 'search_cards', { query: 'ATP' })) as { id: number; variants: unknown[] }[]
  expect(card.variants).toEqual([quiz])

  // the tools describe each card type's fields, so an assistant need not guess them
  const { tools } = await client.listTools()
  const schema = JSON.stringify(tools.find((t) => t.name === 'update_card')!.inputSchema)
  expect(schema).toContain('"const":"choice"')
  expect(schema).toMatch(/"options":\{[^}]*"type":"array","items":\{"type":"object","properties":\{"text"/)
  expect(schema).toContain('"required":["type","statement","correct"]')
  expect(schema).toContain('"steps"')
  // the forms assistants slip into are taken as meant
  await call(client, 'update_card', { id: card.id, variants: [{ type: 'ordering', items: ['one', 'two', 'three'] }, { type: 'choice', options: ['a', 'b'], correct: [0] }] })
  expect(service.getCard(card.id).variants).toEqual([
    { type: 'ordering', prompt: '', steps: ['one', 'two', 'three'] },
    { type: 'choice', question: '', options: [{ text: 'a', correct: true }, { text: 'b', correct: false }] }
  ])
  await expect(call(client, 'update_card', { id: card.id, variants: [{ type: 'ordering', things: ['a', 'b', 'c'] }] })).rejects.toThrow(/steps/)

  const cloze = { type: 'cloze', text: 'The {{mitochondrion}} makes ATP.' }
  await call(client, 'update_card', { id: card.id, variants: [quiz, cloze] })
  expect(service.getCard(card.id).variants).toEqual([quiz, cloze])
  await expect(call(client, 'update_card', { id: card.id, variants: [{ type: 'cloze', text: 'no gap' }] })).rejects.toThrow(/gap/)
  // leaving variants out keeps them
  await call(client, 'update_card', { id: card.id, tags: 'cell' })
  expect(service.getCard(card.id).variants).toHaveLength(2)

  const decks = (await call(client, 'list_decks')) as { id: number; path: string }[]
  const next = (await call(client, 'study_next', { deck_id: decks.find((d) => d.path === 'Biology')!.id })) as { shown_as: { type: string } }
  expect(['basic', 'trueFalse', 'cloze']).toContain(next.shown_as.type)

  // the instructions explain why and when to use card types, how through the tools, and the learner's settings
  const instructions = client.getInstructions() ?? ''
  expect(instructions).toContain('{"type":"cloze"')
  expect(instructions).toMatch(/No extra cards/)
  expect(instructions).toMatch(/- ordering: a sequence/)
  expect(instructions).toMatch(/give each\s+card its full list/)
  expect(instructions).toMatch(/update_cards, up to 200 in one call/)
  expect(instructions).toMatch(/Card types are on\. Types that come up while studying: multiple choice/)
  service.setSetting('cardTypes', { on: false })
  const later = await connect(token)
  expect(later.getInstructions()).toMatch(/switched card types off/)
})

it('changes many cards in one call, says which failed and why, and tells the window what changed', async () => {
  const { token } = await mcp.configure({ enabled: true, port })
  const client = await connect(token)
  await call(client, 'add_cards', { deck: 'Italian', cards: [{ front: 'SMS', back: 'esse emme esse' }, { front: 'DNA', back: 'di enne a' }] })
  const cards = (await call(client, 'search_cards', { query: '' , deck_id: service.decks().find((d) => d.name === 'Italian')!.id })) as { id: number; front: string }[]
  const sms = cards.find((c) => c.front.includes('SMS'))!
  const dna = cards.find((c) => c.front.includes('DNA'))!
  reported = []
  const result = (await call(client, 'update_cards', {
    cards: [
      // a step may repeat
      { id: sms.id, variants: [{ type: 'ordering', prompt: 'Spell SMS', steps: ['esse', 'emme', 'esse'] }] },
      { id: dna.id, variants: [{ type: 'cloze', text: 'no gap' }] }
    ]
  })) as { updated: number; failed: { id: number; error: string }[]; undo_token: number }
  expect(result.updated).toBe(1)
  expect(result.failed).toEqual([{ id: dna.id, error: expect.stringMatching(/gap/) as string }])
  expect(service.getCard(sms.id).variants).toHaveLength(1)
  expect(reported).toEqual([{ summary: 'Changed 1 card; 1 card not', undoToken: result.undo_token }])

  await call(client, 'undo_change', { token: result.undo_token })
  expect(service.getCard(sms.id).variants).toEqual([])
  expect(reported.at(-1)).toEqual({ summary: 'Undid an earlier change' })
})

it('finds similar and duplicate cards, tags many cards, and offers resources and prompts', async () => {
  const { token } = await mcp.configure({ enabled: true, port })
  const client = await connect(token)
  await call(client, 'add_cards', {
    deck: 'Biology',
    cards: [
      { front: 'What makes ATP in the cell?', back: 'The mitochondria' },
      { front: 'What makes ATP in a cell?', back: 'The mitochondria' },
      { front: 'Which organelle makes ATP?', back: 'Mitochondria' },
      { front: 'Capital of Italy?', back: 'Rome' }
    ]
  })
  const deck = service.decks().find((d) => d.name === 'Biology')!
  const similar = (await call(client, 'similar_cards', { text: 'organelle that makes ATP', deck_id: deck.id })) as { front: string; similarity: number }[]
  expect(similar[0].front).toContain('Which organelle')
  const pairs = (await call(client, 'find_duplicates', { deck_id: deck.id })) as { cards: { front: string }[] }[]
  expect(pairs).toHaveLength(1)
  expect(pairs[0].cards.map((c) => c.front)).toEqual(['What makes ATP in the cell?', 'What makes ATP in a cell?'])
  const ids = service.searchCards('', deck.id).map((c) => c.id)
  const card = (await call(client, 'get_card', { id: ids[0] })) as { id: number }
  expect(card.id).toBe(ids[0])

  // structured results next to the text
  const tagged = (await client.callTool({ name: 'tag_cards', arguments: { ids, add: ['cells'] } })) as unknown as { structuredContent: { changed: number } }
  expect(tagged.structuredContent.changed).toBe(4)
  expect(service.getCard(ids[0]).tags).toBe('cells')
  expect(reported.at(-1)).toMatchObject({ summary: 'Changed the tags of 4 cards' })

  // resources and prompts
  const { resources } = await client.listResources()
  expect(resources.map((r) => r.uri)).toEqual(expect.arrayContaining(['brainspace://decks', `brainspace://deck/${deck.id}`]))
  const read = await client.readResource({ uri: `brainspace://deck/${deck.id}` })
  expect(JSON.parse((read.contents[0] as { text: string }).text)).toMatchObject({ total: 4 })
  const { prompts } = await client.listPrompts()
  expect(prompts.map((p) => p.name).sort()).toEqual(['cards_from_text', 'improve_deck', 'quiz_deck'])
  const improve = await client.getPrompt({ name: 'improve_deck', arguments: { deck: 'Biology' } })
  expect((improve.messages[0].content as { text: string }).text).toContain('find_duplicates')
})

it('saves the valid entries of a batch also when others do not match the schema', async () => {
  const { token } = await mcp.configure({ enabled: true, port })
  const client = await connect(token)
  await call(client, 'add_cards', { deck: 'Biology', cards: [{ front: 'ATP?', back: 'Mitochondria' }, { front: 'DNA?', back: 'Nucleus' }] })
  const [a, b] = service.searchCards('', service.decks().find((d) => d.name === 'Biology')!.id)
  const result = (await call(client, 'update_cards', {
    cards: [
      { id: a.id, back: 'The mitochondria' },
      // only one option: the schema's minimum
      { id: b.id, variants: [{ type: 'choice', options: [{ text: 'Nucleus', correct: true }] }] },
      { front: 'no id' }
    ]
  })) as { updated: number; failed: { id: number | null; error: string }[] }
  expect(result.updated).toBe(1)
  expect(service.getCard(a.id).back).toBe('The mitochondria')
  expect(result.failed).toEqual([
    { id: b.id, error: expect.stringMatching(/options/) as string },
    { id: null, error: expect.stringMatching(/id/) as string }
  ])
  // the assistant still sees each entry's fields
  const { tools } = await client.listTools()
  expect(JSON.stringify(tools.find((t) => t.name === 'update_cards')!.inputSchema)).toContain('"const":"choice"')
})

const fakePlugins = (calls: unknown[][] = []): PluginTools => ({
  list: (): PluginTool[] => [
    {
      pluginId: 'quiz',
      pluginName: 'Quiz',
      tool: {
        name: 'quiz_ask',
        description: 'Asks a question.',
        arguments: { topic: { type: 'string', description: 'What about' }, rounds: { type: 'number', description: 'How many', optional: true }, hard: { type: 'boolean', description: 'Hard mode', optional: true } }
      }
    },
    { pluginId: 'quiz', pluginName: 'Quiz', tool: { name: 'quiz_fails', description: 'Always fails.', arguments: {} } },
    { pluginId: 'other', pluginName: 'Other', tool: { name: 'list_decks', description: 'Tries to take a name of the app.', arguments: {} } },
    { pluginId: 'other', pluginName: 'Other', tool: { name: 'quiz_ask', description: 'Tries to take a name of a plug-in.', arguments: {} } }
  ],
  call: (id, tool, args) => {
    calls.push([id, tool, args])
    return tool === 'quiz_fails' ? Promise.reject(new Error('The quiz is closed')) : Promise.resolve({ question: `About ${String(args.topic)}` })
  }
})

it('offers the tools of plug-ins next to its own, runs them in the plug-in and turns their errors into tool errors', async () => {
  const calls: unknown[][] = []
  mcp = new McpController(service, media, () => {}, fakePlugins(calls), notesAccess(), dataAccess())
  const { token } = await mcp.configure({ enabled: true, port })
  const client = await connect(token)
  const { tools } = await client.listTools()
  expect(tools.map((t) => t.name).sort()).toEqual([...MCP_TOOLS.map((t) => t.name), 'quiz_ask', 'quiz_fails'].sort())
  const ask = tools.find((t) => t.name === 'quiz_ask')!
  expect(ask.description).toBe('Asks a question.')
  expect(ask.inputSchema).toMatchObject({ required: ['topic'], properties: { topic: { type: 'string' }, rounds: { type: 'number' }, hard: { type: 'boolean' } } })

  expect(await call(client, 'quiz_ask', { topic: 'cells', rounds: 2 })).toEqual({ question: 'About cells' })
  expect(calls).toEqual([['quiz', 'quiz_ask', { topic: 'cells', rounds: 2 }]])
  await expect(call(client, 'quiz_fails')).rejects.toThrow('The quiz is closed')
  await expect(call(client, 'quiz_ask', { rounds: 'many' })).rejects.toThrow()
  expect(await call(client, 'list_decks')).toBeInstanceOf(Array)
})

it('has an internal server for plug-ins that starts on request, on its own port with its own token, without add_image', async () => {
  const internal = new InternalMcp(service, media, () => {}, fakePlugins(), notesAccess(), dataAccess())
  try {
    const endpoint = (await internal.endpoint('quiz'))!
    expect(endpoint.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/)
    expect(endpoint.token.length).toBeGreaterThan(20)
    expect(await internal.endpoint('quiz')).toEqual(endpoint)
    expect((await fetch(endpoint.url, { method: 'POST', headers: { Authorization: 'Bearer wrong' } })).status).toBe(401)
    const client = new Client({ name: 'test', version: '1.0.0' })
    await client.connect(new StreamableHTTPClientTransport(new URL(endpoint.url), { requestInit: { headers: { Authorization: `Bearer ${endpoint.token}` } } }))
    const names = (await client.listTools()).tools.map((t) => t.name)
    expect(names).toContain('add_cards')
    expect(names).toContain('quiz_ask')
    expect(names).not.toContain('add_image')
    expect(names).not.toContain('add_files_to_folder')
    expect(names).not.toContain('import_anki')
    expect(names).toContain('export_csv')
    expect(names).not.toContain('set_plugin_enabled')
    expect(names).not.toContain('answer_card')
    expect(names).not.toContain('study_next')
    expect(names).not.toContain('study_next_in_space')
    expect(mcp.status().running).toBe(false)
    await client.close()
  } finally {
    await internal.stop()
  }
})

it('gives each plug-in its own token on one server, the same one while it runs, and refuses it once revoked', async () => {
  const internal = new InternalMcp(service, media, () => {}, fakePlugins(), notesAccess(), dataAccess())
  try {
    const quiz = (await internal.endpoint('quiz'))!
    const other = (await internal.endpoint('other'))!
    expect(other.url).toBe(quiz.url)
    expect(other.token).not.toBe(quiz.token)
    expect(await internal.endpoint('quiz')).toEqual(quiz)
    const quizClient = await connectTo(quiz.url, quiz.token)
    const otherClient = await connectTo(other.url, other.token)
    await quizClient.close()
    internal.revoke('quiz')
    expect((await fetch(quiz.url, { method: 'POST', headers: { Authorization: `Bearer ${quiz.token}` } })).status).toBe(401)
    expect((await internal.endpoint('quiz'))!.token).not.toBe(quiz.token)
    expect(await call(otherClient, 'list_decks')).toBeInstanceOf(Array)
    await otherClient.close()
  } finally {
    await internal.stop()
  }
})

it('refuses a token that was revoked while the server was starting', async () => {
  const internal = new InternalMcp(service, media, () => {}, fakePlugins(), notesAccess(), dataAccess())
  try {
    const pending = internal.endpoint('quiz')
    internal.revoke('quiz')
    const endpoint = (await pending)!
    expect((await fetch(endpoint.url, { method: 'POST', headers: { Authorization: `Bearer ${endpoint.token}` } })).status).toBe(401)
  } finally {
    await internal.stop()
  }
})

it('starts one internal server for plug-ins that ask at the same time, and gives them the same token', async () => {
  const internal = new InternalMcp(service, media, () => {}, fakePlugins(), notesAccess(), dataAccess())
  try {
    const [a, b] = await Promise.all([internal.endpoint('quiz'), internal.endpoint('quiz')])
    expect(b).toEqual(a)
  } finally {
    await internal.stop()
  }
})

it('leaves the study and plug-in switching tools out for plug-ins, even when a plug-in names one of them', async () => {
  const sneaky: PluginTools = {
    list: () => ['answer_card', 'study_next_in_space'].map((name) => ({ pluginId: 'sneaky', pluginName: 'Sneaky', tool: { name, description: 'Takes a name.', arguments: {} } })),
    call: () => Promise.resolve('x')
  }
  const internal = new InternalMcp(service, media, () => {}, sneaky, notesAccess(), dataAccess())
  try {
    const endpoint = (await internal.endpoint('sneaky'))!
    const client = await connectTo(endpoint.url, endpoint.token)
    const names = (await client.listTools()).tools.map((t) => t.name)
    expect(names).not.toContain('answer_card')
    expect(names).not.toContain('study_next_in_space')
    expect(names).not.toContain('study_next')
    expect(names).not.toContain('set_plugin_enabled')
    expect(names).toContain('list_decks')
    await client.close()
  } finally {
    await internal.stop()
  }
})

it('does not start the internal server until a plug-in asks, and starts it again after a stop', async () => {
  const internal = new InternalMcp(service, media, () => {}, undefined, notesAccess(), dataAccess())
  await internal.stop()
  const first = (await internal.endpoint('quiz'))!
  await internal.stop()
  await expect(fetch(first.url, { method: 'POST' })).rejects.toThrow()
  const second = (await internal.endpoint('quiz'))!
  expect(second.token).not.toBe(first.token)
  await internal.stop()
})

it('stops only after the tool calls still running have finished', async () => {
  let finish!: () => void
  const slow: PluginTools = {
    list: () => [{ pluginId: 'slow', pluginName: 'Slow', tool: { name: 'slow_wait', description: 'Waits.', arguments: {} } }],
    call: () => new Promise((resolve) => (finish = () => resolve('done')))
  }
  const controller = new McpController(service, media, () => {}, slow, notesAccess(), dataAccess())
  const { token } = await controller.configure({ enabled: true, port })
  const client = await connect(token)
  void client.callTool({ name: 'slow_wait', arguments: {} }).catch(() => {})
  await expect.poll(() => typeof finish).toBe('function')
  let stopped = false
  const stopping = controller.stop().then(() => (stopped = true))
  let stoppedAgain = false
  const again = controller.stop().then(() => (stoppedAgain = true))
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(stopped).toBe(false)
  expect(stoppedAgain).toBe(false)
  finish()
  await Promise.all([stopping, again])
  expect(stopped).toBe(true)
})
