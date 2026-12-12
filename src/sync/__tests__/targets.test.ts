import { createServer, type Server } from 'node:http'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import type { AddressInfo } from 'node:net'
import * as fs from 'node:fs/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Store } from '../../main/db'
import { Service } from '../../main/service'
import { changePassword, createVault, EncryptedCodec, parseRecoveryKey, readKeyPair, readVerified, recoveryKey, unlockVault, writeVerified } from '../crypto'
import { SyncEngine } from '../engine'
import { DeviceIdTaken, FileExists, FileTransport, plainCodec, readFormat, upgradeFormat, writeFormat, type Codec, type Files } from '../files'
import { folderFiles } from '../folder'
import type { SyncMedia } from '../transport'
import { webdavFiles, webdavUrl } from '../webdav'

vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  return { ...actual, link: vi.fn(actual.link) }
})

// few rounds: the tests derive many keys
const COST = { memory: 64, iterations: 1, parallelism: 1 }

let dir: string
let now: number
let closers: (() => void)[]

interface Device {
  service: Service
  engine: SyncEngine
  media: Map<string, Uint8Array>
  transport: FileTransport
  sync(): Promise<boolean>
}

function device(name: string, files: Files, codec: Codec): Device {
  const store = new Store(join(dir, `${name}.db`))
  closers.push(() => store.close())
  const service = new Service(store, () => now)
  const images = new Map<string, Uint8Array>()
  const media: SyncMedia = { has: (n) => images.has(n), read: (n) => images.get(n) ?? null, write: (n, d) => void images.set(n, d) }
  const engine = new SyncEngine({ store, device: name, clock: () => now, media })
  const transport = new FileTransport(files, name, codec)
  return { service, engine, media: images, transport, sync: async () => (await engine.sync(transport)).changed }
}

const fronts = (d: Device): string[] => d.service.searchCards('', null, 1000).map((c) => c.front).sort()

/** Every file below `root`, by its path. */
function tree(root: string, prefix = ''): Map<string, Buffer> {
  const out = new Map<string, Buffer>()
  for (const entry of readdirSync(join(root, prefix), { withFileTypes: true })) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) for (const [k, v] of tree(root, path)) out.set(k, v)
    else out.set(path, readFileSync(join(root, path)))
  }
  return out
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-target-'))
  now = new Date(2026, 2, 10, 12).getTime()
  closers = []
})
afterEach(() => {
  for (const close of closers) close()
  rmSync(dir, { recursive: true, force: true })
})

