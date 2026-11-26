import { cpSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EmbeddingCache, embedCards } from '../embeddings'
import { GraphMethods, type SearchEmbedder } from '../graphMethods'
import { MaterialSearch, type MaterialSource, type SearchCard } from '../materialSearch'
import { Notes } from '../notes'

const FIXTURE = join(import.meta.dirname, 'fixtures', 'plugins', 'fake-embeddings')

let dir: string
let cache: EmbeddingCache
let search: MaterialSearch | null

// what each topic's texts say, in words that never occur in another's: the fake model knows they mean the same
const TOPICS = [
  ['netz', 'lernt', 'backpropagation', 'gradient', 'layers', 'training'],
  ['paris', 'frankreich', 'capital', 'france'],
  ['mitochondria', 'zelle', 'atp', 'energie']
]

/** A fake model: a text means the topics whose words it has; a text with none of them means nothing (a zero vector). */
function fakeModel(asked: string[][] = []): SearchEmbedder & { asked: string[][] } {
  return {
    method: 'fake@1',
    asked,
    embed: (texts) => {
      asked.push([...texts])
      return Promise.resolve(
        texts.map((text) => {
          const lower = text.toLowerCase()
          return Float32Array.from(TOPICS.map((topic) => (topic.some((w) => lower.includes(w)) ? 1 : 0)))
        })
      )
    }
  }
}

const cards: SearchCard[] = [
  { id: 1, deckId: 1, front: 'What does <b>backpropagation</b> do?', back: 'It sends the error back through the layers.' },
  { id: 2, deckId: 1, front: 'Capital of France?', back: 'Paris' },
  { id: 3, deckId: 2, front: 'What makes ATP?', back: 'The mitochondria' },
  { id: 4, deckId: 2, front: 'Who wrote about Rumelhart nets in 1986?', back: 'Rumelhart, Hinton and Williams' }
]

const notesDir = (): string => join(dir, 'notes')
const writeNote = (path: string, text: string): void => {
  mkdirSync(dirname(join(notesDir(), path)), { recursive: true })
  writeFileSync(join(notesDir(), path), text)
}

const source = (over: Partial<MaterialSource> = {}): MaterialSource => ({
  cards: (deckId) => cards.filter((c) => deckId === null || c.deckId === deckId),
  notes: () => new Notes(notesDir()),
  embedder: () => Promise.resolve(fakeModel()),
  installedMethods: () => ['fake@1'],
  ...over
})

const make = (over: Partial<MaterialSource> = {}, budgetMs?: number): MaterialSearch => (search = new MaterialSearch(source(over), cache, budgetMs))

