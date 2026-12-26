import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseManifest, type AnswerEvent, type AnswerOutcome } from '../../shared/plugins'
import { CARD_TYPE_SETTING } from '../../shared/cardTypes'
import { acceptOutcome, acceptRating, answerCard, exportWithPlugin, importWithPlugin, judgeTypedAnswer, parsePluginImport, parsePluginProgress, progressFromPlugin, storePluginImages, suggestVariants } from '../coreOps'
import { Store } from '../db'
import { MediaStore } from '../media'
import { NO_HOOKS, type Hooks } from '../hooks'
import { ProcessHooks, type HookTarget } from '../pluginHooks'
import { PluginTimeout } from '../plugins'
import { Service } from '../service'

const NOW = Date.UTC(2026, 10, 13, 12)
const DAY = 86_400_000

let dir: string
let store: Store
let service: Service
let media: MediaStore

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-core-ops-'))
  store = new Store(join(dir, 'test.db'))
  service = new Service(store, () => NOW)
  media = new MediaStore(join(dir, 'media'))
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
    expect(await answerCard(service, NO_HOOKS, id, 3, 500)).toEqual({ reviewId: expect.any(Number) as number, leech: false, suspended: false })
    expect(service.getCard(id).reps).toBe(1)
  })

  it('tells the hooks before and after, and lets study.outcome move the due date', async () => {
    const id = add()
    const told: string[] = []
    const hooks = hooksWith({
      notify: (point, payload) => Promise.resolve(void told.push(`${point} ${(payload as { cardId: number }).cardId}`)),
      filter: (point, value) => Promise.resolve(point === 'study.outcome' ? (acceptOutcome({ due: (value as AnswerOutcome).due + 3 * 3600_000 }, value as AnswerOutcome, NOW) as never) : value)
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

describe('study.rating', () => {
  const answerer = (answers: Record<string, (value: never) => unknown>): Hooks =>
    hooksWith({
      filter: (p, value, accept) => {
        const answer = answers[p]?.(value as never)
        return Promise.resolve(answer === null || answer === undefined ? value : (accept(answer, value) ?? value))
      },
      notify: (p, payload) => Promise.resolve(void answers[`notify ${p}`]?.(payload as never))
    })
  const ratings = (id: number): number[] => {
    const db = new Database(join(dir, 'test.db'), { readonly: true })
    const rows = db.prepare('SELECT rating FROM revlog WHERE card_id = ? ORDER BY id').all(id) as { rating: number }[]
    db.close()
    return rows.map((r) => r.rating)
  }

  it('records the rating the plug-in chose, and tells before and after with it', async () => {
    const id = add()
    const seen: Record<string, unknown> = {}
    const hooks = answerer({
      'study.rating': (e: AnswerEvent) => ({ rating: e.rating === 1 ? 3 : null }),
      'notify study.beforeAnswer': (e) => void (seen.before = e),
      'notify study.afterAnswer': (e) => void (seen.after = e)
    })
    await answerCard(service, hooks, id, 1, 500)
    expect(ratings(id)).toEqual([3])
    expect(service.getCard(id).lapses).toBe(0)
    expect(seen.before).toEqual({ cardId: id, deckId: 1, rating: 3, takenMs: 500 })
    expect(seen.after).toMatchObject({ cardId: id, rating: 3, originalRating: 1 })
  })

  it('leaves out originalRating when the rating did not change', async () => {
    const id = add()
    let after: unknown
    await answerCard(service, answerer({ 'study.rating': () => ({ rating: 3 }), 'notify study.afterAnswer': (e) => void (after = e) }), id, 3, 0)
    expect(after).not.toHaveProperty('originalRating')
    expect(ratings(id)).toEqual([3])
  })

  it.each([0, 5, 2.5, '3', null, Number.NaN])('ignores the rating %j', async (rating) => {
    const id = add()
    await answerCard(service, answerer({ 'study.rating': () => ({ rating }) }), id, 2, 0)
    expect(ratings(id)).toEqual([2])
  })

  it('ignores an answer that is no object', () => {
    const before: AnswerEvent = { cardId: 1, deckId: 1, rating: 2, takenMs: 0 }
    expect(acceptRating(3, before)).toBeNull()
    expect(acceptRating('x', before)).toBeNull()
    expect(acceptRating({ rating: 4 }, before)).toEqual({ ...before, rating: 4 })
  })

  it('takes an answer that names no rating as unchanged', () => {
    const before: AnswerEvent = { cardId: 1, deckId: 1, rating: 2, takenMs: 0 }
    expect(acceptRating({}, before)).toEqual(before)
    expect(acceptRating({ rating: undefined }, before)).toEqual(before)
    expect(acceptRating({ rating: 'x' }, before)).toBeNull()
    expect(acceptRating({ raiting: 3 }, before)).toBeNull()
  })

  it('hands the rating through the plug-ins in order, each seeing the one before', async () => {
    const seen: string[] = []
    const plugin = (id: string, answer: (rating: number) => unknown): HookTarget => {
      const manifest = parseManifest({ id, name: id, version: '1', api: 1, main: 'main.js', extends: ['study.rating'] })
      const call = (_point: string, [e]: unknown[]): Promise<unknown> => {
        const { rating } = e as AnswerEvent
        seen.push(`${id} ${rating}`)
        return Promise.resolve(answer(rating))
      }
      return { id, name: id, manifest, call }
    }
    const hooks = new ProcessHooks(() => [plugin('a', (r) => ({ rating: r + 1 })), plugin('b', () => ({ rating: 9 })), plugin('c', (r) => ({ rating: r * 2 }))], { strict: false })
    const id = add()
    await answerCard(service, hooks, id, 1, 0)
    expect(seen).toEqual(['a 1', 'b 2', 'c 2'])
    expect(ratings(id)).toEqual([4])
  })
})

describe('a plug-in that does not answer in time', () => {
  const POINTS = ['study.rating', 'study.beforeAnswer', 'study.outcome', 'study.afterAnswer']
  const plugin = (id: string, call: HookTarget['call']): HookTarget => ({
    id,
    name: id,
    manifest: parseManifest({ id, name: id, version: '1', api: 1, main: 'main.js', extends: POINTS }),
    call
  })
  const failing = (asked: string[], error: Error): HookTarget =>
    plugin('failing', (point) => {
      asked.push(point)
      return Promise.reject(error)
    })

  it('is not asked again during that answer, while the others are and their changes count', async () => {
    const slow: string[] = []
    const others: string[] = []
    let after: unknown
    const working = plugin('working', (point, [payload]) => {
      others.push(point)
      after = payload
      return Promise.resolve(point === 'study.rating' ? { rating: 4 } : point === 'study.outcome' ? { suspend: true } : null)
    })
    const hooks = new ProcessHooks(() => [failing(slow, new PluginTimeout('too slow')), working], { strict: false })
    const id = add()
    await answerCard(service, hooks, id, 1, 0)
    expect(slow).toEqual(['study.rating'])
    expect(others).toEqual(POINTS)
    expect(after).toMatchObject({ cardId: id, rating: 4, originalRating: 1, suspended: true })
    await answerCard(service, hooks, add('Next'), 1, 0)
    expect(slow).toEqual(['study.rating', 'study.rating'])
  })

  it('is still asked by an answer that overlaps', async () => {
    const asked: string[] = []
    let release = (): void => {}
    const [a, b] = [add('A'), add('B')]
    const slowForA = plugin('slow', (point, [event]) => {
      const { cardId } = event as AnswerEvent
      asked.push(`${cardId === a ? 'a' : 'b'} ${point}`)
      if (cardId === a) return Promise.reject(new PluginTimeout('too slow'))
      return point === 'study.rating' ? new Promise((resolve) => (release = () => resolve(null))) : Promise.resolve(null)
    })
    const hooks = new ProcessHooks(() => [slowForA], { strict: false })
    const second = answerCard(service, hooks, b, 3, 0)
    await answerCard(service, hooks, a, 3, 0)
    release()
    await second
    expect(asked).toEqual(['b study.rating', 'a study.rating', 'b study.beforeAnswer', 'b study.outcome', 'b study.afterAnswer'])
  })

  it('is told apart from one that answers with an error, which is asked at every point', async () => {
    const asked: string[] = []
    await answerCard(service, new ProcessHooks(() => [failing(asked, new Error('it did not answer in time'))], { strict: false }), add(), 3, 0)
    expect(asked).toEqual(POINTS)
  })
})

describe('study.outcome beyond the due date', () => {
  beforeEach(() => vi.useFakeTimers({ now: NOW, toFake: ['Date'] }))
  afterEach(() => vi.useRealTimers())

  const outcomeHooks = (answer: (value: AnswerOutcome) => unknown): Hooks =>
    hooksWith({ filter: (p, value, accept) => Promise.resolve(p === 'study.outcome' ? ((accept(answer(value as AnswerOutcome), value) ?? value) as never) : value) })

  it('sets the due date from days, from now', async () => {
    const id = add()
    await answerCard(service, outcomeHooks(() => ({ intervalDays: 12 })), id, 3, 0)
    expect(service.getCard(id).due).toBe(NOW + 12 * DAY)
  })

  it('cuts the days to the maximum interval', async () => {
    const id = add()
    await answerCard(service, outcomeHooks(() => ({ intervalDays: 1e9 })), id, 3, 0)
    expect(service.getCard(id).due).toBe(NOW + 36500 * DAY)
  })

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY, '5', {}, true])('ignores the days %j', async (days) => {
    const id = add()
    const other = add('Other')
    await answerCard(service, NO_HOOKS, other, 3, 0)
    await answerCard(service, outcomeHooks(() => ({ intervalDays: days })), id, 3, 0)
    expect(service.getCard(id).due).toBe(service.getCard(other).due)
  })

  it('lets due win over days', async () => {
    const id = add()
    await answerCard(service, outcomeHooks(() => ({ due: NOW + 2 * DAY, intervalDays: 30 })), id, 3, 0)
    expect(service.getCard(id).due).toBe(NOW + 2 * DAY)
  })

  it('takes days from the outcome it was given with the due date unchanged', async () => {
    const id = add()
    await answerCard(service, outcomeHooks((o) => ({ ...o, intervalDays: 7 })), id, 3, 0)
    expect(service.getCard(id).due).toBe(NOW + 7 * DAY)
  })

  it('keeps `{ ...outcome, due }` working', async () => {
    const id = add()
    const other = add('Other')
    await answerCard(service, NO_HOOKS, other, 3, 0)
    await answerCard(service, outcomeHooks((o) => ({ ...o, due: o.due + 3600_000 })), id, 3, 0)
    expect(service.getCard(id).due).toBe(service.getCard(other).due + 3600_000)
  })

  it('suspends the card when the plug-in says true, however it names the date', async () => {
    const [a, b, c] = [add('A'), add('B'), add('C')]
    await answerCard(service, outcomeHooks((o) => ({ ...o, suspend: true })), a, 3, 0)
    await answerCard(service, outcomeHooks(() => ({ intervalDays: 4, suspend: true })), b, 3, 0)
    await answerCard(service, outcomeHooks(() => ({ suspend: true })), c, 3, 0)
    expect([a, b, c].map((id) => service.getCard(id).suspended)).toEqual([true, true, true])
    expect(service.getCard(b).due).toBe(NOW + 4 * DAY)
    expect(service.study(1).item).toBeNull()
  })

  it.each([false, 'yes', 1, {}])('does not suspend for suspend %j', async (suspend) => {
    const id = add()
    await answerCard(service, outcomeHooks((o) => ({ ...o, intervalDays: 4, suspend })), id, 3, 0)
    expect(service.getCard(id).suspended).toBe(false)
    expect(service.getCard(id).due).toBe(NOW + 4 * DAY)
  })

  const afterAnswerOf = async (id: number, outcome: (value: AnswerOutcome) => unknown): Promise<unknown> => {
    let after: unknown
    const hooks: Hooks = {
      ...outcomeHooks(outcome),
      notify: (p, payload) => Promise.resolve(void (p === 'study.afterAnswer' && (after = payload)))
    }
    await answerCard(service, hooks, id, 3, 0)
    return after
  }

  it('tells afterAnswer that the plug-in suspended the card', async () => {
    const id = add()
    expect(await afterAnswerOf(id, () => ({ suspend: true }))).toMatchObject({ cardId: id, suspended: true })
  })

  it('does not tell afterAnswer of a suspension when the card was deleted meanwhile', async () => {
    const id = add()
    const after = await afterAnswerOf(id, (o) => {
      service.deleteCards([id])
      return { ...o, suspend: true }
    })
    expect(after).toMatchObject({ cardId: id, suspended: false })
  })

  it('takes back the due date and the answer with undo, but not the suspension', async () => {
    const id = add()
    const first = service.getCard(id).due
    await answerCard(service, outcomeHooks(() => ({ intervalDays: 9, suspend: true })), id, 3, 0)
    expect(service.undo()).toBe(true)
    expect(service.getCard(id)).toMatchObject({ due: first, reps: 0, suspended: true })
  })
})

describe('acceptOutcome', () => {
  const before: AnswerOutcome = { cardId: 1, due: NOW + DAY, intervalDays: 1 }
  it('takes a due date inside what makes sense', () => {
    expect(acceptOutcome({ due: NOW + 5 * DAY + 0.4 }, before, NOW)).toEqual({ ...before, due: NOW + 5 * DAY })
  })
  it('takes an answer that changes nothing as unchanged', () => {
    expect(acceptOutcome({}, before, NOW)).toEqual(before)
    expect(acceptOutcome({ suspend: false }, before, NOW)).toEqual(before)
    expect(acceptOutcome({ due: null, intervalDays: null }, before, NOW)).toEqual(before)
  })
  it.each([null, 'x', { due: 'soon' }, { due: Number.NaN }, { due: NOW - 5 * DAY }, { due: NOW + 40_000 * DAY }, { intervalDays: 'x' }, { intervalDays: -1 }, { interval: 5 }])('drops %j', (answer) => {
    expect(acceptOutcome(answer, before, NOW)).toBeNull()
  })
  it('takes days and suspension, drops other suspend values', () => {
    expect(acceptOutcome({ intervalDays: 2.6, suspend: true }, before, NOW)).toEqual({ ...before, due: NOW + 3 * DAY, intervalDays: 3, suspend: true })
    expect(acceptOutcome({ due: before.due, suspend: 'yes' }, before, NOW)).toEqual(before)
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
    expect(await importWithPlugin(service, hooks, media, 'p', 'plain', 'f.txt', 'AAAA', target)).toMatchObject({ added: 1 })
    expect(service.searchCards('', target)).toHaveLength(1)
    expect(calls[0]).toEqual(['plain', 'f.txt', 'AAAA'])
    await importWithPlugin(service, hooks, media, 'p', 'named', 'f.txt', 'AAAA', target)
    expect(service.decks().some((d) => d.path === 'Quiz::Part 1')).toBe(true)
  })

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

  it('takes over the progress of a new card: a review card, a learning card, a suspended card', async () => {
    const now = Date.now()
    const due = now + 10 * DAY
    const { deck, result } = await run({
      cards: [
        { front: 'r', back: 'r', progress: { state: 'review', due, reps: 5, lapses: 1, intervalDays: 10 } },
        { front: 'l', back: 'l', progress: { state: 'learning', due: now + 1000 } },
        { front: 's', back: 's', progress: { state: 'new', suspended: true } },
        { front: 'n', back: 'n', progress: { state: 'new' } },
        { front: 'z', back: 'z', progress: { state: 'review', reps: 'many' } }
      ]
    })
    expect(result.added).toBe(5)
    const [review, learning, suspended, fresh, dropped] = cardsOf(deck)
    expect(review).toMatchObject({ kind: 'review', due, reps: 5, suspended: false })
    expect(learning).toMatchObject({ kind: 'learning', due: now + 1000, reps: 1 })
    expect(suspended).toMatchObject({ kind: 'new', suspended: true })
    expect(fresh).toMatchObject({ kind: 'new', reps: 0, suspended: false })
    expect(dropped).toMatchObject({ kind: 'new', reps: 0 })
    expect(JSON.parse(JSON.stringify(store.getCard(review.id)!.state))).toMatchObject({ kind: 'review', scheduledDays: 10, lapses: 1 })
  })

  it('converts progress like an Anki card, with defaults for what is left out', () => {
    const now = Date.UTC(2026, 10, 13)
    expect(progressFromPlugin({ state: 'new' }, now)).toBeNull()
    expect(progressFromPlugin({ state: 'review', intervalDays: 3 }, now)).toMatchObject({ due: now + 3 * DAY, lastReview: now, reps: 1, suspended: false, reviews: [] })
    expect(progressFromPlugin({ state: 'review', due: now + DAY, intervalDays: 4, lastReview: now - DAY }, now)).toMatchObject({ due: now + DAY, lastReview: now - DAY })
    expect(progressFromPlugin({ state: 'learning' }, now)).toMatchObject({ state: { kind: 'learning' }, due: now, lastReview: null })
  })

  it('checks every field of progress, and drops all of it when one is wrong', () => {
    const now = Date.UTC(2026, 10, 13)
    const bad = [
      null, 'review', { state: 'relearning' }, { state: 'review', due: 'soon' }, { state: 'review', due: Number.NaN }, { state: 'review', due: 1.5 },
      { state: 'review', due: now - 40 * 365 * DAY }, { state: 'review', due: now + 101 * 365 * DAY }, { state: 'review', lastReview: now + 5 * DAY },
      { state: 'review', reps: -1 }, { state: 'review', reps: 100_001 }, { state: 'review', lapses: 0.5 }, { state: 'review', intervalDays: 36_501 },
      { state: 'review', intervalDays: Infinity }, { state: 'review', suspended: 'yes' }
    ]
    for (const progress of bad) expect(parsePluginProgress(progress, now), JSON.stringify(progress)).toBeNull()
    expect(parsePluginProgress({ state: 'review', due: now - 30 * DAY, reps: 100_000, lapses: 0, intervalDays: 36_500, lastReview: now, suspended: true, extra: 1, reviews: [{}] }, now)).toEqual({
      state: 'review', due: now - 30 * DAY, reps: 100_000, lapses: 0, intervalDays: 36_500, lastReview: now, suspended: true
    })
    expect(parsePluginProgress({ state: 'learning', due: null, reps: null }, now)).toEqual({ state: 'learning' })
  })

  it('takes progress only for a card not studied here', async () => {
    const target = service.createDeck('Into').id
    const studied = service.addCard({ deckId: target, front: 'studied', back: 'b', tags: '' }).id
    service.answer(studied, 3, 500)
    const unstudied = service.addCard({ deckId: target, front: 'unstudied', back: 'b', tags: '' }).id
    const before = service.getCard(studied)
    const progress = { state: 'review', due: Date.now() + 5 * DAY, intervalDays: 5, reps: 9 }
    const { result } = await run({ cards: [{ front: 'studied', back: 'b', progress }, { front: 'unstudied', back: 'b', progress }] }, target)
    expect(result).toMatchObject({ added: 0, updated: 1, duplicates: 1 })
    expect(service.getCard(studied)).toMatchObject({ due: before.due, reps: before.reps })
    expect(service.getCard(unstudied)).toMatchObject({ kind: 'review', reps: 9 })
  })

  it('stores images and points the cards at the names they were stored under', async () => {
    media.save('taken.png', Buffer.from('other'))
    const { result, deck } = await run({
      cards: [{ front: '<img src="taken.png"> <img src=\'fine.jpg\'>', back: '<img src="gone.png"> and taken.png' }],
      images: [{ name: 'taken.png', base64: png('mine') }, { name: 'fine.jpg', base64: png('fine') }]
    })
    expect(result).toMatchObject({ added: 1, imagesSkipped: 0 })
    const [card] = cardsOf(deck)
    const stored = readFileSync(join(media.dir, 'taken.png'), 'utf8')
    expect(stored).toBe('other')
    const renamed = card.front.match(/<img src="(taken-[0-9a-f]{8}\.png)">/)?.[1]
    expect(renamed).toBeDefined()
    expect(readFileSync(join(media.dir, renamed!), 'utf8')).toBe('mine')
    expect(card.front).toContain("<img src='fine.jpg'>")
    expect(readFileSync(join(media.dir, 'fine.jpg'), 'utf8')).toBe('fine')
    expect(card.back).toBe('<img src="gone.png"> and taken.png')
  })

  it('skips an image of the wrong type, name or encoding and counts it, and still imports the cards', async () => {
    const images = [
      { name: 'ok.png', base64: png('ok') },
      { name: 'doc.pdf', base64: png('x') },
      { name: '../escape.png', base64: png('x') },
      { name: 'dir/inner.png', base64: png('x') },
      { name: 'bad.png', base64: 'not base64!' },
      { name: 'empty.png', base64: '' },
      { name: 'short.png', base64: 'A' },
      { name: 5, base64: png('x') },
      { name: 'nobase.png' },
      null
    ]
    const { result } = await run({ cards: [{ front: '<img src="ok.png">', back: 'b' }], images })
    expect(result).toMatchObject({ added: 1, imagesSkipped: 9 })
    expect(existsSync(join(media.dir, 'ok.png'))).toBe(true)
    expect(existsSync(join(dir, 'escape.png'))).toBe(false)
    expect(existsSync(join(media.dir, 'inner.png'))).toBe(false)
  })

  it('limits the images: 200, 10 MB each, 100 MB together', () => {
    const many = Array.from({ length: 205 }, (_, i) => ({ name: `i${i}.png`, base64: png(`${i}`) }))
    const { skipped } = storePluginImages(media, many)
    expect(skipped).toBe(5)
    expect(existsSync(join(media.dir, 'i199.png'))).toBe(true)
    expect(existsSync(join(media.dir, 'i200.png'))).toBe(false)

    const big = Buffer.alloc(10 * 1024 * 1024 + 1).toString('base64')
    const exact = Buffer.alloc(10 * 1024 * 1024).toString('base64')
    expect(storePluginImages(media, [{ name: 'big.png', base64: big }, { name: 'exact.png', base64: exact }]).skipped).toBe(1)
    expect(existsSync(join(media.dir, 'big.png'))).toBe(false)
    expect(existsSync(join(media.dir, 'exact.png'))).toBe(true)

    const tenMb = Buffer.alloc(10 * 1024 * 1024)
    const eleven = Array.from({ length: 11 }, (_, i) => ({ name: `part${i}.png`, base64: Buffer.concat([tenMb, Buffer.from([i])]).subarray(0, tenMb.length).toString('base64') }))
    expect(storePluginImages(media, eleven).skipped).toBe(1)
  })

  it('keeps the old format as it was: front, back and tags only', async () => {
    const { result, deck } = await run({ cards: [{ front: 'a', back: 'b', tags: 'x y' }] })
    expect(result).toMatchObject({ added: 1, skipped: 0, imagesSkipped: 0 })
    expect(cardsOf(deck)[0]).toMatchObject({ front: 'a', back: 'b', tags: 'x y', kind: 'new', reps: 0, variants: [] })
    expect(parsePluginImport({ cards: [{ front: 'a', back: 'b' }], images: 'none' })).toEqual({ deck: null, cards: [{ front: 'a', back: 'b', tags: '' }] })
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
