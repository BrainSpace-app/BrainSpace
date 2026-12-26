import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DeckInfo } from '../../shared/api'
import { windowEvent } from '../appEvents'
import { Store } from '../db'
import { NO_HOOKS, type Hooks } from '../hooks'
import { hostHandler } from '../pluginHostApi'
import { PluginSettings } from '../pluginStore'
import { Service } from '../service'
import { serviceHandlers, type Handlers } from '../serviceHandlers'

type Told = [point: string, payload: unknown, except: string | undefined]

let dir: string
let store: Store
let told: Told[]
let notify: Hooks['notify']
let handlers: Handlers

const recording = (): Hooks => ({
  ...NO_HOOKS,
  notify: (point, payload, except) => {
    told.push([point, payload, except])
    return notify(point, payload, except)
  }
})

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-events-'))
  store = new Store(join(dir, 'test.db'))
  told = []
  notify = async () => {}
  handlers = serviceHandlers(new Service(store), recording())
})
afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

const call = <T>(channel: string, ...args: unknown[]): Promise<T> => Promise.resolve().then(() => (handlers[channel] as (...a: unknown[]) => T)(...args))
const card = async (deckId: number, front = 'Q'): Promise<number> => (await call<{ id: number }>('cards:add', { deckId, front, back: 'A', tags: '' })).id
const events = (point: string): unknown[] => told.filter(([p]) => p === point).map(([, payload]) => payload)

describe('cards.changed', () => {
  it('is sent once per call, with the cards and, where known, the deck', async () => {
    const deck = await call<DeckInfo>('decks:create', 'Bio', null)
    const other = await call<DeckInfo>('decks:create', 'Chem', null)
    told.length = 0

    const a = await card(deck.id)
    const b = await card(deck.id, 'Q2')
    await call('cards:update', a, { deckId: deck.id, front: 'Q edited', back: 'A', tags: '' })
    await call('cards:suspend', [a, b], true)
    await call('cards:move', [a, b], other.id)
    await call('cards:reset', [a, b])
    await call('cards:setVariants', a, [{ type: 'typed', question: '', answer: 'A' }])
    await call('cards:addVariants', b, [{ type: 'typed', question: '', answer: 'A' }])
    await call('cards:delete', [a, b])

    expect(events('cards.changed')).toEqual([
      { kind: 'added', cardIds: [a], deckId: deck.id },
      { kind: 'added', cardIds: [b], deckId: deck.id },
      { kind: 'updated', cardIds: [a], deckId: deck.id },
      { kind: 'suspended', cardIds: [a, b] },
      { kind: 'moved', cardIds: [a, b], deckId: other.id },
      { kind: 'reset', cardIds: [a, b] },
      { kind: 'variants', cardIds: [a] },
      { kind: 'variants', cardIds: [b] },
      { kind: 'deleted', cardIds: [a, b] }
    ])
    expect(told.every(([, , except]) => except === undefined)).toBe(true)
  })

  it('is not sent when the call fails, or changes nothing', async () => {
    const deck = await call<DeckInfo>('decks:create', 'Bio', null)
    const id = await card(deck.id)
    told.length = 0
    await expect(call('cards:move', [id], 9999)).rejects.toThrow('does not exist')
    await expect(call('cards:update', id, { deckId: 9999, front: 'x', back: 'y', tags: '' })).rejects.toThrow('does not exist')
    await call('cards:delete', [])
    await call('cards:addVariants', 9999, [{ type: 'typed', question: '', answer: 'A' }])
    expect(told).toEqual([])
  })
})

describe('decks.changed', () => {
  it('is sent once per call, with the deck', async () => {
    const deck = await call<DeckInfo>('decks:create', 'Bio', null)
    const child = await call<DeckInfo>('decks:create', 'Cells', deck.id)
    await call('decks:rename', child.id, 'Cell biology')
    await call('decks:move', child.id, null)
    await call('decks:setOptions', deck.id, await call('decks:getOptions', deck.id))
    await call('decks:setLook', deck.id, { icon: '🧬', description: '' })
    await card(deck.id)
    await call('decks:forget', deck.id)
    await call('decks:delete', child.id)
    expect(events('decks.changed')).toEqual([
      { kind: 'created', deckId: deck.id },
      { kind: 'created', deckId: child.id },
      { kind: 'renamed', deckId: child.id },
      { kind: 'moved', deckId: child.id },
      { kind: 'options', deckId: deck.id },
      { kind: 'look', deckId: deck.id },
      { kind: 'forgotten', deckId: deck.id },
      { kind: 'deleted', deckId: child.id }
    ])
  })

  it('is not sent when the call fails', async () => {
    const deck = await call<DeckInfo>('decks:create', 'Bio', null)
    told.length = 0
    await expect(call('decks:rename', deck.id, 'A::B')).rejects.toThrow('cannot contain')
    await expect(call('decks:setOptions', deck.id, { newPerDay: -1 })).rejects.toThrow()
    expect(told).toEqual([])
  })
})