/** A search whose embeddings are all made. */
async function indexed(over: Partial<MaterialSource> = {}): Promise<MaterialSearch> {
  const s = make(over)
  s.refresh()
  await s.settled()
  return s
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-search-'))
  cache = new EmbeddingCache(join(dir, 'embeddings.db'))
  search = null
  writeNote('ML/Nets.md', '# Neural nets\n\n## Training\n\nGradient descent changes the weights a little at a time.\n')
  writeNote('Travel.md', '# Trips\n\nWe saw the Eiffel tower in Paris.\n')
})
afterEach(async () => {
  search?.stop()
  await search?.settled()
  cache.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('finding material', () => {
  it('finds a card and a passage on the topic of a question that shares no word with them', async () => {
    const s = await indexed()
    const { method, notice, results } = await s.find('Wie lernt ein Netz?')
    expect(method).toBe('meaning')
    expect(notice).toBeNull()
    expect(results.map((r) => (r.kind === 'card' ? r.id : r.path))).toEqual([1, 'ML/Nets.md'])
    expect(results[0]).toMatchObject({ kind: 'card', id: 1, deckId: 1, front: 'What does backpropagation do?', back: 'It sends the error back through the layers.' })
    expect(results[1]).toEqual({
      kind: 'passage',
      path: 'ML/Nets.md',
      note: 'Nets',
      heading: 'Neural nets › Training',
      firstLine: 5,
      lastLine: 5,
      text: 'Gradient descent changes the weights a little at a time.',
      score: results[1].score,
      meaning: 1,
      words: null
    })
    expect(results[0].score).toBeGreaterThan(0)
    expect(results[0].score).toBeLessThanOrEqual(1)
  })

  it('finds nothing for a question on a topic the material does not cover, by meaning and by words', async () => {
    const s = await indexed()
    expect((await s.find('Wie kocht man Reis?')).results).toEqual([])
    const words = make({ embedder: () => Promise.resolve({ reason: 'no plug-in that compares by meaning is installed' }) })
    expect((await words.find('Wie kocht man Reis?')).results).toEqual([])
  })

  it('matches no stop words', async () => {
    const words = make({ embedder: () => Promise.resolve({ reason: 'none' }) })
    expect((await words.find('What does the')).results).toEqual([])
  })

  it('finds an exact name by its words that the model misses', async () => {
    const s = await indexed()
    const { method, results } = await s.find('Rumelhart')
    expect(method).toBe('meaning')
    expect(results.map((r) => r.kind === 'card' && r.id)).toEqual([4])
  })

  it('leaves out a card that shares only a word with the question while its meaning is far off, and keeps an exact term', async () => {
    const cups: SearchCard = { id: 5, deckId: 2, front: 'What is CUPS?', back: 'CUPS (5G)' }
    const s = await indexed({ cards: () => [...cards, cups] })
    expect((await s.find('Who won the football world cup?')).results).toEqual([])
    expect((await s.find('CUPS')).results.map((r) => r.kind === 'card' && r.id)).toEqual([5])
    const words = make({ cards: () => [...cards, cups], embedder: () => Promise.resolve({ reason: 'none' }) })
    expect((await words.find('Who won the football world cup?')).results.map((r) => r.kind === 'card' && r.id)).toEqual([5])
  })

  it('leaves the words a question is asked with out of it', async () => {
    const hunger: SearchCard = { id: 6, deckId: 2, front: 'Wie sagt man „Ich habe Hunger“?', back: 'Wǒ è le.' }
    const words = make({ cards: () => [...cards, hunger], embedder: () => Promise.resolve({ reason: 'none' }) })
    expect((await words.find('Ich brauche bitte Hilfe')).results).toEqual([])
    expect((await words.find('Hunger')).results.map((r) => r.kind === 'card' && r.id)).toEqual([6])
  })

  it('ranks what both find above what one finds', async () => {
    const s = await indexed()
    const { results } = await s.find('backpropagation')
    expect(results[0]).toMatchObject({ kind: 'card', id: 1, score: 1, meaning: 1 })
    expect(results[0].words).toBeGreaterThan(0)
    expect(results.slice(1).every((r) => r.score < 1)).toBe(true)
  })

  it('orders results that are as similar by their place in the material, cards before passages', async () => {
    const twins: SearchCard[] = [
      { id: 8, deckId: 1, front: 'Capital of France?', back: 'Paris' },
      { id: 7, deckId: 1, front: 'Capital of France?', back: 'Paris' }
    ]
    const s = await indexed({ cards: () => twins })
    const { results } = await s.find('Paris France')
    expect(results.map((r) => (r.kind === 'card' ? r.id : r.path))).toEqual([8, 7, 'Travel.md'])
    expect(results[0]).toMatchObject({ meaning: results[1].meaning, words: results[1].words })
    expect(await s.find('Paris France')).toEqual({ method: 'meaning', notice: null, results })
  })

  it('searches only the cards of a deck with deck_id, and all notes', async () => {
    const s = await indexed()
    const { results } = await s.find('Paris', { deckId: 2 })
    expect(results.map((r) => r.kind)).toEqual(['passage'])
  })

  it('returns at most the limit, and at most 30', async () => {
    const s = await indexed()
    expect((await s.find('Paris France backpropagation', { limit: 1 })).results).toHaveLength(1)
    for (let n = 0; n < 40; n++) writeNote(`Paris ${n}.md`, `Paris number ${n}.`)
    expect((await s.find('Paris', { limit: 100 })).results).toHaveLength(30)
  })
})

describe('searching by words when meaning is not there', () => {
  it('says why: no plug-in', async () => {
    const s = make({ embedder: () => Promise.resolve({ reason: 'no plug-in that compares by meaning is installed' }) })
    const found = await s.find('backpropagation')
    expect(found).toMatchObject({ method: 'words', notice: 'Searched by words: no plug-in that compares by meaning is installed' })
    expect(found.results.map((r) => r.kind === 'card' && r.id)).toEqual([1])
  })

  it('says how much is embedded while the embeddings are being made, and finds the rest by words', async () => {
    const model = fakeModel()
    // the background embedding has not come back yet; the query has
    const busy: SearchEmbedder = { method: 'fake@1', embed: (texts) => (texts.length === 1 && texts[0] === 'backpropagation' ? model.embed(texts) : new Promise(() => {})) }
    const s = make({ embedder: () => Promise.resolve(busy) })
    const { method, notice, results } = await s.find('backpropagation')
    expect(method).toBe('meaning')
    expect(notice).toBe('0 of 4 cards and 0 of 2 note passages by meaning so far, the rest by words')
    expect(results.map((r) => r.kind === 'card' && r.id)).toEqual([1])
  })

  it('answers by words when the query takes longer than its budget, and the plug-in goes on', async () => {
    let answer: (vectors: Float32Array[]) => void = () => {}
    const hanging: SearchEmbedder = { method: 'fake@1', embed: () => new Promise((resolve) => (answer = resolve)) }
    const s = make({ embedder: () => Promise.resolve(hanging) }, 50)
    const started = Date.now()
    const found = await s.find('backpropagation')
    expect(Date.now() - started).toBeLessThan(2000)
    expect(found.method).toBe('words')
    expect(found.notice).toContain('did not answer within')
    expect(found.results.map((r) => r.kind === 'card' && r.id)).toEqual([1])
    answer([])
  })

  it('answers by words when the plug-in fails', async () => {
    const failing: SearchEmbedder = { method: 'fake@1', embed: () => Promise.reject(new Error('it ended')) }
    const found = await make({ embedder: () => Promise.resolve(failing) }).find('backpropagation')
    expect(found).toMatchObject({ method: 'words', notice: 'Searched by words: the plug-in failed (it ended)' })
  })
})

describe('the embeddings of the material', () => {
  it('are made in the background once, and only for what is new or changed', async () => {
    const asked: string[][] = []
    const s = await indexed({ embedder: () => Promise.resolve(fakeModel(asked)) })
    expect(asked.flat()).toHaveLength(6)
    expect(cache.count()).toBe(4)
    expect(cache.passageCount()).toBe(2)

    asked.length = 0
    s.refresh()
    await s.settled()
    expect(asked.flat()).toEqual([])

    // a moved and renamed note embeds nothing again; an edited passage is embedded again
    mkdirSync(join(notesDir(), 'Archive'))
    renameSync(join(notesDir(), 'Travel.md'), join(notesDir(), 'Archive', 'Paris trip.md'))
    s.refresh()
    await s.settled()
    expect(asked.flat()).toEqual([])
    writeNote('ML/Nets.md', '# Neural nets\n\n## Training\n\nGradient descent changes the weights.\n')
    s.refresh()
    await s.settled()
    expect(asked.flat()).toEqual(['Neural nets › Training: Gradient descent changes the weights.'])
  })

  it('of passages no note has any more are forgotten after a full pass, and not while the folder cannot be read', async () => {
    const s = await indexed()
    rmSync(join(notesDir(), 'Travel.md'))
    s.refresh()
    await s.settled()
    expect(cache.passageCount()).toBe(1)

    const gone = await indexed({
      notes: () => {
        throw new Error('the folder is not there')
      }
    })
    expect(cache.passageCount()).toBe(1)
    gone.stop()
  })

  it('are not made again for cards the card graph embedded, and the other way round', async () => {
    const asked: string[][] = []
    const model = fakeModel(asked)
    const graphCards = cards.map((c) => ({ ...c, tags: '' }))
    await embedCards(graphCards, model.method, { embed: (_m, texts) => model.embed(texts) }, cache)
    asked.length = 0
    await indexed({ embedder: () => Promise.resolve(model) })
    // only the two passages: the cards were there
    expect(asked.flat()).toHaveLength(2)
    asked.length = 0
    await embedCards(graphCards, model.method, { embed: (_m, texts) => model.embed(texts) }, cache)
    expect(asked).toEqual([])
  })

  it('go on past a text the plug-in fails on, and do not try it again', async () => {
    const many: SearchCard[] = Array.from({ length: 40 }, (_, n) => ({ id: n + 1, deckId: 1, front: n === 3 ? 'BAD card' : `card ${n}`, back: 'x' }))
    const asked: string[][] = []
    const model = fakeModel()
    const picky: SearchEmbedder = {
      method: 'fake@1',
      embed: (texts) => {
        asked.push([...texts])
        return texts.some((t) => t.startsWith('BAD')) ? Promise.reject(new Error('cannot embed it')) : model.embed(texts)
      }
    }
    const s = await indexed({ cards: () => many, embedder: () => Promise.resolve(picky) })
    expect(cache.count()).toBe(39)
    expect(cache.passageCount()).toBe(2)
    asked.length = 0
    s.refresh()
    await s.settled()
    expect(asked).toEqual([])
  })

  it('reach the notes after a start of the app when the only cards left are ones the plug-in fails on', async () => {
    const model = fakeModel()
    const bad: SearchCard = { id: 9, deckId: 1, front: 'BAD card', back: 'x' }
    await embedCards(cards.map((c) => ({ ...c, tags: '' })), model.method, { embed: (_m, texts) => model.embed(texts) }, cache)
    const picky: SearchEmbedder = { method: 'fake@1', embed: (texts) => (texts.some((t) => t.startsWith('BAD')) ? Promise.reject(new Error('cannot embed it')) : model.embed(texts)) }
    // a new search, as after a start of the app: it does not know yet which text the plug-in fails on
    await indexed({ cards: () => [...cards, bad], embedder: () => Promise.resolve(picky) })
    expect(cache.passageCount()).toBe(2)
    expect(cache.count()).toBe(4)
  })

  it('try everything again when the plug-in fails as a whole', async () => {
    let broken = true
    const model = fakeModel()
    const flaky: SearchEmbedder = { method: 'fake@1', embed: (texts) => (broken ? Promise.reject(new Error('it ended')) : model.embed(texts)) }
    const s = await indexed({ embedder: () => Promise.resolve(flaky) })
    expect(cache.count()).toBe(0)
    broken = false
    s.refresh()
    await s.settled()
    expect(cache.count()).toBe(4)
  })

  it('stop being made when the plug-in is turned off', async () => {
    const many: SearchCard[] = Array.from({ length: 100 }, (_, n) => ({ id: n + 1, deckId: 1, front: `card ${n}`, back: 'x' }))
    let on = true
    const model = fakeModel()
    const turningOff: SearchEmbedder = {
      method: 'fake@1',
      embed: (texts) => {
        on = false
        return model.embed(texts)
      }
    }
    await indexed({ cards: () => many, embedder: () => Promise.resolve(on ? turningOff : { reason: 'the plug-in Meaning is turned off' }) })
    expect(cache.count()).toBe(16)
  })

  it('of methods no plug-in has are forgotten even while no plug-in is ready', async () => {
    await indexed()
    expect(cache.passageCount()).toBe(2)
    await indexed({ embedder: () => Promise.resolve({ reason: 'no plug-in' }), installedMethods: () => [] })
    expect(cache.passageCount()).toBe(0)
  })

  it('of a note that cannot be read are forgotten, and the others pruned as usual', async () => {
    await indexed()
    const notes = new Notes(notesDir())
    await indexed({
      notes: () => ({
        tree: () => notes.tree(),
        read: (path) => {
          if (path === 'Travel.md') throw new Error('no permission')
          return notes.read(path)
        }
      })
    })
    expect(cache.passageCount()).toBe(1)
  })

  it('are not made without a plug-in that is ready', async () => {
    await indexed({ embedder: () => Promise.resolve({ reason: 'none' }) })
    expect(cache.count()).toBe(0)
    expect(cache.passageCount()).toBe(0)
  })

  it('are not asked for once the search is stopped, as when the app quits', async () => {
    const asked: string[][] = []
    const s = make({ embedder: () => Promise.resolve(fakeModel(asked)) })
    s.stop()
    const found = await s.find('backpropagation')
    expect(found.method).toBe('words')
    expect(asked).toEqual([])
  })

  it('stop being made when the search is stopped', async () => {
    const asked: string[][] = []
    const s = make({ embedder: () => Promise.resolve(fakeModel(asked)) })
    s.stop()
    s.refresh()
    await s.settled()
    expect(asked).toEqual([])
  })
})

describe('with the fake embedding plug-in', () => {
  let methods: GraphMethods
  const install = (): void => cpSync(FIXTURE, join(dir, 'plugins', 'fake-embeddings'), { recursive: true })
  const modelReady = (): void => {
    mkdirSync(join(dir, 'plugins', 'fake-embeddings', 'models'), { recursive: true })
    writeFileSync(join(dir, 'plugins', 'fake-embeddings', 'models', 'ready'), 'ok')
  }
  const withPlugin = (enabled = true, budgetMs = 3000): MaterialSearch => {
    methods = new GraphMethods(join(dir, 'plugins'), cache, {}, () => enabled)
    return make({ embedder: () => methods.searchEmbedder(), installedMethods: () => methods.installedMethods() }, budgetMs)
  }
  afterEach(() => methods.stop())

  it('searches by meaning once the model is there', async () => {
    install()
    modelReady()
    const s = withPlugin()
    s.refresh()
    await s.settled()
    const found = await s.find('backpropagation layers')
    expect(found.method).toBe('meaning')
    expect(found.notice).toBeNull()
    expect(found.results[0]).toMatchObject({ kind: 'card', id: 1 })
  })

  it('searches by words while the model is not downloaded, and does not download it', async () => {
    install()
    const found = await withPlugin().find('backpropagation')
    expect(found.method).toBe('words')
    expect(found.notice).toContain('"Compare by" menu')
  })

  it('searches by words while the plug-in is turned off', async () => {
    install()
    modelReady()
    expect((await withPlugin(false).find('backpropagation')).notice).toContain('turned off')
  })

  it('searches by words when the plug-in crashes or hangs on the query', async () => {
    install()
    modelReady()
    const crashed = await withPlugin().find('CRASH backpropagation')
    expect(crashed.method).toBe('words')
    expect(crashed.notice).toContain('crashing on purpose')
    expect(crashed.results.map((r) => r.kind === 'card' && r.id)).toEqual([1])
    methods.stop()

    const hung = await withPlugin(true, 300).find('SLOW backpropagation')
    expect(hung.method).toBe('words')
    expect(hung.notice).toContain('did not answer within')
  })
})
