import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AnswerOutcome } from '../../shared/plugins'
import { CARD_TYPE_SETTING } from '../../shared/cardTypes'
import { acceptOutcome, answerCard, exportWithPlugin, importWithPlugin, judgeTypedAnswer, parsePluginImport, suggestVariants } from '../coreOps'
import { Store } from '../db'
import { NO_HOOKS, type Hooks } from '../hooks'
import { Service } from '../service'

const NOW = Date.UTC(2026, 10, 13, 12)
const DAY = 86_400_000

let dir: string
let store: Store
let service: Service

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-core-ops-'))
  store = new Store(join(dir, 'test.db'))
  service = new Service(store, () => NOW)
})
afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

const add = (front = 'Front') => service.addCard({ deckId: 1, front, back: 'Back', tags: '' }).id
const hooksWith = (parts: Partial<Hooks>): Hooks => ({ ...NO_HOOKS, ...parts })

describe('answerCard', () => {
  it('records the answer without any plug-in', async () => {
    const id = add()
    expect(await answerCard(service, NO_HOOKS, id, 3, 500)).toEqual({ leech: false, suspended: false })
    expect(service.getCard(id).reps).toBe(1)
  })

  it('tells the hooks before and after, and lets study.outcome move the due date', async () => {
    const id = add()
    const told: string[] = []
    const hooks = hooksWith({
      notify: (point, payload) => Promise.resolve(void told.push(`${point} ${(payload as { cardId: number }).cardId}`)),
      filter: (_point, value) => Promise.resolve(acceptOutcome({ due: (value as AnswerOutcome).due + 3 * 3600_000 }, value as AnswerOutcome, NOW) as never)
    })
    await answerCard(service, hooks, id, 3, 500)
    const other = add('Other')
    service.answer(other, 3)
    const plain = service.getCard(other).due
    expect(told).toEqual([`study.beforeAnswer ${id}`, `study.afterAnswer ${id}`])
    expect(service.getCard(id).due).toBe(plain + 3 * 3600_000)
  })

  it('answers the same when the hooks change nothing', async () => {
    const a = add('A')
    const b = add('B')
    await answerCard(service, NO_HOOKS, a, 2, 0)
    service.answer(b, 2, 0)
    expect(service.getCard(a).due).toBe(service.getCard(b).due)
  })
})

describe('acceptOutcome', () => {
  const before: AnswerOutcome = { cardId: 1, due: NOW + DAY, intervalDays: 1 }
  it('takes a due date inside what makes sense', () => {
    expect(acceptOutcome({ due: NOW + 5 * DAY + 0.4 }, before, NOW)).toEqual({ ...before, due: NOW + 5 * DAY })
  })
  it.each([null, 'x', {}, { due: 'soon' }, { due: Number.NaN }, { due: NOW - 5 * DAY }, { due: NOW + 40_000 * DAY }])('drops %j', (answer) => {
    expect(acceptOutcome(answer, before, NOW)).toBeNull()
  })
})

describe('card types by plug-ins', () => {
  it('says what is missing: the setting, the types, a plug-in, or a usable answer', async () => {
    await expect(suggestVariants(service, NO_HOOKS, 'f', 'b', ['choice'])).rejects.toThrow('No plug-in suggests')
    await expect(suggestVariants(service, NO_HOOKS, 'f', 'b', [])).rejects.toThrow('at least one')
    service.setSetting(CARD_TYPE_SETTING, { on: false })
    await expect(suggestVariants(service, NO_HOOKS, 'f', 'b', ['choice'])).rejects.toThrow('switched off')
    service.setSetting(CARD_TYPE_SETTING, { on: true })
    const hooks = hooksWith({ has: () => true, provide: () => Promise.resolve({ variants: [{ type: 'typed', question: '', answer: 'b' }, { type: 'cloze', text: '{{x}}' }] }) })
    expect(await suggestVariants(service, hooks, 'f', 'b', ['typed'])).toEqual([{ type: 'typed', question: '', answer: 'b' }])
    await expect(suggestVariants(service, hooksWith({ has: () => true, provide: () => Promise.resolve({ variants: [] }) }), 'f', 'b', ['typed'])).rejects.toThrow('found no card type')
  })

  it('judges a typed answer through a plug-in', async () => {
    await expect(judgeTypedAnswer(service, NO_HOOKS, 'q', 'a', 'a')).rejects.toThrow('No plug-in judges')
    const hooks = hooksWith({ has: () => true, provide: () => Promise.resolve({ verdict: 'partly', feedback: ' Almost. ' }) })
    expect(await judgeTypedAnswer(service, hooks, 'q', 'a', 'b')).toEqual({ verdict: 'partly', feedback: 'Almost.' })
    await expect(judgeTypedAnswer(service, hooksWith({ has: () => true, provide: () => Promise.resolve({}) }), 'q', 'a', 'b')).rejects.toThrow('no verdict')
  })
})

