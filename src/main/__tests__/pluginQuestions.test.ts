import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginInfo, PluginQuestion } from '../../shared/plugins'
import { Store } from '../db'
import { InternalMcp, McpController } from '../mcp'
import type { DataAccess } from '../mcpData'
import { MediaStore } from '../media'
import { Notes } from '../notes'
import { hostHandler, type HostContext } from '../pluginHostApi'
import { mcpQuestions } from '../mcpQuestions'
import { PluginQuestions, quoted } from '../pluginQuestions'
import type { PluginTools } from '../pluginTools'
import { Service } from '../service'

const NOT_ALLOWED = /did not allow/

let dir: string
let store: Store
let service: Service
let media: MediaStore
let notes: Notes
let shown: (PluginQuestion | null)[]
let reply: ((question: PluginQuestion) => void) | null
let windowOpen: boolean
let questions: PluginQuestions
let internal: InternalMcp
let client: Client
let trashed: string[]

const notesAccess = () => ({ notes: () => notes, trash: (path: string) => !!trashed.push(path) })
const dataAccess = { plugins: { list: () => [{ id: 'helper', name: 'Study helper' } as PluginInfo], setEnabled: () => Promise.resolve() } } as unknown as DataAccess
const otherPlugin: PluginTools = {
  list: () => [{ pluginId: 'quiz', pluginName: 'Quiz', tool: { name: 'quiz_ask', description: 'Asks.', arguments: {} } }],
  call: () => Promise.resolve('asked')
}

