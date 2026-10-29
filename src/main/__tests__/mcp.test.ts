import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { MCP_TOOLS } from '../../shared/mcpTools'
import { Store } from '../db'
import { McpController } from '../mcp'
import { Service } from '../service'

let dir: string
let store: Store
let service: Service
let mcp: McpController
let changes: number
// a port per test: fetch keeps connections to a port open across tests
const firstPort = 40000 + Math.floor(Math.random() * 20000)
let tests = 0
let port: number

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-mcp-'))
  store = new Store(join(dir, 'test.db'))
  service = new Service(store)
  changes = 0
  port = firstPort + tests++
  mcp = new McpController(service, () => changes++)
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