describe('never getting in the way', () => {
  it('does not wait for plug-ins', async () => {
    notify = () => new Promise(() => {})
    const deck = await call<DeckInfo>('decks:create', 'Bio', null)
    expect(await card(deck.id)).toBeGreaterThan(0)
  })

  it('does not fail, or leave an unhandled rejection, when telling fails', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    try {
      notify = () => Promise.reject(new Error('plug-in broke'))
      const deck = await call<DeckInfo>('decks:create', 'Bio', null)
      expect(await card(deck.id)).toBeGreaterThan(0)
      notify = () => {
        throw new Error('broke at once')
      }
      await call('decks:rename', deck.id, 'Biology')
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      process.off('unhandledRejection', unhandled)
    }
  })
})

describe('what a plug-in’s own calls cause', () => {
  const asPlugin = (id: string) => hostHandler(id, { api: 1, permissions: [], handlers: () => handlers, settings: new PluginSettings(join(dir, 'plugin-data')), mediaDir: dir, mcp: () => null, changed: () => {}, callPlugin: () => Promise.reject(new Error('no plug-ins here')) })

  it('is named by its source and not sent to that plug-in', async () => {
    const deck = await call<DeckInfo>('decks:create', 'Bio', null)
    told.length = 0
    const created = (await asPlugin('helper')('invoke', ['cards:add', { deckId: deck.id, front: 'Q', back: 'A', tags: '' }])) as { id: number }
    await asPlugin('helper')('invoke', ['decks:rename', deck.id, 'Biology'])
    expect(told).toEqual([
      ['cards.changed', { kind: 'added', cardIds: [created.id], deckId: deck.id, source: 'helper' }, 'helper'],
      ['decks.changed', { kind: 'renamed', deckId: deck.id, source: 'helper' }, 'helper']
    ])
    await card(deck.id)
    expect(told.at(-1)).toEqual(['cards.changed', { kind: 'added', cardIds: [expect.any(Number)], deckId: deck.id }, undefined])
  })

  it('does not stick to what happens later', async () => {
    const deck = await call<DeckInfo>('decks:create', 'Bio', null)
    await asPlugin('helper')('invoke', ['decks:list', []])
    told.length = 0
    await call('decks:rename', deck.id, 'Biology')
    expect(told).toEqual([['decks.changed', { kind: 'renamed', deckId: deck.id }, undefined]])
  })
})

describe('events of the window', () => {
  const hooks = (): Hooks => recording()

  it('passes the allowed events on, with only the fields they have', () => {
    windowEvent(hooks(), 'deck.opened', { deckId: 3, more: 'ignored' })
    windowEvent(hooks(), 'deck.opened', { deckId: null })
    windowEvent(hooks(), 'folder.opened', { path: 'Spaces/Bio', space: true, more: 'ignored' })
    windowEvent(hooks(), 'study.ended', { deckId: 3, deckIds: [3], answered: 12, source: 'forged' })
    windowEvent(hooks(), 'study.ended', { deckId: null, deckIds: [3, 4], answered: 5 })
    expect(told).toEqual([
      ['deck.opened', { deckId: 3 }, undefined],
      ['deck.opened', { deckId: null }, undefined],
      ['folder.opened', { path: 'Spaces/Bio', space: true }, undefined],
      ['study.ended', { deckId: 3, deckIds: [3], answered: 12 }, undefined],
      ['study.ended', { deckId: null, deckIds: [3, 4], answered: 5 }, undefined]
    ])
  })

  it('refuses other names, also those of the app’s own events and prototype names', () => {
    for (const name of ['cards.changed', 'decks.changed', 'app.ready', 'study.afterAnswer', 'toString', '__proto__', '', 7, null]) {
      expect(() => windowEvent(hooks(), name, { deckId: 1 })).toThrow('may not report')
    }
    expect(told).toEqual([])
  })

  it('refuses payloads that are not valid', () => {
    for (const payload of [undefined, null, 3, [], {}, { deckId: '3' }, { deckId: 0 }, { deckId: 1.5 }, { deckId: -2 }, { deckId: undefined }]) {
      expect(() => windowEvent(hooks(), 'deck.opened', payload)).toThrow('deck.opened needs')
    }
    for (const payload of [undefined, {}, { deckId: 1 }, { answered: 2 }, { deckId: 1, answered: 2 }, { deckId: null, answered: 2 }, { deckId: 1, deckIds: [1], answered: -1 }, { deckId: 1, deckIds: [1], answered: 1.5 }, { deckId: 1, deckIds: [1], answered: '2' }, { deckId: null, deckIds: [0], answered: 1 }, { deckId: null, deckIds: 'x', answered: 1 }]) {
      expect(() => windowEvent(hooks(), 'study.ended', payload)).toThrow('study.ended needs')
    }
    for (const payload of [undefined, {}, { path: 'A' }, { path: '', space: true }, { path: 3, space: false }, { path: 'A', space: 'yes' }]) {
      expect(() => windowEvent(hooks(), 'folder.opened', payload)).toThrow('folder.opened needs')
    }
    expect(told).toEqual([])
  })
})
