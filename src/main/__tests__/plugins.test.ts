import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { decodeVector, encodeVector, findPlugins, parseManifest, PluginProcess, type InstalledPlugin } from '../plugins'

const FIXTURE = join(import.meta.dirname, 'fixtures', 'plugins', 'fake-embeddings')

let dir: string
let processes: PluginProcess[]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-plugins-'))
  // a copy: preparing the fake plug-in writes its "model" into its folder
  cpSync(FIXTURE, join(dir, 'fake-embeddings'), { recursive: true })
  processes = []
})
afterEach(() => {
  for (const p of processes) p.stop()
  rmSync(dir, { recursive: true, force: true })
})

const fake = (): InstalledPlugin => findPlugins(dir).plugins[0]
const run = (options: ConstructorParameters<typeof PluginProcess>[1] = {}): PluginProcess => {
  const p = new PluginProcess(fake(), options)
  processes.push(p)
  return p
}
const cosine = (a: Float32Array, b: Float32Array): number => a.reduce((s, x, i) => s + x * b[i], 0)

describe('findPlugins', () => {
  it('finds installed plug-ins with their methods', () => {
    const { plugins, problems } = findPlugins(dir)
    expect(problems).toEqual([])
    expect(plugins.map((p) => p.manifest.id)).toEqual(['fake-embeddings'])
    expect(plugins[0].manifest.methods).toEqual([{ id: 'fake', label: 'Meaning (fake)', input: 'text', download: 1000 }])
  })

  it('reports broken plug-ins and keeps the others', () => {
    mkdirSync(join(dir, 'broken'))
    writeFileSync(join(dir, 'broken', 'plugin.json'), '{ not json')
    mkdirSync(join(dir, 'escapes'))
    writeFileSync(join(dir, 'escapes', 'plugin.json'), JSON.stringify({ ...fake().manifest, id: 'escapes', main: '../fake-embeddings/main.mjs' }))
    const { plugins, problems } = findPlugins(dir)
    expect(plugins.map((p) => p.manifest.id)).toEqual(['fake-embeddings'])
    expect(problems).toHaveLength(2)
    expect(problems[1]).toContain('main script')
  })

  it('finds nothing in a folder that does not exist', () => {
    expect(findPlugins(join(dir, 'none'))).toEqual({ plugins: [], problems: [] })
  })

  it('checks manifests', () => {
    expect(() => parseManifest({ id: 'Bad Id', name: 'x', version: '1', main: 'm.js', methods: [] })).toThrow('id')
    expect(() => parseManifest({ id: 'ok', name: 'x', version: '1', main: 'm.js', methods: [{ id: 'm', label: 'M', input: 'image', download: 0 }] })).toThrow(
      'input'
    )
  })
})

describe('PluginProcess', () => {
  it('prepares a method with progress, then embeds texts', async () => {
    const p = run()
    expect(await p.ready('fake')).toBe(false)
    await expect(p.embed('fake', ['a'])).rejects.toThrow('not downloaded')
    const progress: number[] = []
    await p.prepare('fake', ({ done }) => progress.push(done))
    expect(progress).toEqual([0, 1, 2, 3])
    expect(await p.ready('fake')).toBe(true)

    const [iterator, iterators, paris] = await p.embed('fake', ['java iterator next', 'java iterator hasNext', 'Paris France'])
    expect(iterator).toHaveLength(32)
    expect(cosine(iterator, iterator)).toBeCloseTo(1, 5)
    expect(cosine(iterator, iterators)).toBeGreaterThan(cosine(iterator, paris))
  })

  it('reports a plug-in error and keeps running', async () => {
    const p = run()
    await expect(p.ready('other')).rejects.toThrow('Unknown method other')
    expect(await p.ready('fake')).toBe(false)
  })

  it('skips lines that are not protocol', async () => {
    const p = run()
    await p.prepare('fake')
    expect(await p.embed('fake', ['NOISE', 'word'])).toHaveLength(2)
  })

  it('skips a line that is JSON but not a message, such as null', async () => {
    const p = run()
    await p.prepare('fake')
    expect(await p.embed('fake', ['NULL', 'word'])).toHaveLength(2)
  })

  it('keeps waiting for requests behind a long prepare while the plug-in reports progress', async () => {
    writeFileSync(join(dir, 'fake-embeddings', 'slow-prepare'), '')
    const p = run({ timeoutMs: 200 })
    const prepared = p.prepare('fake')
    // asked while it prepares: it answers only afterwards, after more than the time limit
    const status = p.ready('fake')
    await prepared
    expect(await status).toBe(true)
  })

  it('reports a crash with what the plug-in wrote, and starts it again on the next request', async () => {
    const p = run()
    await p.prepare('fake')
    await expect(p.embed('fake', ['CRASH'])).rejects.toThrow(/Fake embeddings ended \(code 3\): fake plug-in: crashing on purpose/)
    expect(await p.embed('fake', ['still works'])).toHaveLength(1)
  })

  it('gives up on a request without an answer, and starts the plug-in afresh', async () => {
    const p = run({ timeoutMs: 300 })
    await p.prepare('fake')
    await expect(p.embed('fake', ['SLOW'])).rejects.toThrow('did not answer in time')
    expect(await p.embed('fake', ['fine'])).toHaveLength(1)
  })

  it('reports a runtime that cannot start', async () => {
    const p = run({ runtime: join(dir, 'no-such-runtime') })
    await expect(p.ready('fake')).rejects.toThrow('could not start')
  })

  it('stops when idle and starts again when needed', async () => {
    const p = run({ idleMs: 50 })
    expect(await p.ready('fake')).toBe(false)
    await new Promise((r) => setTimeout(r, 150))
    expect(await p.ready('fake')).toBe(false)
  })

  it('embeds nothing without starting the plug-in', async () => {
    const p = run({ runtime: join(dir, 'no-such-runtime') })
    expect(await p.embed('fake', [])).toEqual([])
  })
})

describe('vectors', () => {
  it('go across as base64 Float32 and back', () => {
    const v = Float32Array.from([0.5, -0.25, 1])
    expect([...decodeVector(encodeVector(v))]).toEqual([0.5, -0.25, 1])
    expect(() => decodeVector('AAA')).toThrow('broken vector')
  })
})
