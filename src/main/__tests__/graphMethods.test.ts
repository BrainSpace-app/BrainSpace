import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GraphProgress } from '../../shared/api'
import { Store } from '../db'
import { EmbeddingCache } from '../embeddings'
import { GraphMethods, GraphReplaced, WORDS } from '../graphMethods'
import { Notes } from '../notes'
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
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const install = (): void => cpSync(FIXTURE, join(dir, 'plugins', 'fake-embeddings'), { recursive: true })
const add = (front: string, back: string) => service.addCard({ deckId: 1, front, back, tags: '' })

describe('GraphMethods', () => {
  it('reads only the notes in scope, once even when a plug-in fails', async () => {
    const notes = new Notes(join(dir, 'notes'))
    methods = new GraphMethods(join(dir, 'plugins'), cache, {}, undefined, () => notes)
    notes.write(notes.createNote('Bio', 'Cells'), '[[Mitosis|division]] [[Missing]] [[Outside]]')
    notes.createNote('Bio/Cells', 'Mitosis')
    notes.createNote('Biology', 'Outside')
    const read = vi.spyOn(notes, 'read')
    expect((await methods.graph(service, 1, WORDS)).nodes).toEqual([])
    expect((await methods.graph(service, null, WORDS, undefined, {}, null)).nodes).toEqual([])
    expect(read).not.toHaveBeenCalled()
    const folder = await methods.graph(service, [1], 'missing', undefined, {}, 'Bio')
    expect(read).toHaveBeenCalledTimes(2)
    expect(folder.nodes.map((n) => n.key)).toEqual(['note:Bio/Cells.md', 'note:Bio/Cells/Mitosis.md'])
    expect(folder.edges).toEqual([{ source: 'note:Bio/Cells.md', target: 'note:Bio/Cells/Mitosis.md', similarity: 1 }])
    const all = await methods.graph(service, null, WORDS)
    expect(all.nodes).toHaveLength(3)
    expect(all.edges).toHaveLength(2)
  })

  it('reuses note embeddings across renames and prunes old text on a full build', async () => {
    install()
    const notes = new Notes(join(dir, 'notes'))
    methods = new GraphMethods(join(dir, 'plugins'), cache, {}, undefined, () => notes)
    const path = notes.createNote('Bio', 'Cells')
    notes.write(path, 'mitosis')
    const progress: GraphProgress[] = []
    const build = () => methods.graph(service, null, 'fake-embeddings/fake', (p) => progress.push(p))
    expect((await build()).method).toBe('fake-embeddings/fake')
    const renamed = notes.rename(path, 'Division')
    progress.length = 0
    await build()
    expect(progress).toEqual([{ phase: 'cards', done: 1, total: 1 }])
    notes.write(renamed, 'meiosis')
    progress.length = 0
    await build()
    expect(progress[0]).toEqual({ phase: 'cards', done: 0, total: 1 })
    expect(cache.count()).toBe(1)
  })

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
    expect(graph.edges.map((e) => [e.source, e.target])).toContainEqual([`card:${a.id}`, `card:${b.id}`])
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
    // Windows does not delete the folder of a plug-in that is still running
    methods.stop()
    rmSync(join(dir, 'plugins', 'fake-embeddings'), { recursive: true, maxRetries: 5, retryDelay: 100 })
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
})
