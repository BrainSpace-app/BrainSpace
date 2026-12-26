import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ExternalChange } from '../../shared/api'
import { Store } from '../db'
import { MediaStore } from '../media'
import { registerDataTools, type DataAccess } from '../mcpData'
import { Service } from '../service'
import type { SyncPlaceStatus } from '../../shared/sync'

type Handler = (args: Record<string, unknown>) => Promise<{ structuredContent?: Record<string, unknown> }> | { structuredContent?: Record<string, unknown> }

let dir: string
let store: Store
let service: Service
let media: MediaStore
let tools: Record<string, Handler>
let reported: ExternalChange[]
let data: DataAccess
let switched = true

const register = (files = true): Record<string, Handler> => {
  const out: Record<string, Handler> = {}
  registerDataTools({ registerTool: ((name: string, _c: unknown, handler: Handler) => void (out[name] = handler)) as never }, service, media, data, (c) => reported.push(c), { files })
  return out
}
const call = async (name: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> =>
  (await tools[name](args)).structuredContent ?? {}

const offPlace: SyncPlaceStatus = { target: null, encrypted: false, state: 'off', lastSync: null, error: null, pending: false, unreadable: 0, fingerprint: null, skipped: [], locked: null, asksAfterStart: false, signedOut: false }

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-mcp-data-'))
  store = new Store(join(dir, 'test.db'))
  service = new Service(store)
  media = new MediaStore(join(dir, 'media'))
  reported = []
  data = { backup: vi.fn((path: string) => Promise.resolve(void writeFileSync(path, 'db'))), importAnki: vi.fn(() => Promise.resolve({ added: 3, updated: 0, duplicates: 0, skipped: 0, decksCreated: 1 })), appVersion: () => Promise.resolve('1.0.0'),
    sync: {
      status: () => ({ cloud: { target: { kind: 'webdav', url: 'https://dav.example/x', user: 'me' }, encrypted: true, state: 'idle', lastSync: Date.UTC(2026, 10, 27, 9, 0), error: null, pending: true, unreadable: 0, fingerprint: null, skipped: [], locked: null, asksAfterStart: false, signedOut: false }, server: offPlace, library: { files: false, cloudApp: null, folderMissing: false, left: [] } }),
      now: vi.fn(() => Promise.resolve({ cloud: { ...offPlace, state: 'idle' as const, lastSync: 1 }, server: offPlace, library: { files: false, cloudApp: null, folderMissing: false, left: [] } }))
    },
    plugins: {
      list: () => [{ id: 'study-assistant', name: 'Study assistant', version: '1.0.0', author: 'x', description: 'Chats', extends: ['panel'], permissions: ['mcp'], enabled: switched, status: 'ready', check: null, runtimeErrors: [], mcpTools: [], importFormats: [], exportFormats: [], hasUi: true, hasBackend: true } as never],
      setEnabled: (_id, on) => Promise.resolve(void (switched = on))
    }
  }
  tools = register()
})
afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

it('exports cards as CSV and imports them again, also to a file', async () => {
  const deck = service.createDeck('Verbs').id
  service.addCard({ deckId: deck, front: 'essere', back: 'to be', tags: 'irregular verb' })
  const out = await call('export_csv', { deck_id: deck })
  expect(out).toMatchObject({ cards: 1, truncated: false })
  expect(out.csv).toContain('essere')
  const target = service.createDeck('Copy').id
  expect(await call('import_csv', { csv: 'front,back,tags\ncasa,house,noun\n', deck_id: target })).toMatchObject({ added: 1 })
  expect(service.searchCards('casa', target, 5)).toHaveLength(1)
  const path = join(dir, 'cards.csv')
  await call('export_csv', { path })
  expect(readFileSync(path, 'utf8')).toContain('casa')
  await expect(call('export_csv', { path })).rejects.toThrow('exists already')
  await expect(call('export_csv', { path: 'relative.csv' })).rejects.toThrow('absolute')
  await expect(call('export_csv', { path: join(dir, 'x.txt') })).rejects.toThrow('.csv')
})

it('saves a deck as a deck file and imports it back', async () => {
  const deck = service.createDeck('Nouns').id
  service.addCard({ deckId: deck, front: 'casa', back: 'house', tags: '' })
  const path = join(dir, 'nouns.bsdeck')
  expect(await call('export_deck_file', { deck_id: deck, path })).toMatchObject({ cards: 1 })
  service.deleteDeck(deck)
  const result = await call('import_deck_file', { path })
  expect(result).toMatchObject({ added: 1, decksAdded: 1 })
  expect(service.decks().some((d) => d.name === 'Nouns')).toBe(true)
  expect(reported.at(-1)?.undoToken).toBeTypeOf('number')
  await expect(call('import_deck_file', { path: join(dir, 'nope.bsdeck') })).rejects.toThrow('Not a file')
})

it('hands Anki packages and backups to the app, and refuses other files', async () => {
  const apkg = join(dir, 'cards.apkg')
  writeFileSync(apkg, 'x')
  expect(await call('import_anki', { path: apkg })).toMatchObject({ added: 3 })
  expect(data.importAnki).toHaveBeenCalledWith(apkg)
  writeFileSync(join(dir, 'notes.txt'), 'x')
  await expect(call('import_anki', { path: join(dir, 'notes.txt') })).rejects.toThrow('.apkg')
  const backup = join(dir, 'b.db')
  await call('backup_database', { path: backup })
  expect(existsSync(backup)).toBe(true)
})

