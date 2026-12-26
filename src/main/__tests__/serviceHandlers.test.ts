import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { CardRecord, DeckInfo, StudySession } from '../../shared/api'
import { Store } from '../db'
import { NO_HOOKS } from '../hooks'
import { hostHandler } from '../pluginHostApi'
import { PluginSettings } from '../pluginStore'
import { Service } from '../service'
import { serviceHandlers, type Handlers } from '../serviceHandlers'

let dir: string
let store: Store
let handlers: Handlers

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-service-handlers-'))
  store = new Store(join(dir, 'test.db'))
  handlers = serviceHandlers(new Service(store), NO_HOOKS)
})
afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

const call = <T>(channel: string, ...args: unknown[]): Promise<T> => Promise.resolve((handlers[channel] as (...a: unknown[]) => T)(...args))

it('serves decks, cards, studying and settings by channel name', async () => {
  const deck = await call<DeckInfo>('decks:create', 'Biology', null)
  expect((await call<DeckInfo[]>('decks:list')).map((d) => d.name)).toEqual(['Biology', 'Default'])
  const card = await call<{ id: number }>('cards:add', { deckId: deck.id, front: 'Cell', back: 'Unit of life', tags: '' })
  expect((await call<CardRecord[]>('cards:search', 'Cell', deck.id))[0].id).toBe(card.id)
  const session = await call<StudySession>('study:session', deck.id)
  expect(session.item?.card.id).toBe(card.id)
  expect(await call('study:answer', card.id, 3, 1000)).toEqual({ reviewId: expect.any(Number) as number, leech: false, suspended: false })
  expect(await call('study:undo')).toBe(true)
  await call('settings:set', 'theme', 'dark')
  expect(await call<Record<string, unknown>>('settings:get')).toMatchObject({ theme: 'dark' })
})

it('changes the calendar by event id, without rewriting the events it does not name', async () => {
  const exam = { id: 'final', kind: 'exam', title: 'Final', date: '2027-02-03', time: '09:30', room: '', space: null }
  const block = { id: 'review', kind: 'block', title: 'Review', date: '2027-01-20', time: '14:00', minutes: 60, done: false, space: null }
  await call('settings:set', 'calendar', [exam, { ...block, id: 'old' }])
  await call('calendar:change', { upsert: [block], remove: ['old'] })
  expect(await call<Record<string, unknown>>('settings:get')).toMatchObject({ calendar: [exam, block] })
  expect(() => call('calendar:change', { upsert: 'final', remove: [] })).toThrow('upsert')
})

it('answers card type requests without a plug-in with a clear error', async () => {
  await expect(call('cardTypes:suggest', 'f', 'b', ['choice'])).rejects.toThrow('No plug-in suggests')
  await expect(call('cardTypes:judge', 'q', 'a', 'b')).rejects.toThrow('No plug-in judges')
})

it('has nothing that needs files, windows or the system', () => {
  expect(Object.keys(handlers).filter((c) => /^(data|plugin|app|media|window|notes|dialog|chat):/.test(c))).toEqual([])
})

it('is all a plug-in’s script can reach, and nothing else', async () => {
  const host = hostHandler('p', { handlers: () => handlers, settings: new PluginSettings(join(dir, 'plugin-data')), mediaDir: dir, mcp: () => null, changed: () => {}, callPlugin: () => Promise.reject(new Error('no plug-ins here')) })
  expect(((await host('invoke', ['decks:list'])) as DeckInfo[]).length).toBe(1)
  await expect(host('invoke', ['data:backup'])).rejects.toThrow('may not call')
  await expect(host('invoke', ['plugin:list'])).rejects.toThrow('may not call')
  await expect(host('invoke', ['notes:read', 'x.md'])).rejects.toThrow('does not have')
  await expect(host('nope', [])).rejects.toThrow('does not answer')
  expect(await host('mcp', [])).toBeNull()
})
