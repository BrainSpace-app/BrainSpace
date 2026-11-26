import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GraphProgress } from '../../shared/api'
import { Store } from '../db'
import { EmbeddingCache } from '../embeddings'
import { GraphMethods, GraphReplaced, WORDS } from '../graphMethods'
import { PluginProcess } from '../plugins'
import { Service } from '../service'

const FIXTURE = join(import.meta.dirname, 'fixtures', 'plugins', 'fake-embeddings')

let dir: string
let store: Store
let service: Service
let cache: EmbeddingCache
let methods: GraphMethods

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-graph-methods-'))
  store = new Store(join(dir, 'test.db'))
  service = new Service(store, () => Date.UTC(2026, 10, 13))
  cache = new EmbeddingCache(join(dir, 'embeddings.db'))
  methods = new GraphMethods(join(dir, 'plugins'), cache)
})
afterEach(() => {
  methods.stop()
  cache.close()
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

const install = (): void => cpSync(FIXTURE, join(dir, 'plugins', 'fake-embeddings'), { recursive: true })
const add = (front: string, back: string) => service.addCard({ deckId: 1, front, back, tags: '' })

describe('GraphMethods', () => {
  it('offers only words without plug-ins', async () => {
    expect(await methods.list()).toEqual([{ id: WORDS, label: 'Words (TF-IDF)', ready: true, download: 0 }])
  })

  it('offers an installed plug-in\'s method, not ready until its model is downloaded', async () => {
    install()
    expect(await methods.list()).toEqual([
      { id: WORDS, label: 'Words (TF-IDF)', ready: true, download: 0 },
      { id: 'fake-embeddings/fake', label: 'Meaning (fake)', ready: false, download: 1000 }
    ])
  })

  it('offers the methods of a plug-in only while the plug-in manager has it on', async () => {
    install()
    let on = false
    methods = new GraphMethods(join(dir, 'plugins'), cache, {}, () => on)
    expect((await methods.list()).map((m) => m.id)).toEqual([WORDS])
    add('Hund', 'dog')
    const off = await methods.graph(service, null, 'fake-embeddings/fake')
    expect(off.method).toBe(WORDS)
    expect(off.notice).toContain('not installed')
    on = true
    expect((await methods.list()).map((m) => m.id)).toEqual([WORDS, 'fake-embeddings/fake'])
  })

  it('asks a plug-in whether it is ready once, not each time the methods are listed', async () => {
    install()
    const asked = vi.spyOn(PluginProcess.prototype, 'ready')
    await methods.list()
    await methods.list()
    expect(asked).toHaveBeenCalledTimes(1)
    asked.mockRestore()
  })

  it('makes the graph with a plug-in: downloads the model, embeds the cards, then uses the cache', async () => {
    install()
    const a = add('java iterator next element', 'iterator hasNext')
    const b = add('java iterator remove element', 'iterator next')
    add('Paris', 'France')
    const progress: GraphProgress[] = []
    const graph = await methods.graph(service, null, 'fake-embeddings/fake', (p) => progress.push(p))
    expect(graph.method).toBe('fake-embeddings/fake')
    expect(graph.notice).toBeNull()
    expect(graph.edges.map((e) => [e.source, e.target])).toContainEqual([a.id, b.id])
    expect(progress.filter((p) => p.phase === 'model').map((p) => p.done)).toEqual([0, 1, 2, 3])
    expect(progress.filter((p) => p.phase === 'cards').at(-1)).toEqual({ phase: 'cards', done: 3, total: 3 })
    expect((await methods.list())[1].ready).toBe(true)

    // again: nothing to download or embed
    const again: GraphProgress[] = []
    expect(await methods.graph(service, null, 'fake-embeddings/fake', (p) => again.push(p))).toEqual(graph)
    expect(again).toEqual([{ phase: 'cards', done: 3, total: 3 }])
  })

  it('falls back to words with a notice when the plug-in is missing or fails', async () => {
    add('java iterator', 'next')
    const missing = await methods.graph(service, null, 'fake-embeddings/fake')
    expect(missing.method).toBe(WORDS)
    expect(missing.notice).toContain('not installed')
    expect(missing.nodes).toHaveLength(1)

    install()
    add('CRASH', 'on purpose')
    const crashed = await methods.graph(service, null, 'fake-embeddings/fake')
    expect(crashed.method).toBe(WORDS)
    expect(crashed.notice).toContain('crashing on purpose')
  })

  it('makes the graph by words as before', async () => {
    add('java iterator', 'next')
    expect(await methods.graph(service, null, WORDS)).toEqual({ ...service.cardGraph(null), method: WORDS, notice: null })
  })

  it('stops a request when a newer one comes, and answers the newer one', async () => {
    install()
    add('SLOW: the plug-in never answers for this card', 'x')
    add('java iterator', 'next')
    const first = methods.graph(service, null, 'fake-embeddings/fake')
    const second = methods.graph(service, null, WORDS)
    await expect(first).rejects.toBeInstanceOf(GraphReplaced)
    expect((await second).method).toBe(WORDS)
  })

  it('forgets the embeddings of deleted cards and of plug-ins no longer installed', async () => {
    install()
    const a = add('java iterator next', 'iterator')
    add('java iterator remove', 'iterator')
    await methods.graph(service, null, 'fake-embeddings/fake')
    expect(cache.count()).toBe(2)
    service.deleteCards([a.id])
    // a graph by words leaves the embeddings alone; the next pruning forgets them
    await methods.graph(service, null, WORDS)
    expect(cache.count()).toBe(2)
    methods.prune(service)
    expect(cache.count()).toBe(1)
    expect(cache.methods()).toEqual(['fake-embeddings/fake@1.0.0'])
    rmSync(join(dir, 'plugins', 'fake-embeddings'), { recursive: true })
    methods.prune(service)
    expect(cache.methods()).toEqual([])
  })

  it('embeds again with a new version of the plug-in, and forgets the old version\'s embeddings', async () => {
    install()
    add('java iterator next', 'iterator')
    add('java iterator remove', 'iterator')
    await methods.graph(service, null, 'fake-embeddings/fake')
    const manifest = join(dir, 'plugins', 'fake-embeddings', 'plugin.json')
    writeFileSync(manifest, readFileSync(manifest, 'utf8').replace('"1.0.0"', '"1.1.0"'))
    const progress: GraphProgress[] = []
    await methods.graph(service, null, 'fake-embeddings/fake', (p) => progress.push(p))
    // both cards embedded anew, none from the cache
    expect(progress.find((p) => p.phase === 'cards')).toEqual({ phase: 'cards', done: 0, total: 2 })
    expect(cache.methods()).toEqual(['fake-embeddings/fake@1.1.0'])
    expect(cache.count()).toBe(2)
  })

  describe('for search', () => {
    const modelReady = (): void => {
      mkdirSync(join(dir, 'plugins', 'fake-embeddings', 'models'), { recursive: true })
      writeFileSync(join(dir, 'plugins', 'fake-embeddings', 'models', 'ready'), 'ok')
    }

    const reason = async (): Promise<string> => {
      const found = await methods.searchEmbedder()
      return 'reason' in found ? found.reason : `ready: ${found.method}`
    }

    it('says why there is no method: no plug-in, a plug-in turned off, a model not downloaded', async () => {
      expect(await reason()).toContain('no plug-in')
      install()
      methods = new GraphMethods(join(dir, 'plugins'), cache, {}, () => false)
      expect(await reason()).toContain('turned off')
      methods = new GraphMethods(join(dir, 'plugins'), cache)
      expect(await reason()).toContain('"Compare by" menu')
      // and it did not download the model
      expect(existsSync(join(dir, 'plugins', 'fake-embeddings', 'models', 'ready'))).toBe(false)
    })

    it('embeds with a method whose model is there, under the name the card graph keeps its embeddings by', async () => {
      install()
      modelReady()
      const embedder = await methods.searchEmbedder()
      if ('reason' in embedder) throw new Error(embedder.reason)
      expect(embedder.method).toBe('fake-embeddings/fake@1.0.0')
      const [v] = await embedder.embed(['java iterator'])
      expect(v).toHaveLength(32)
    })

    it('leaves a running graph alone, and a graph leaves its embedding alone', async () => {
      install()
      modelReady()
      add('java iterator next', 'iterator')
      add('java iterator remove', 'iterator')
      const embedder = await methods.searchEmbedder()
      if ('reason' in embedder) throw new Error(embedder.reason)
      const before = embedder.embed(['a query'])
      const graph = methods.graph(service, null, 'fake-embeddings/fake')
      const during = embedder.embed(['another query'])
      expect((await graph).method).toBe('fake-embeddings/fake')
      expect(await before).toHaveLength(1)
      expect(await during).toHaveLength(1)
    })

    it('names the methods of the installed plug-ins, on or off', () => {
      expect(methods.installedMethods()).toEqual([])
      install()
      methods = new GraphMethods(join(dir, 'plugins'), cache, {}, () => false)
      expect(methods.installedMethods()).toEqual(['fake-embeddings/fake@1.0.0'])
    })
  })
})