describe('a folder', () => {
  it('syncs two devices, each writing only its own files', async () => {
    const files = folderFiles(join(dir, 'cloud'))
    await writeFormat(files, 'none')
    const a = device('a', files, plainCodec)
    const b = device('b', files, plainCodec)
    a.service.addCard({ deckId: 1, front: 'from a', back: 'x', tags: '' })
    a.media.set('pic.png', new Uint8Array([1, 2, 3]))
    a.service.addCard({ deckId: 1, front: '<img src="pic.png">', back: 'x', tags: '' })
    await a.sync()
    await b.sync()
    b.service.addCard({ deckId: b.service.decks()[0].id, front: 'from b', back: 'y', tags: '' })
    await b.sync()
    await a.sync()
    expect(fronts(a)).toEqual(['<img src="pic.png">', 'from a', 'from b'])
    expect(fronts(b)).toEqual(fronts(a))
    expect(b.media.get('pic.png')).toEqual(new Uint8Array([1, 2, 3]))

    const paths = [...tree(join(dir, 'cloud')).keys()]
    expect(paths).toContain('format.json')
    for (const path of paths.filter((p) => p.endsWith('.yupd'))) expect(path).toMatch(/^docs\/[^/]+\/[ab]\/\d{12}\.yupd$/)
    expect(paths.some((p) => /^docs\/d-[^/]+\/media\/[0-9a-f]{64}$/.test(p))).toBe(true)
    expect(paths.some((p) => p.includes('.tmp-'))).toBe(false)
    expect(await readFormat(files)).toMatchObject({ encryption: 'none', version: 3, compatible: 2 })
  })

  it('skips a file that has not arrived completely and reads it later', async () => {
    const root = join(dir, 'cloud')
    const files = folderFiles(root)
    const a = device('a', files, plainCodec)
    const b = device('b', files, plainCodec)
    await a.sync()
    await b.sync()
    a.service.addCard({ deckId: 1, front: 'first', back: 'x', tags: '' })
    await a.sync()
    a.service.addCard({ deckId: 1, front: 'second', back: 'x', tags: '' })
    await a.sync()

    // the cloud client has delivered only half of a's first update of the deck
    const [path, whole] = [...tree(root)].filter(([p]) => /^docs\/d-[^/]+\/a\//.test(p)).sort(([x], [y]) => (x < y ? -1 : 1)).at(-2)!
    writeFileSync(join(root, path), whole.subarray(0, whole.length - 5))
    await b.sync()
    expect(fronts(b)).toEqual([])
    expect(b.transport.problems).toEqual([path])

    writeFileSync(join(root, path), whole)
    await b.sync()
    expect(fronts(b)).toEqual(['first', 'second'])
    expect(b.transport.problems).toEqual([])
  })

  it('waits for a file that arrives after a later one', async () => {
    const root = join(dir, 'cloud')
    const files = folderFiles(root)
    const a = device('a', files, plainCodec)
    const b = device('b', files, plainCodec)
    await a.sync()
    await b.sync()
    a.service.addCard({ deckId: 1, front: 'first', back: 'x', tags: '' })
    await a.sync()
    a.service.addCard({ deckId: 1, front: 'second', back: 'x', tags: '' })
    await a.sync()

    // the cloud client has delivered a's last update of the deck, but not yet the one before
    const [path, whole] = [...tree(root)].filter(([p]) => /^docs\/d-[^/]+\/a\//.test(p)).sort(([x], [y]) => (x < y ? -1 : 1)).at(-2)!
    rmSync(join(root, path))
    await b.sync()
    expect(fronts(b)).toEqual([])
    expect(b.transport.problems).toEqual([path])

    writeFileSync(join(root, path), whole)
    await b.sync()
    expect(fronts(b)).toEqual(['first', 'second'])
    expect(b.transport.problems).toEqual([])
  })

  it('waits for a file that iCloud Drive moved off this Mac, and keeps counting it', async () => {
    const root = join(dir, 'cloud')
    const files = folderFiles(root)
    const a = device('a', files, plainCodec)
    const b = device('b', files, plainCodec)
    await a.sync()
    await b.sync()
    a.service.addCard({ deckId: 1, front: 'first', back: 'x', tags: '' })
    await a.sync()
    a.service.addCard({ deckId: 1, front: 'second', back: 'x', tags: '' })
    await a.sync()

    const ownFiles = [...tree(root)].filter(([p]) => /^docs\/d-[^/]+\/a\//.test(p)).sort(([x], [y]) => (x < y ? -1 : 1))
    const [path, whole] = ownFiles.at(-2)!
    const placeholder = join(root, dirname(path), `.${basename(path)}.icloud`)
    rmSync(join(root, path))
    writeFileSync(placeholder, 'evicted')
    await b.sync()
    expect(fronts(b)).toEqual([])
    expect(b.transport.problems).toEqual([path])

    // the device that wrote it still counts it, so it never writes that number again
    expect(await files.list(dirname(path))).toContain(basename(path))

    rmSync(placeholder)
    writeFileSync(join(root, path), whole)
    await b.sync()
    expect(fronts(b)).toEqual(['first', 'second'])
    expect(b.transport.problems).toEqual([])
  })

  it('reads on after a gap once a snapshot covers it', async () => {
    const root = join(dir, 'cloud')
    const files = folderFiles(root)
    const a = device('a', files, plainCodec)
    const b = device('b', files, plainCodec)
    await a.sync()
    await b.sync()
    a.service.addCard({ deckId: 1, front: 'first', back: 'x', tags: '' })
    await a.sync()
    a.service.addCard({ deckId: 1, front: 'second', back: 'x', tags: '' })
    await a.sync()
    const [path] = [...tree(root)].filter(([p]) => /^docs\/d-[^/]+\/a\//.test(p)).sort(([x], [y]) => (x < y ? -1 : 1)).at(-2)!
    rmSync(join(root, path))
    await b.sync()
    expect(fronts(b)).toEqual([])

    // the file never comes; a's snapshot replaces its updates
    for (let i = 0; i < 50; i++) {
      a.service.addCard({ deckId: 1, front: `more ${String(i).padStart(2, '0')}`, back: 'x', tags: '' })
      await a.sync()
    }
    await b.sync()
    expect(fronts(b)).toEqual(fronts(a))
    expect(b.transport.problems).toEqual([])
  })

  it('replaces many updates by a snapshot, which a new device reads', async () => {
    const root = join(dir, 'cloud')
    const files = folderFiles(root)
    const a = device('a', files, plainCodec)
    for (let i = 0; i < 55; i++) {
      a.service.addCard({ deckId: 1, front: `card ${String(i).padStart(2, '0')}`, back: 'x', tags: '' })
      await a.sync()
    }
    const mine = [...tree(root).keys()].filter((p) => /^docs\/d-[^/]+\/a\//.test(p))
    expect(mine.filter((p) => p.endsWith('.ysnap'))).toHaveLength(1)
    expect(mine.filter((p) => p.endsWith('.yupd')).length).toBeLessThan(10)

    const b = device('b', files, plainCodec)
    await b.sync()
    expect(fronts(b)).toHaveLength(55)
    a.service.addCard({ deckId: 1, front: 'after', back: 'x', tags: '' })
    await a.sync()
    await b.sync()
    expect(fronts(b)).toHaveLength(56)
  })

  it('refuses a path that leaves the folder', async () => {
    const files = folderFiles(join(dir, 'cloud'))
    for (const path of ['docs/../../escaped', 'docs/./x', 'docs//x', 'docs/a\\..\\..\\x', 'docs/a\0b']) {
      await expect(files.write(path, new Uint8Array([1]))).rejects.toThrow(/not a valid sync path/)
      await expect(files.read(path)).rejects.toThrow(/not a valid sync path/)
      await expect(files.list(path)).rejects.toThrow(/not a valid sync path/)
      await expect(files.remove(path)).rejects.toThrow(/not a valid sync path/)
    }
    expect(readdirSync(dir)).not.toContain('escaped')
  })

  it('ignores documents and devices whose names are not sync ids', async () => {
    const files = folderFiles(join(dir, 'cloud'))
    await new FileTransport(files, 'a', plainCodec).push('d-x', new Uint8Array([1, 2, 3]))
    const docs = join(dir, 'cloud', 'docs')
    for (const name of ['.hidden', 'bad name']) cpSync(join(docs, 'd-x', 'a'), join(docs, 'd-x', name), { recursive: true })
    for (const name of ['.hidden', 'd-x y']) mkdirSync(join(docs, name))
    const reader = new FileTransport(files, 'b', plainCodec)
    expect(await reader.listDocs()).toEqual(['d-x'])
    const pulled = await reader.pull('d-x', null)
    expect(pulled.sources).toHaveLength(1)
    expect(pulled.sources![0]).toMatch(/^docs\/d-x\/a\//)
  })

  it('refuses a target made by a newer version', async () => {
    const files = folderFiles(join(dir, 'cloud'))
    await files.write('format.json', new TextEncoder().encode(JSON.stringify({ format: 'brainspace-sync', version: 9, compatible: 9, encryption: 'none' })))
    await expect(readFormat(files)).rejects.toThrow(/newer BrainSpace/)
    await files.write('format.json', new TextEncoder().encode('{"something":"else"}'), { replace: true })
    await expect(readFormat(files)).rejects.toThrow(/not a BrainSpace sync folder/)
  })

  it('writes format 3, which a reader that knows only format 2 refuses', async () => {
    const files = folderFiles(join(dir, 'cloud'))
    await writeFormat(files, 'aes-256-gcm')
    const written = JSON.parse(new TextDecoder().decode((await files.read('format.json'))!)) as { format: string; version: number; compatible: number; encryption: string }
    expect(written).toEqual({ format: 'brainspace-sync', version: 3, compatible: 3, encryption: 'aes-256-gcm' })
    // the rule of an older BrainSpace: compatible above its own refuses the target
    expect(written.compatible > 2).toBe(true)
    expect(await readFormat(files)).toMatchObject({ version: 3, compatible: 3, encryption: 'aes-256-gcm' })
  })

  it('reads a format 1 target and upgrades it to format 3 on the first sync', async () => {
    const files = folderFiles(join(dir, 'cloud'))
    await files.write('format.json', new TextEncoder().encode(JSON.stringify({ format: 'brainspace-sync', version: 1, compatible: 1, encryption: 'none' })))
    const old = await readFormat(files)
    expect(old).toMatchObject({ version: 1, compatible: 1, encryption: 'none' })
    await upgradeFormat(files, old!)
    expect(await readFormat(files)).toMatchObject({ version: 3, compatible: 2, encryption: 'none' })
    // a target already at this version is left as it is
    await upgradeFormat(files, (await readFormat(files))!)
    expect(await readFormat(files)).toMatchObject({ version: 3, compatible: 2 })
  })

  it('keeps an unencrypted target readable by format 2, and an encrypted one not', async () => {
    const plain = folderFiles(join(dir, 'plain'))
    await writeFormat(plain, 'none')
    expect(await readFormat(plain)).toEqual({ format: 'brainspace-sync', version: 3, compatible: 2, encryption: 'none' })
    const encrypted = folderFiles(join(dir, 'encrypted'))
    await encrypted.write('format.json', new TextEncoder().encode(JSON.stringify({ format: 'brainspace-sync', version: 2, compatible: 2, encryption: 'aes-256-gcm' })))
    await upgradeFormat(encrypted, (await readFormat(encrypted))!)
    expect(await readFormat(encrypted)).toEqual({ format: 'brainspace-sync', version: 3, compatible: 3, encryption: 'aes-256-gcm' })
    await plain.write('format.json', new TextEncoder().encode(JSON.stringify({ format: 'brainspace-sync', version: 2, compatible: 2, encryption: 'none' })), { replace: true })
    await upgradeFormat(plain, (await readFormat(plain))!)
    expect(await readFormat(plain)).toEqual({ format: 'brainspace-sync', version: 3, compatible: 2, encryption: 'none' })
  })
})

describe('blobs copied to another place on an encrypted target (#200)', () => {
  const doc = 'd-x'
  const bytes = (...values: number[]) => new Uint8Array(values)
  const setUp = async () => {
    const root = join(dir, 'cloud')
    const files = folderFiles(root)
    const vault = await createVault(files, 'correct horse', COST)
    const transport = (name: string) => new FileTransport(files, name, new EncryptedCodec(files, vault))
    const copy = (from: string, to: string) => writeFileSync(join(root, `docs/${doc}/a/${to}`), readFileSync(join(root, `docs/${doc}/a/${from}`)))
    return { root, files, vault, transport, copy }
  }

  it('does not let a snapshot copied under a huge number stop the sync of its device', async () => {
    const { transport, copy } = await setUp()
    const a = transport('a')
    await a.push(doc, bytes(1))
    await a.snapshot(doc, bytes(1, 1))
    copy('snapshot-000000000001.ysnap', 'snapshot-999999999999.ysnap')

    const b = transport('b')
    const first = await b.pull(doc, null)
    expect(first.updates).toEqual([bytes(1, 1)])
    expect(b.problems).toContain(`docs/${doc}/a/snapshot-999999999999.ysnap`)

    const again = transport('a')
    await again.push(doc, bytes(2))
    const next = await b.pull(doc, first.cursor)
    expect(next.updates).toEqual([bytes(2)])
    expect(next.sources).toEqual([`docs/${doc}/a/000000000002.yupd`])
  })

  it('reads blobs from before format 3 until the device writes ones sealed with their place', async () => {
    const { root, files, vault, transport } = await setUp()
    const legacy = new EncryptedCodec(files, vault)
    mkdirSync(join(root, `docs/${doc}/a`), { recursive: true })
    writeFileSync(join(root, `docs/${doc}/a/000000000001.yupd`), await legacy.seal(doc, 'update', bytes(1)))
    const b = transport('b')
    const first = await b.pull(doc, null)
    expect(first.updates).toEqual([bytes(1)])

    await transport('a').push(doc, bytes(2))
    // an old blob of the device copied under the next numbers, once it writes the new ones
    writeFileSync(join(root, `docs/${doc}/a/000000000003.yupd`), readFileSync(join(root, `docs/${doc}/a/000000000001.yupd`)))
    const next = await b.pull(doc, first.cursor)
    expect(next.updates).toEqual([bytes(2)])
    expect(b.problems).toContain(`docs/${doc}/a/000000000003.yupd`)
  })

  it('takes the snapshot sealed with its place over an older one copied under a higher number', async () => {
    const { root, files, vault, transport } = await setUp()
    const legacy = await new EncryptedCodec(files, vault).seal(doc, 'snapshot', bytes(1, 1))
    mkdirSync(join(root, `docs/${doc}/a`), { recursive: true })
    writeFileSync(join(root, `docs/${doc}/a/snapshot-000000000001.ysnap`), legacy)
    const a = transport('a')
    await a.push(doc, bytes(2))
    await a.snapshot(doc, bytes(2, 2))
    writeFileSync(join(root, `docs/${doc}/a/snapshot-000000000999.ysnap`), legacy)
    expect((await transport('b').pull(doc, null)).updates).toEqual([bytes(2, 2)])
  })

  it('does not count an older snapshot below the one it takes as a problem', async () => {
    const { root, files, vault, transport } = await setUp()
    const legacy = new EncryptedCodec(files, vault)
    mkdirSync(join(root, `docs/${doc}/a`), { recursive: true })
    writeFileSync(join(root, `docs/${doc}/a/snapshot-000000000001.ysnap`), await legacy.seal(doc, 'snapshot', bytes(1, 1)))
    writeFileSync(join(root, `docs/${doc}/a/snapshot-000000000002.ysnap`), await legacy.seal(doc, 'snapshot', bytes(2, 2)))
    const b = transport('b')
    expect((await b.pull(doc, null)).updates).toEqual([bytes(2, 2)])
    expect(b.problems).toEqual([])
  })

  it('does not take an older snapshot copied above updates sealed with their place', async () => {
    const { root, files, vault, transport } = await setUp()
    const legacy = await new EncryptedCodec(files, vault).seal(doc, 'snapshot', bytes(1, 1))
    mkdirSync(join(root, `docs/${doc}/a`), { recursive: true })
    writeFileSync(join(root, `docs/${doc}/a/snapshot-000000000001.ysnap`), legacy)
    await transport('a').push(doc, bytes(2))
    writeFileSync(join(root, `docs/${doc}/a/snapshot-000000000999.ysnap`), legacy)
    expect((await transport('b').pull(doc, null)).updates).toEqual([bytes(1, 1), bytes(2)])
  })

  it('does not let a copied old snapshot skip a sealed update with its number', async () => {
    const { root, files, vault, transport } = await setUp()
    const legacy = await new EncryptedCodec(files, vault).seal(doc, 'snapshot', bytes(1, 1))
    mkdirSync(join(root, `docs/${doc}/a`), { recursive: true })
    writeFileSync(join(root, `docs/${doc}/a/snapshot-000000000001.ysnap`), legacy)
    const a = transport('a')
    await a.push(doc, bytes(2))
    await a.push(doc, bytes(3))
    writeFileSync(join(root, `docs/${doc}/a/snapshot-000000000002.ysnap`), legacy)
    expect((await transport('b').pull(doc, null)).updates).toEqual([bytes(1, 1), bytes(2), bytes(3)])
  })

  it('does not take an old snapshot copied under a higher number once it has read a sealed one', async () => {
    const { root, files, vault, transport } = await setUp()
    const legacy = await new EncryptedCodec(files, vault).seal(doc, 'snapshot', bytes(1, 1))
    mkdirSync(join(root, `docs/${doc}/a`), { recursive: true })
    writeFileSync(join(root, `docs/${doc}/a/snapshot-000000000001.ysnap`), legacy)
    const a = transport('a')
    await a.push(doc, bytes(2))
    await a.snapshot(doc, bytes(2, 2))
    const b = transport('b')
    const first = await b.pull(doc, null)
    expect(first.updates).toEqual([bytes(2, 2)])
    writeFileSync(join(root, `docs/${doc}/a/snapshot-999999999999.ysnap`), legacy)
    expect((await b.pull(doc, first.cursor)).updates).toEqual([])
  })

  it('does not count a copy that does not open where it is, and does not write over one in its way', async () => {
    const { root, files, vault, transport } = await setUp()
    mkdirSync(join(root, `docs/${doc}/a`), { recursive: true })
    writeFileSync(join(root, `docs/${doc}/a/000000000001.yupd`), await new EncryptedCodec(files, vault).seal(doc, 'update', bytes(1)))
    await transport('b').push(doc, bytes(9))
    const fromB = readFileSync(join(root, `docs/${doc}/b/000000000001.yupd`))
    writeFileSync(join(root, `docs/${doc}/a/999999999999.yupd`), fromB)
    await transport('a').push(doc, bytes(2))
    writeFileSync(join(root, `docs/${doc}/a/000000000003.yupd`), fromB)
    await expect(transport('a').push(doc, bytes(3))).rejects.toThrow(DeviceIdTaken)
    expect(readFileSync(join(root, `docs/${doc}/a/000000000003.yupd`))).toEqual(fromB)
    const pulled = await transport('c').pull(doc, null)
    expect((pulled.sources ?? []).filter((source) => source.includes('/a/'))).toEqual([1, 2].map((n) => `docs/${doc}/a/${String(n).padStart(12, '0')}.yupd`))
  })

  it('keeps an own update that has not arrived completely', async () => {
    const { root, transport } = await setUp()
    const a = transport('a')
    await a.push(doc, bytes(1))
    await a.push(doc, bytes(2))
    const second = join(root, `docs/${doc}/a/000000000002.yupd`)
    const whole = readFileSync(second)
    writeFileSync(second, whole.subarray(0, whole.length - 5))
    await expect(transport('a').push(doc, bytes(3))).rejects.toThrow(DeviceIdTaken)
    writeFileSync(second, whole)
    expect((await transport('b').pull(doc, null)).updates).toEqual([bytes(1), bytes(2)])
  })

  it('does not remove its updates for a snapshot in their place that does not open there', async () => {
    const { root, transport, copy } = await setUp()
    const a = transport('a')
    await a.push(doc, bytes(1))
    await a.snapshot(doc, bytes(1, 1))
    await a.push(doc, bytes(2))
    await a.push(doc, bytes(3))
    copy('snapshot-000000000001.ysnap', 'snapshot-000000000004.ysnap')
    const again = transport('a')
    await again.push(doc, bytes(4))
    await expect(again.snapshot(doc, bytes(4, 4))).rejects.toThrow(DeviceIdTaken)
    expect(readdirSync(join(root, `docs/${doc}/a`)).sort()).toEqual(['000000000002.yupd', '000000000003.yupd', '000000000004.yupd', 'snapshot-000000000001.ysnap', 'snapshot-000000000004.ysnap'])
  })

  it('does not compact onto an older snapshot copied above its sealed updates', async () => {
    const { root, files, vault, transport, copy } = await setUp()
    mkdirSync(join(root, `docs/${doc}/a`), { recursive: true })
    writeFileSync(join(root, `docs/${doc}/a/snapshot-000000000001.ysnap`), await new EncryptedCodec(files, vault).seal(doc, 'snapshot', bytes(1, 1)))
    const a = transport('a')
    await a.push(doc, bytes(2))
    await a.push(doc, bytes(3))
    copy('snapshot-000000000001.ysnap', 'snapshot-000000000003.ysnap')
    await expect(transport('a').snapshot(doc, bytes(9, 9))).rejects.toThrow(DeviceIdTaken)
    expect(readdirSync(join(root, `docs/${doc}/a`)).sort()).toEqual(['000000000002.yupd', '000000000003.yupd', 'snapshot-000000000001.ysnap', 'snapshot-000000000003.ysnap'])
    expect((await transport('b').pull(doc, null)).updates).toEqual([bytes(1, 1), bytes(2), bytes(3)])
  })

  it('finishes a compaction an older BrainSpace began', async () => {
    const { root, files, vault, transport } = await setUp()
    const legacy = new EncryptedCodec(files, vault)
    mkdirSync(join(root, `docs/${doc}/a`), { recursive: true })
    writeFileSync(join(root, `docs/${doc}/a/000000000001.yupd`), await legacy.seal(doc, 'update', bytes(1)))
    writeFileSync(join(root, `docs/${doc}/a/000000000002.yupd`), await legacy.seal(doc, 'update', bytes(2)))
    writeFileSync(join(root, `docs/${doc}/a/snapshot-000000000002.ysnap`), await legacy.seal(doc, 'snapshot', bytes(2, 2)))
    expect(await transport('a').snapshot(doc, bytes(9, 9))).toBe(true)
    expect(readdirSync(join(root, `docs/${doc}/a`))).toEqual(['snapshot-000000000002.ysnap'])
    expect((await transport('b').pull(doc, null)).updates).toEqual([bytes(2, 2)])
  })

  it('keeps an own update above its snapshot that has not arrived completely', async () => {
    const { root, transport } = await setUp()
    const a = transport('a')
    for (const n of [1, 2, 3]) await a.push(doc, bytes(n))
    await transport('a').push(doc, bytes(4))
    const fourth = join(root, `docs/${doc}/a/000000000004.yupd`)
    const whole = readFileSync(fourth)
    writeFileSync(fourth, whole.subarray(0, whole.length - 5))
    await transport('a').snapshot(doc, bytes(7, 7))
    expect(readdirSync(join(root, `docs/${doc}/a`)).sort()).toEqual(['000000000004.yupd', 'snapshot-000000000003.ysnap'])
    writeFileSync(fourth, whole)
    expect((await transport('b').pull(doc, null)).updates).toEqual([bytes(7, 7), bytes(4)])
  })

  it('keeps counting its own files from the last one that opens where it is', async () => {
    const { root, transport, copy } = await setUp()
    const a = transport('a')
    await a.push(doc, bytes(1))
    copy('000000000001.yupd', '999999999999.yupd')
    await transport('a').push(doc, bytes(2))
    expect(readdirSync(join(root, `docs/${doc}/a`)).sort()).toEqual(['000000000001.yupd', '000000000002.yupd', '999999999999.yupd'])
  })
})

describe('a file written once', () => {
  it('is not replaced in a folder', async () => {
    const root = join(dir, 'cloud')
    const files = folderFiles(root)
    await files.write('docs/d/a/000000000001.yupd', new Uint8Array([1]))
    await expect(files.write('docs/d/a/000000000001.yupd', new Uint8Array([2]))).rejects.toThrow(FileExists)
    expect(await files.read('docs/d/a/000000000001.yupd')).toEqual(new Uint8Array([1]))
    await files.write('docs/d/a/000000000001.yupd', new Uint8Array([3]), { replace: true })
    expect(await files.read('docs/d/a/000000000001.yupd')).toEqual(new Uint8Array([3]))
    expect(readdirSync(join(root, 'docs/d/a'))).toEqual(['000000000001.yupd'])
  })

  it('is not replaced in a folder without hard links', async () => {
    const root = join(dir, 'cloud')
    const files = folderFiles(root)
    const unsupported = Object.assign(new Error('not supported'), { code: 'ENOTSUP' })
    vi.mocked(fs.link).mockRejectedValueOnce(unsupported).mockRejectedValueOnce(unsupported)
    await files.write('media/x', new Uint8Array([1]))
    await expect(files.write('media/x', new Uint8Array([2]))).rejects.toThrow(FileExists)
    expect(await files.read('media/x')).toEqual(new Uint8Array([1]))
    expect(readdirSync(join(root, 'media'))).toEqual(['x'])
    expect(vi.mocked(fs.link)).toHaveBeenCalled()
  })

  it('removes temporary files a crash left behind, and lists none', async () => {
    const root = join(dir, 'cloud')
    const files = folderFiles(root)
    mkdirSync(join(root, 'docs/d/a'), { recursive: true })
    writeFileSync(join(root, 'docs/d/a/.tmp-old'), 'half')
    writeFileSync(join(root, 'docs/d/a/.tmp-new'), 'being written')
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000)
    utimesSync(join(root, 'docs/d/a/.tmp-old'), twoHoursAgo, twoHoursAgo)
    expect(await files.list('docs/d/a')).toEqual([])
    await files.write('docs/d/a/000000000001.yupd', new Uint8Array([1]))
    expect(readdirSync(join(root, 'docs/d/a')).sort()).toEqual(['.tmp-new', '000000000001.yupd'])
    expect(await files.list('docs/d/a')).toEqual(['000000000001.yupd'])
  })

  it('tells when another installation pushes under the same device id', async () => {
    const files = folderFiles(join(dir, 'cloud'))
    const first = new FileTransport(files, 'a', plainCodec)
    const copy = new FileTransport(files, 'a', plainCodec)
    await copy.push('d-1', new Uint8Array([9]))
    await first.push('d-1', new Uint8Array([1]))
    const twin = new FileTransport(files, 'a', plainCodec)
    await twin.push('d-1', new Uint8Array([2]))
    await expect(first.push('d-1', new Uint8Array([3]))).rejects.toThrow(DeviceIdTaken)
    await expect(copy.push('d-1', new Uint8Array([4]))).rejects.toThrow("Another installation writes to the sync target with this device's id.")
  })

  it('accepts an image that is there already', async () => {
    const files = folderFiles(join(dir, 'cloud'))
    const image = new Uint8Array([1, 2, 3])
    const hash = Buffer.from(await crypto.subtle.digest('SHA-256', image)).toString('hex')
    await new FileTransport(files, 'a', plainCodec).putMedia('d-1', hash, image)
    await new FileTransport(files, 'b', plainCodec).putMedia('d-1', hash, image)
    expect(await new FileTransport(files, 'c', plainCodec).getMedia('d-1', hash)).toEqual(image)
  })
})

describe('encryption', () => {
  it('leaves no card text, deck name or image on the target', async () => {
    const root = join(dir, 'cloud')
    const files = folderFiles(root)
    await writeFormat(files, 'aes-256-gcm')
    const vault = await createVault(files, 'correct horse', COST)
    const a = device('a', files, new EncryptedCodec(files, vault))
    const image = new TextEncoder().encode('PRETEND-THIS-IS-A-PNG-WITH-A-SECRET')
    a.media.set('secret.png', image)
    const deck = a.service.createDeck('Tagebuch')
    a.service.addCard({ deckId: deck.id, front: 'Geheimnis <img src="secret.png">', back: 'niemandem sagen', tags: 'privat' })
    a.service.answer(a.service.searchCards('Geheimnis', null, 1)[0].id, 3)
    await a.sync()

    const all = tree(root)
    expect([...all.keys()].some((p) => p.endsWith('.yupd'))).toBe(true)
    expect([...all.keys()].some((p) => /\/media\//.test(p))).toBe(true)
    for (const [path, data] of all) {
      for (const secret of ['Geheimnis', 'niemandem', 'Tagebuch', 'privat', 'secret.png', 'PRETEND-THIS']) {
        expect(data.includes(secret), `${secret} in ${path}`).toBe(false)
      }
    }
    const hash = Buffer.from(await crypto.subtle.digest('SHA-256', image)).toString('hex')
    expect([...all.keys()].some((p) => p.includes(hash))).toBe(false)

    // a second device with the password reads it
    const b = device('b', files, new EncryptedCodec(files, await unlockVault(files, 'correct horse')))
    await b.sync()
    expect(fronts(b)).toEqual(['Geheimnis <img src="secret.png">'])
    expect(b.media.get('secret.png')).toEqual(image)
    expect(b.service.searchCards('Geheimnis', null, 1)[0].reps).toBe(1)
  })

  it('opens with the password or the recovery key, and with nothing else', async () => {
    const files = folderFiles(join(dir, 'cloud'))
    const vault = await createVault(files, 'correct horse', COST)
    expect(await unlockVault(files, 'correct horse')).toEqual(vault)
    const recovery = recoveryKey(vault)
    expect(recovery).toMatch(/^([0-9A-Z]{4}-){12}[0-9A-Z]{4}$/)
    expect(parseRecoveryKey(recovery)).toEqual(vault)
    expect(await unlockVault(files, recovery.toLowerCase().replace(/-/g, ' '))).toEqual(vault)
    await expect(unlockVault(files, 'wrong')).rejects.toThrow(/Wrong sync password/)
    await expect(unlockVault(files, recoveryKey(new Uint8Array(32).fill(7)))).rejects.toThrow(/Wrong sync password/)
  })

  it('keeps the other devices working when the password changes', async () => {
    const files = folderFiles(join(dir, 'cloud'))
    await writeFormat(files, 'aes-256-gcm')
    const vault = await createVault(files, 'old', COST)
    const a = device('a', files, new EncryptedCodec(files, vault))
    const b = device('b', files, new EncryptedCodec(files, await unlockVault(files, 'old')))
    a.service.addCard({ deckId: 1, front: 'before', back: 'x', tags: '' })
    await a.sync()
    await changePassword(files, vault, 'new', COST)
    a.service.addCard({ deckId: 1, front: 'after', back: 'x', tags: '' })
    await a.sync()
    await b.sync()
    expect(fronts(b)).toEqual(['after', 'before'])
    await expect(unlockVault(files, 'old')).rejects.toThrow()
    expect(await unlockVault(files, 'new')).toEqual(vault)
    expect(await unlockVault(files, recoveryKey(vault))).toEqual(vault)
  })

  it('keeps the key pair and the verified members when the password changes', async () => {
    const files = folderFiles(join(dir, 'cloud'))
    const vault = await createVault(files, 'old', COST, { keyPair: true })
    const pair = await readKeyPair(files, vault)
    const verified = { bob: { publicKey: 'BOB', keyVersion: 1, signature: 'signed' } }
    await writeVerified(files, vault, () => verified)
    await changePassword(files, vault, 'new', COST)
    expect((await readKeyPair(files, vault))?.publicKey).toBe(pair?.publicKey)
    expect(await readVerified(files, vault)).toEqual(verified)
  })

  it('rejects a changed blob, a blob moved to another document, and another target\'s key', async () => {
    const files = folderFiles(join(dir, 'cloud'))
    const codec = new EncryptedCodec(files, await createVault(files, 'pw', COST))
    const data = new TextEncoder().encode('an update')
    const blob = await codec.seal('d-one', 'update', data)
    expect(await codec.open('d-one', 'update', blob)).toEqual(data)
    const changed = blob.slice()
    changed[changed.length - 1] ^= 1
    expect(await codec.open('d-one', 'update', changed)).toBeNull()
    expect(await codec.open('d-one', 'update', blob.subarray(0, blob.length - 3))).toBeNull()
    expect(await codec.open('d-one', 'snapshot', blob)).toBeNull()
    await codec.seal('d-two', 'update', data)
    expect(await codec.open('d-two', 'update', blob)).toBeNull()
    const stranger = new EncryptedCodec(files, new Uint8Array(32).fill(1))
    expect(await stranger.open('d-one', 'update', blob)).toBeNull()
  })

  it('applies nothing of an update that was tampered with', async () => {
    const root = join(dir, 'cloud')
    const files = folderFiles(root)
    const vault = await createVault(files, 'pw', COST)
    const a = device('a', files, new EncryptedCodec(files, vault))
    const b = device('b', files, new EncryptedCodec(files, vault))
    a.service.addCard({ deckId: 1, front: 'q', back: 'a', tags: '' })
    await a.sync()
    for (const [path, data] of tree(root)) {
      if (!path.endsWith('.yupd')) continue
      data[data.length - 1] ^= 1
      writeFileSync(join(root, path), data)
    }
    await b.sync()
    expect(fronts(b)).toEqual([])
    expect(b.transport.problems.length).toBeGreaterThan(0)
  })
})

/** A small WebDAV server over a map of files. */
function webdavServer(user: string, password: string): Promise<{ server: Server; url: string; files: Map<string, Buffer>; folders: Set<string> }> {
  const files = new Map<string, Buffer>()
  const folders = new Set<string>()
  const expected = `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const path = decodeURIComponent(new URL(req.url!, 'http://x').pathname).replace(/\/+$/, '')
      const answer = (status: number, body: string | Buffer = ''): void => void res.writeHead(status).end(body)
      if (req.headers.authorization !== expected) return answer(401)
      if (!path.startsWith('/dav')) return answer(404)
      const parent = path.slice(0, path.lastIndexOf('/'))
      if (req.method === 'MKCOL') {
        if (folders.has(path)) return answer(405)
        if (parent !== '' && !folders.has(parent)) return answer(409)
        folders.add(path)
        return answer(201)
      }
      if (req.method === 'PUT') {
        if (!folders.has(parent)) return answer(409)
        if (req.headers['if-none-match'] === '*' && files.has(path)) return answer(412)
        files.set(path, Buffer.concat(chunks))
        return answer(201)
      }
      if (req.method === 'GET') return files.has(path) ? answer(200, files.get(path)) : answer(404)
      if (req.method === 'DELETE') return files.delete(path) ? answer(204) : answer(404)
      if (req.method === 'PROPFIND') {
        if (!folders.has(path)) return answer(404)
        const children = [...folders, ...files.keys()].filter((p) => p.slice(0, p.lastIndexOf('/')) === path)
        const hrefs = [path + '/', ...children.map((p) => (folders.has(p) ? p + '/' : p))].map((p) => p.split('/').map(encodeURIComponent).join('/'))
        return answer(207, `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${hrefs.map((h) => `<d:response><d:href>${h}</d:href></d:response>`).join('')}</d:multistatus>`)
      }
      answer(405)
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/dav/Brain Space`, files, folders })))
}

describe('WebDAV', () => {
  it('syncs two devices through a WebDAV server, encrypted', async () => {
    const dav = await webdavServer('ada', 'pass word')
    closers.push(() => dav.server.close())
    dav.folders.add('/dav')
    const files = (): Files => webdavFiles({ url: dav.url, user: 'ada', password: 'pass word' })
    await writeFormat(files(), 'aes-256-gcm')
    const vault = await createVault(files(), 'pw', COST)
    const a = device('a', files(), new EncryptedCodec(files(), vault))
    const b = device('b', files(), new EncryptedCodec(files(), await unlockVault(files(), 'pw')))
    a.media.set('pic.png', new Uint8Array([4, 5, 6]))
    a.service.addCard({ deckId: 1, front: 'über WebDAV <img src="pic.png">', back: 'x', tags: '' })
    await a.sync()
    await b.sync()
    b.service.addCard({ deckId: b.service.decks()[0].id, front: 'zurück', back: 'y', tags: '' })
    await b.sync()
    await a.sync()
    expect(fronts(a)).toEqual(['zurück', 'über WebDAV <img src="pic.png">'])
    expect(fronts(b)).toEqual(fronts(a))
    expect(b.media.get('pic.png')).toEqual(new Uint8Array([4, 5, 6]))
    expect(dav.files.has('/dav/Brain Space/format.json')).toBe(true)
    for (const data of dav.files.values()) expect(data.includes('WebDAV')).toBe(false)
  })

  it('says when the password is wrong', async () => {
    const dav = await webdavServer('ada', 'right')
    closers.push(() => dav.server.close())
    await expect(webdavFiles({ url: dav.url, user: 'ada', password: 'wrong' }).list('')).rejects.toThrow(/refused the user name or password/)
  })

  it('writes a file only once', async () => {
    const dav = await webdavServer('ada', 'pw')
    closers.push(() => dav.server.close())
    dav.folders.add('/dav')
    const files = webdavFiles({ url: dav.url, user: 'ada', password: 'pw' })
    await files.write('docs/d/a/000000000001.yupd', new Uint8Array([1]))
    await expect(files.write('docs/d/a/000000000001.yupd', new Uint8Array([2]))).rejects.toThrow(FileExists)
    expect(dav.files.get('/dav/Brain Space/docs/d/a/000000000001.yupd')).toEqual(Buffer.from([1]))
    await writeFormat(files, 'none')
    await writeFormat(files, 'none')
  })

  it('sends If-None-Match unless the file may be replaced', async () => {
    const puts: (string | null)[] = []
    const fetch = ((_url: string, init: RequestInit) => {
      if (init.method !== 'PUT') return Promise.resolve(new Response(null, { status: 201 }))
      const condition = new Headers(init.headers).get('If-None-Match')
      puts.push(condition)
      return Promise.resolve(new Response(null, { status: condition === '*' ? 412 : 201 }))
    }) as typeof globalThis.fetch
    const files = webdavFiles({ url: 'https://cloud.example.org/dav', user: 'ada', password: 'pw', fetch })
    await files.write('format.json', new Uint8Array([1]), { replace: true })
    await expect(files.write('format.json', new Uint8Array([1]))).rejects.toMatchObject({ name: 'FileExists', path: 'format.json' })
    expect(puts).toEqual([null, '*'])
  })

  it('refuses a path that leaves the folder, without asking the server', async () => {
    const asked: string[] = []
    const fetch = ((url: string) => {
      asked.push(url)
      return Promise.resolve(new Response(null, { status: 201 }))
    }) as unknown as typeof globalThis.fetch
    const files = webdavFiles({ url: 'https://cloud.example.org/dav', user: 'ada', password: 'pw', fetch })
    for (const path of ['docs/../../escaped', 'docs/./x', 'docs/d-/../x/1.yupd']) {
      // the message itself: a refused path is not a connection problem
      const refused = { message: `${path} is not a valid sync path` }
      await expect(files.write(path, new Uint8Array([1]))).rejects.toMatchObject(refused)
      await expect(files.remove(path)).rejects.toMatchObject(refused)
      await expect(files.read(path)).rejects.toMatchObject(refused)
      await expect(files.list(path)).rejects.toMatchObject(refused)
    }
    expect(asked).toEqual([])
  })

  it('reads a listing with escaped names, and skips a name it cannot read', async () => {
    const hrefs = ['/dav/x/', '/dav/x/bad%ZZ', '/dav/x/a&#38;b', '/dav/x/c&amp;d', '/dav/x/e&#x26;f', '/dav/x/&lt;g&gt;&quot;&apos;', 'https://cloud.example.org/dav/x/%C3%BCber', '/dav/x/sub/']
    const body = `<?xml version="1.0"?><D:multistatus xmlns:D="DAV:">${hrefs.map((h) => `<D:response><D:href>${h}</D:href></D:response>`).join('')}</D:multistatus>`
    const fetch = (() => Promise.resolve(new Response(body, { status: 207 }))) as unknown as typeof globalThis.fetch
    const files = webdavFiles({ url: 'https://cloud.example.org/dav/x', user: 'ada', password: 'pw', fetch })
    expect(await files.list('')).toEqual(['a&b', 'c&d', 'e&f', `<g>"'`, 'über', 'sub'])
  })

  it('names what the server answered', async () => {
    const answering = (status: number): Files =>
      webdavFiles({ url: 'https://cloud.example.org/dav', user: 'ada', password: 'pw', fetch: (() => Promise.resolve(new Response(null, { status }))) as unknown as typeof fetch })
    await expect(answering(401).list('')).rejects.toThrow(/refused the user name or password/)
    await expect(answering(403).list('')).rejects.toThrow('The WebDAV server refused access (forbidden).')
    await expect(answering(423).remove('x')).rejects.toThrow(/locked/)
    await expect(answering(507).write('x', new Uint8Array([1]))).rejects.toThrow(/storage space|quota/)
  })

  it('says when the server certificate is not trusted', async () => {
    const failing = (error: Error): Files =>
      webdavFiles({ url: 'https://cloud.example.org/dav', user: 'ada', password: 'pw', fetch: (() => Promise.reject(error)) as unknown as typeof fetch })
    const selfSigned = Object.assign(new Error('fetch failed'), { cause: Object.assign(new Error('self-signed certificate'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }) })
    await expect(failing(selfSigned).list('')).rejects.toThrow(/certificate is not trusted.*self-signed/)
    const unverified = Object.assign(new Error('unable to verify the first certificate'), { code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' })
    await expect(failing(unverified).read('x')).rejects.toThrow(/certificate is not trusted/)
    await expect(failing(new Error('getaddrinfo ENOTFOUND cloud.example.org')).list('')).rejects.toThrow(/cannot be reached: getaddrinfo ENOTFOUND/)
  })

  it('accepts https addresses only, except on this computer', () => {
    expect(webdavUrl(' https://cloud.example.org/dav/BrainSpace/ ')).toBe('https://cloud.example.org/dav/BrainSpace')
    expect(webdavUrl('http://localhost:8080/dav')).toBe('http://localhost:8080/dav')
    expect(() => webdavUrl('http://cloud.example.org/dav')).toThrow(/https/)
    expect(() => webdavUrl('cloud.example.org')).toThrow(/https/)
  })
})