describe('import and export by plug-ins', () => {
  it('checks what an import answers', () => {
    expect(parsePluginImport({ deck: ' Quiz ', cards: [{ front: 'a', back: 'b', tags: 't' }] })).toEqual({ deck: 'Quiz', cards: [{ front: 'a', back: 'b', tags: 't' }] })
    expect(parsePluginImport({ cards: [{ front: 'a', back: 'b' }] }).deck).toBeNull()
    expect(() => parsePluginImport(null)).toThrow('did not answer with cards')
    expect(() => parsePluginImport({ cards: [{ front: 'a', back: ' ' }] })).toThrow('Card 1')
  })

  it('adds the cards to the chosen deck, or to the deck the plug-in names (created when missing)', async () => {
    const calls: unknown[][] = []
    const hooks = hooksWith({
      callPlugin: (_id, _point, ...args) => {
        calls.push(args)
        return Promise.resolve({ deck: args[0] === 'named' ? 'Quiz::Part 1' : null, cards: [{ front: 'a', back: 'b' }] })
      }
    })
    const target = service.createDeck('Target').id
    expect(await importWithPlugin(service, hooks, 'p', 'plain', 'f.txt', 'AAAA', target)).toMatchObject({ added: 1 })
    expect(service.searchCards('', target)).toHaveLength(1)
    expect(calls[0]).toEqual(['plain', 'f.txt', 'AAAA'])
    await importWithPlugin(service, hooks, 'p', 'named', 'f.txt', 'AAAA', target)
    expect(service.decks().some((d) => d.path === 'Quiz::Part 1')).toBe(true)
  const importing = (answer: unknown): Hooks => hooksWith({ callPlugin: () => Promise.resolve(answer) })
  const run = (answer: unknown, deck = service.createDeck('Into').id) => importWithPlugin(service, importing(answer), media, 'p', 'f', 'f.txt', 'AAAA', deck).then((result) => ({ result, deck }))
  const cardsOf = (deck: number) => service.searchCards('', deck).map((c) => service.getCard(c.id)).sort((a, b) => a.id - b.id)
  const choice = { type: 'choice', question: 'Which?', options: [{ text: 'a', correct: true }, { text: 'b', correct: false }] }
  const png = (text: string) => Buffer.from(text).toString('base64')

  it('imports the card types of a card and leaves out the invalid ones', async () => {
    const { deck } = await run({ cards: [{ front: 'a', back: 'b', variants: [choice, { type: 'cloze' }, { type: 'trueFalse', statement: 'Yes', correct: true }, 'junk'] }, { front: 'c', back: 'd', variants: 'no list' }] })
    const [first, second] = cardsOf(deck)
    expect(first.variants.map((v) => v.type)).toEqual(['choice', 'trueFalse'])
    expect(second.variants).toEqual([])
    const many = Array.from({ length: 25 }, (_, i) => ({ type: 'trueFalse', statement: `S${i}`, correct: true }))
    expect(parsePluginImport({ cards: [{ front: 'x', back: 'y', variants: many }] }).cards[0].variants).toHaveLength(20)
  })

  })

  it('makes the file of an export, as text or base64', async () => {
    add('One')
    const text = hooksWith({ callPlugin: (_i, _p, _f, cards) => Promise.resolve({ content: (cards as { front: string }[]).map((c) => c.front).join(',') }) })
    const out = await exportWithPlugin(service, text, 'p', 'f', null)
    expect(Buffer.from(out.content).toString()).toBe('One')
    expect(out.count).toBe(1)
    const binary = hooksWith({ callPlugin: () => Promise.resolve({ content: Buffer.from([1, 2, 3]).toString('base64'), base64: true }) })
    expect([...(await exportWithPlugin(service, binary, 'p', 'f', null)).content]).toEqual([1, 2, 3])
    await expect(exportWithPlugin(service, hooksWith({ callPlugin: () => Promise.resolve({}) }), 'p', 'f', null)).rejects.toThrow('did not answer with a file')
  })
})