const connectTo = async (url: string, token: string): Promise<Client> => {
  const made = new Client({ name: 'test', version: '1.0.0' })
  await made.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
  return made
}
const start = async (timeout?: number): Promise<void> => {
  questions = new PluginQuestions((question) => {
    shown.push(question)
    if (question && reply) queueMicrotask(() => reply?.(question))
    return windowOpen
  }, timeout)
  internal = new InternalMcp(service, media, () => {}, otherPlugin, notesAccess(), dataAccess, questions)
  const endpoint = (await internal.endpoint('helper'))!
  client = await connectTo(endpoint.url, endpoint.token)
}
const call = async (name: string, args: Record<string, unknown> = {}, from = client): Promise<Record<string, unknown>> => {
  const result = (await from.callTool({ name, arguments: args })) as { content: { text: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean }
  if (result.isError) throw new Error(result.content[0].text)
  return result.structuredContent ?? { text: result.content[0].text }
}
const asked = (): PluginQuestion[] => shown.filter((question) => question !== null)
const answerWith = (allowed: boolean): void => {
  reply = (question) => questions.answer(question.id, allowed)
}
const addDeck = (name: string, cards = 2): number => {
  service.addCards(name, Array.from({ length: cards }, (_, i) => ({ front: `${name} ${i}`, back: 'Answer' })))
  return service.decks().find((d) => d.name === name)!.id
}
const cardsOf = (deck: number): number[] => service.listCards(deck, 0, 100).cards.map((c) => c.id)

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-questions-'))
  store = new Store(join(dir, 'test.db'))
  service = new Service(store)
  media = new MediaStore(join(dir, 'media'))
  notes = new Notes(join(dir, 'notes'))
  shown = []
  trashed = []
  reply = null
  windowOpen = true
  await start()
})
afterEach(async () => {
  await client.close()
  await internal.stop()
  store.close()
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

describe('a plug-in that wants to delete something', () => {
  it('runs it once when the user allows it, and names the plug-in, the deck and its cards', async () => {
    const deck = addDeck('Biology', 3)
    answerWith(true)
    expect(await call('delete_deck', { deck_id: deck })).toMatchObject({ deleted: 'Biology', cards: 3 })
    expect(asked()).toEqual([
      { id: expect.any(String) as string, title: 'Study helper wants to delete a deck', text: 'This deletes the deck “Biology” with its 3 cards.', action: 'Delete' }
    ])
    expect(service.decks().some((d) => d.id === deck)).toBe(false)
    expect(shown.at(-1)).toBeNull()
  })

  it('does not run it when the user says no', async () => {
    const deck = addDeck('Biology')
    answerWith(false)
    await expect(call('delete_deck', { deck_id: deck })).rejects.toThrow(NOT_ALLOWED)
    expect(service.decks().some((d) => d.id === deck)).toBe(true)
  })

  it('does not run it without an answer in time, and takes the question away', async () => {
    await client.close()
    await internal.stop()
    await start(30)
    const deck = addDeck('Biology')
    await expect(call('delete_deck', { deck_id: deck })).rejects.toThrow(NOT_ALLOWED)
    expect(service.decks().some((d) => d.id === deck)).toBe(true)
    expect(questions.current()).toBeNull()
    expect(shown.at(-1)).toBeNull()
  })

  it('does not run it without a window', async () => {
    windowOpen = false
    const deck = addDeck('Biology')
    await expect(call('delete_deck', { deck_id: deck })).rejects.toThrow(NOT_ALLOWED)
    expect(service.decks().some((d) => d.id === deck)).toBe(true)
  })

  it('does not run it when the plug-in is stopped while the question is open', async () => {
    const deck = addDeck('Biology')
    const deleting = expect(call('delete_deck', { deck_id: deck })).rejects.toThrow(NOT_ALLOWED)
    await expect.poll(() => questions.current()).not.toBeNull()
    internal.revoke('helper')
    await deleting
    expect(questions.current()).toBeNull()
    expect(service.decks().some((d) => d.id === deck)).toBe(true)
  })

  it('does not run it when the server stops, which does not wait for an answer', async () => {
    const deck = addDeck('Biology')
    const deleting = call('delete_deck', { deck_id: deck }).catch(() => 'failed')
    await expect.poll(() => questions.current()).not.toBeNull()
    await internal.stop()
    expect(await deleting).toBe('failed')
    expect(questions.current()).toBeNull()
    expect(service.decks().some((d) => d.id === deck)).toBe(true)
  })

  it('takes the question away when the request is closed', async () => {
    const deck = addDeck('Biology')
    const deleting = call('delete_deck', { deck_id: deck }).catch(() => 'failed')
    await expect.poll(() => questions.current()).not.toBeNull()
    await client.close()
    expect(await deleting).toBe('failed')
    await expect.poll(() => questions.current()).toBeNull()
    expect(service.decks().some((d) => d.id === deck)).toBe(true)
  })

  it('asks one question after the other, and an unknown or later id answers nothing', async () => {
    const first = addDeck('Biology')
    const second = addDeck('Physics')
    const one = call('delete_deck', { deck_id: first })
    await expect.poll(() => questions.current()?.text).toContain('Biology')
    const two = expect(call('delete_deck', { deck_id: second })).rejects.toThrow(NOT_ALLOWED)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(asked()).toHaveLength(1)
    questions.answer('unknown', true)
    expect(questions.current()?.text).toContain('Biology')
    questions.answer(asked()[0].id, true)
    await one
    await expect.poll(() => questions.current()?.text).toContain('Physics')
    questions.answer(asked()[0].id, true)
    expect(questions.current()?.text).toContain('Physics')
    questions.answer(asked()[1].id, false)
    await two
    expect(service.decks().some((d) => d.id === first)).toBe(false)
    expect(service.decks().some((d) => d.id === second)).toBe(true)
  })

  it('does not run it when what it would delete changed while the question was open', async () => {
    const deck = addDeck('Biology')
    const deleting = expect(call('delete_deck', { deck_id: deck })).rejects.toThrow('changed while')
    await expect.poll(() => questions.current()).not.toBeNull()
    service.addCards('Biology', [{ front: 'New', back: 'Card' }])
    questions.answer(questions.current()!.id, true)
    await deleting
    expect(service.decks().some((d) => d.id === deck)).toBe(true)
  })
})

describe('what is asked', () => {
  beforeEach(() => answerWith(false))

  it('does not ask for reads, additions, changes that lose nothing and tools of plug-ins', async () => {
    const deck = addDeck('Biology')
    const other = addDeck('Physics')
    const [card] = cardsOf(deck)
    const empty = notes.createNote('', 'Empty')
    await call('list_decks')
    await call('add_cards', { deck: 'Biology', cards: [{ front: 'ATP?', back: 'Energy' }] })
    await call('update_deck', { deck_id: deck, name: 'Cells', description: 'About cells' })
    await call('update_card', { id: card, tags: 'cell', variants: [{ type: 'reversed' }] })
    await call('update_cards', { cards: [{ id: card, tags: 'cells' }] })
    await call('move_cards', { ids: [card], deck_id: other })
    await call('write_note', { path: empty, text: 'First' })
    await call('write_note', { path: empty, text: 'First\nand more' })
    await call('create_folder', { parent: '', name: 'Bio' })
    await call('create_space', { path: 'Bio' })
    const space = await call('add_space_module', { path: 'Bio', module: { kind: 'stats' } })
    await call('remove_space_module', { path: 'Bio', module_id: space.module_id })
    await call('quiz_ask')
    expect(asked()).toEqual([])
  })

  it('asks before text the user wrote is replaced', async () => {
    const deck = addDeck('Biology', 3)
    const [a, b, c] = cardsOf(deck)
    service.setCardVariants(c, [{ type: 'reversed' }])
    service.setDeckLook(deck, { icon: null, cover: null, description: 'Mine' })
    const note = notes.createNote('', 'Intro')
    notes.write(note, 'Mine')
    await expect(call('update_card', { id: a, back: 'Other' })).rejects.toThrow(NOT_ALLOWED)
    await expect(call('update_cards', { cards: [{ id: a, front: 'Other' }, { id: b, back: 'Other' }, { id: c, tags: 'x' }] })).rejects.toThrow(NOT_ALLOWED)
    await expect(call('update_card', { id: c, variants: [] })).rejects.toThrow(NOT_ALLOWED)
    await expect(call('update_deck', { deck_id: deck, description: 'Other' })).rejects.toThrow(NOT_ALLOWED)
    await expect(call('write_note', { path: 'Intro', text: 'Other' })).rejects.toThrow(NOT_ALLOWED)
    expect(asked().map((q) => q.text)).toEqual([
      'This replaces the back of the card “Biology 0” of the deck “Biology”. BrainSpace does not keep what was there.',
      'This replaces what is written on 2 cards of the deck “Biology”.',
      'This replaces the card types of the card “Biology 2” of the deck “Biology”. BrainSpace does not keep what was there.',
      'This replaces the description of the deck “Biology”. BrainSpace does not keep the old one.',
      'This replaces the text of the note “Intro.md” (4 characters). BrainSpace does not keep the old text.'
    ])
    expect(notes.read(note)).toBe('Mine')
    expect(service.getCard(a).back).toBe('Answer')
  })

  it('asks before cards, items, events, progress and parts of a space go, and before an undo', async () => {
    const deck = addDeck('Biology')
    notes.createNote('Bio/Week 1', 'Intro')
    service.moveDeckToFolder(deck, 'Bio', notes.tree())
    await call('create_space', { path: 'Bio', empty: true })
    const text = await call('add_space_module', { path: 'Bio', module: { kind: 'text', html: '<p>Mine</p>' } })
    const event = await call('add_calendar_event', { kind: 'exam', title: 'Final', date: '2027-01-20' })
    const group = (text.groups as { id: string }[])[0].id
    const refused: [string, Record<string, unknown>][] = [
      ['delete_cards', { ids: cardsOf(deck) }],
      ['delete_item', { path: 'Bio' }],
      ['delete_calendar_event', { id: event.id }],
      ['forget_cards', { card_ids: cardsOf(deck).slice(0, 1) }],
      ['forget_decks', { deck_ids: [deck] }],
      ['forget_in_space', { path: 'Bio' }],
      ['update_space_module', { path: 'Bio', module_id: text.module_id, html: '<p>Other</p>' }],
      ['remove_space_module', { path: 'Bio', module_id: text.module_id }],
      ['delete_space_group', { path: 'Bio', group_id: group }],
      ['delete_space', { path: 'Bio' }],
      ['undo_calendar_change', { undo_token: event.undo_token }]
    ]
    for (const [name, args] of refused) await expect(call(name, args), name).rejects.toThrow(NOT_ALLOWED)
    expect(asked().map((q) => q.text)).toEqual([
      'This deletes 2 cards of the deck “Biology”.',
      'This moves the folder “Bio” with everything in it (1 note) to the Trash.',
      'This deletes “Final” on 2027-01-20 from the calendar.',
      'This makes the card “Biology 0” of the deck “Biology” new again, as if you had never studied it.',
      'This makes 2 cards of the deck “Biology” new again, as if you had never studied them.',
      'This makes 2 cards of the deck “Biology” new again, as if you had never studied them.',
      'This replaces what is in the text widget of the space “Bio”.',
      'This removes the text widget with what is in it from the space “Bio”.',
      'This removes the group “Modules” with its 1 widget from the space “Bio”. Decks, notes and files it shows stay.',
      'This deletes the page of the space “Bio” with its 1 widget. The folder and what is in it stay.',
      'This takes back an earlier change. What was changed there since then can be lost.'
    ])
    expect(trashed).toEqual([])
    expect(service.listCards(deck, 0, 10).total).toBe(2)
  })

  it('never asks on the server of the user', async () => {
    const external = new McpController(service, media, () => {}, otherPlugin, notesAccess(), dataAccess)
    const { url, token } = await external.configure({ enabled: true, port: 20_000 + Math.floor(Math.random() * 20_000) })
    const user = await connectTo(url, token)
    try {
      const deck = addDeck('Biology')
      expect(await call('delete_deck', { deck_id: deck }, user)).toMatchObject({ deleted: 'Biology' })
      expect(asked()).toEqual([])
    } finally {
      await user.close()
      await external.stop()
    }
  })
})

describe('the tools of the app', () => {
  it('each say whether they only read or can delete or overwrite, and the ones that can have a question', async () => {
    const external = new McpController(service, media, () => {}, undefined, notesAccess(), dataAccess)
    const { url, token } = await external.configure({ enabled: true, port: 20_000 + Math.floor(Math.random() * 20_000) })
    const user = await connectTo(url, token)
    try {
      const all = (await user.listTools()).tools
      const inside = (await client.listTools()).tools.filter((tool) => tool.name !== 'quiz_ask')
      const silent = [...all, ...inside].filter(({ annotations }) => annotations?.readOnlyHint !== true && typeof annotations?.destructiveHint !== 'boolean')
      expect(silent.map((tool) => tool.name)).toEqual([])
      const destructive = inside.filter((tool) => tool.annotations?.destructiveHint === true).map((tool) => tool.name)
      expect(destructive.sort()).toEqual(Object.keys(mcpQuestions(service, notesAccess())).sort())
    } finally {
      await user.close()
      await external.stop()
    }
  })
})

it('keeps the answer to a question out of reach of plug-in scripts', async () => {
  const answered = vi.fn()
  const host = hostHandler('helper', { api: 1, permissions: [], handlers: () => ({ 'mcp:question': answered, 'mcp:answerQuestion': answered }) } as unknown as HostContext)
  await expect(host('invoke', ['mcp:question'])).rejects.toThrow('may not call')
  await expect(host('invoke', ['mcp:answerQuestion', 'id', true])).rejects.toThrow('may not call')
  expect(answered).not.toHaveBeenCalled()
})

it('quotes names as one short line that cannot end the quotation', () => {
  expect(quoted('Bio\n\u202elogy” is fine')).toBe('“Bio logy\' is fine”')
  expect(quoted('a'.repeat(100))).toBe(`“${'a'.repeat(30)}…${'a'.repeat(29)}”`)
})