it('says how syncing is, syncs on request, and lists and switches plug-ins', async () => {
  expect(await call('get_sync_status')).toMatchObject({
    cloud: { state: 'idle', encrypted: true, changes_waiting: true, last_sync: '2026-11-27T09:00:00.000Z', target: { kind: 'webdav', user: 'me' } },
    server: { state: 'off', target: null }
  })
  expect(JSON.stringify(await call('get_sync_status'))).not.toContain('"password"')
  expect(await call('sync_now')).toMatchObject({ cloud: { state: 'idle' }, server: { state: 'off' } })
  expect(await call('list_plugins')).toEqual({ items: [expect.objectContaining({ id: 'study-assistant', enabled: true, permissions: ['mcp'] })] })
  expect(await call('set_plugin_enabled', { plugin_id: 'study-assistant', enabled: false })).toMatchObject({ enabled: false })
  await expect(call('set_plugin_enabled', { plugin_id: 'ghost', enabled: true })).rejects.toThrow('no plug-in')
})

it('leaves out the tools that read and write files when asked to', () => {
  const names = Object.keys(register(false))
  expect(names).not.toContain('import_anki')
  expect(names).not.toContain('backup_database')
  expect(names).not.toContain('sync_now')
  expect(names).not.toContain('set_plugin_enabled')
  expect(names).toContain('list_plugins')
  expect(names).toContain('import_csv')
})

it('forgets single cards with an undo, moves a due date, and counts tags', async () => {
  const deck = service.createDeck('Verbs').id
  const card = service.addCard({ deckId: deck, front: 'a', back: 'b', tags: 'x y' })
  service.addCard({ deckId: deck, front: 'c', back: 'd', tags: 'x' })
  expect(await call('list_tags')).toEqual({ items: [{ tag: 'x', cards: 2 }, { tag: 'y', cards: 1 }] })
  await expect(call('reschedule_card', { card_id: card.id, due: 3 })).rejects.toThrow('new card')
  service.answer(card.id, 4)
  const moved = await call('reschedule_card', { card_id: card.id, due: '2030-01-05' })
  expect(String(moved.due)).toContain('2030-01-05')
  await expect(call('reschedule_card', { card_id: card.id, due: 'someday' })).rejects.toThrow('Not a date')
  const forgot = await call('forget_cards', { card_ids: [card.id] })
  expect(service.getCard(card.id).kind).toBe('new')
  service.undoChange(forgot.undo_token as number)
  expect(service.getCard(card.id).kind).not.toBe('new')
  await expect(call('forget_cards', { card_ids: [999] })).rejects.toThrow('no card')
})

it('shows the topics of a deck, the card type settings and the FSRS fit', async () => {
  const deck = service.createDeck('Mixed').id
  for (const front of ['Il gatto mangia il pesce', 'Il cane mangia la carne', 'La capitale della Francia è Parigi', 'Parigi è una città in Francia']) service.addCard({ deckId: deck, front, back: 'x', tags: '' })
  const topics = await call('card_topics', { deck_id: deck })
  expect(topics.cards).toBe(4)
  expect(Array.isArray(topics.topics)).toBe(true)
  expect(await call('get_card_type_settings')).toMatchObject({ on: true })
  const changedTypes = await call('update_card_type_settings', { enabled: ['cloze'], type_any_card: true })
  expect(changedTypes).toMatchObject({ enabled: ['cloze'], typeAnyCard: true })
  expect(await call('get_fsrs_status')).toHaveProperty('fitting_enabled')
})

const readOnlyHints = (files: boolean): Record<string, boolean | undefined> => {
  const hints: Record<string, boolean | undefined> = {}
  const registerTool = (name: string, config: { annotations?: { readOnlyHint?: boolean } }) => void (hints[name] = config.annotations?.readOnlyHint)
  registerDataTools({ registerTool } as never, service, media, data, () => {}, { files })
  return hints
}

it('does not call the tools that write files read-only', () => {
  expect(readOnlyHints(true)).toMatchObject({ export_csv: false, export_deck_file: false, backup_database: false, list_tags: true })
})

it('calls export_csv read-only where it cannot write a file', () => {
  expect(readOnlyHints(false)).toMatchObject({ export_csv: true, list_tags: true })
})

it('refuses a backup over the database it copies', async () => {
  const store = new Store(join(dir, 'live.db'))
  await expect(store.backup(join(dir, '.', 'live.db'))).rejects.toThrow('cannot replace')
  await store.backup(join(dir, 'copy.db'))
  expect(existsSync(join(dir, 'copy.db'))).toBe(true)
  store.close()
})

it('imports nothing into a deck that does not exist, and says so when asked about one', async () => {
  await expect(call('import_csv', { csv: 'front,back\nf,b', deck_id: 999 })).rejects.toThrow('There is no deck 999')
  expect(service.listCards(null, 0, 10)).toEqual({ total: 0, cards: [] })
  for (const name of ['export_csv', 'list_tags', 'card_topics']) await expect(call(name, { deck_id: 999 }), name).rejects.toThrow('There is no deck 999')
  expect(() => service.importRows([{ front: 'f', back: 'b', tags: '', deck: null }], 999)).toThrow('There is no deck 999')
})
