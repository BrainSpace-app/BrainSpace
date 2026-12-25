import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { SyncProgress } from '../../shared/spaceActivity'
import type { SyncStatus, SyncTarget } from '../../shared/sync'
import { Store } from '../db'
import { DiskLibrary } from '../library'
import { MediaStore } from '../media'
import { Notes } from '../notes'
import type { PluginSyncHost } from '../pluginSync'
import { Service } from '../service'
import { SyncController } from '../sync'

const KB = 1024
const ROOT = '/dav'
const WEBDAV: SyncTarget = { kind: 'webdav', url: `http://localhost${ROOT}`, user: 'ada', password: 'x' }
const PLUGIN: SyncTarget = { kind: 'plugin', pluginId: 'box', targetId: 'box' }

let dir: string
let open: { store: Store; sync: SyncController }[]
let stored: Map<string, Uint8Array>
let bytesPerSecond: number

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const lineTime = (bytes: number): Promise<void> => pause((bytes / bytesPerSecond) * 1000)

function slowly(data: Uint8Array): ReadableStream<Uint8Array> {
  let at = 0
  return new ReadableStream({
    async pull(controller) {
      const part = data.subarray(at, at + 64 * KB)
      await lineTime(part.length)
      controller.enqueue(part)
      at += part.length
      if (at >= data.length) controller.close()
    }
  })
}

const webdav = (async (input: string, init: { method: string; body?: Uint8Array }) => {
  const path = decodeURIComponent(new URL(input).pathname).slice(ROOT.length + 1)
  if (init.method === 'MKCOL') return new Response(null, { status: 201 })
  if (init.method === 'PROPFIND') {
    const names = new Set([...stored.keys()].filter((key) => !path || key.startsWith(`${path}/`)).map((key) => key.slice(path ? path.length + 1 : 0).split('/')[0]))
    return new Response([...names].map((name) => `<d:href>${ROOT}/${path ? `${path}/` : ''}${name}</d:href>`).join(''), { status: 207 })
  }
  if (init.method === 'PUT') {
    await lineTime(init.body!.length)
    stored.set(path, new Uint8Array(init.body!))
    return new Response(null, { status: 201 })
  }
  const data = stored.get(path)
  if (!data) return new Response(null, { status: 404 })
  return new Response(slowly(data), { headers: { 'Content-Length': String(data.length) } })
}) as unknown as typeof fetch

const plugin: PluginSyncHost = {
  describe: () => ({ pluginName: 'Box', label: 'Box', live: true }),
  async call(_plugin, _target, op, args) {
    if (op === 'list') return [...stored].filter(([path]) => path.startsWith(args.prefix as string)).map(([path, data]) => ({ path, size: data.length, modified: 1 }))
    const path = args.path as string
    if (op === 'delete') return void stored.delete(path)
    if (op === 'write') {
      const data = new Uint8Array(Buffer.from(args.base64 as string, 'base64'))
      await lineTime(data.length)
      stored.set(path, data)
      return {}
    }
    const data = stored.get(path)
    await lineTime(data?.length ?? 0)
    return { base64: data ? Buffer.from(data).toString('base64') : null }
  }
}

function device(name: string): { root: string; sync: SyncController; statuses: { at: number; status: SyncStatus }[] } {
  const root = join(dir, name)
  mkdirSync(root)
  const store = new Store(join(dir, `${name}.db`))
  const service = new Service(store)
  const notes = new Notes(root)
  const statuses: { at: number; status: SyncStatus }[] = []
  const library = new DiskLibrary({ service, notes: () => notes, trash: (file) => Promise.resolve(rmSync(file, { recursive: true })) })
  const sync = new SyncController({ store, service, media: new MediaStore(join(dir, `${name}-media`)), library, backupDir: join(dir, `${name}-backups`), pluginTargets: plugin, fetch: webdav, emit: (status) => statuses.push({ at: Date.now(), status }), changed: () => {} })
  open.push({ store, sync })
  return { root, sync, statuses }
}

const progressOf = (d: ReturnType<typeof device>): { at: number; progress: SyncProgress }[] =>
  d.statuses.flatMap(({ at, status }) => (status.cloud.progress ? [{ at, progress: status.cloud.progress }] : []))

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-syncprogress-'))
  open = []
  stored = new Map()
  bytesPerSecond = 1000 * KB
})
afterEach(async () => {
  for (const { sync, store } of open) {
    await sync.stop()
    store.close()
  }
  rmSync(dir, { recursive: true, force: true })
})

it.each([
  ['a WebDAV server', WEBDAV],
  ["a plug-in's storage", PLUGIN]
])('tells how far the first syncs of two devices with %s are', async (_, target) => {
  const a = device('a')
  const sizes = [...Array.from({ length: 30 }, () => 20 * KB), 2000 * KB, ...Array.from({ length: 10 }, () => 150 * KB)]
  const total = sizes.reduce((sum, size) => sum + size, 0)
  sizes.forEach((size, i) => writeFileSync(join(a.root, `file ${String(i).padStart(2, '0')}.pdf`), randomBytes(size)))
  await a.sync.connect({ target, password: null, unencrypted: true })
  const b = device('b')
  await b.sync.connect({ target, password: null, unencrypted: true })
  expect(readdirSync(b.root).filter((name) => name.endsWith('.pdf'))).toHaveLength(sizes.length)
  for (const [d, phase] of [[a, 'uploading'], [b, 'downloading']] as const) {
    const told = progressOf(d)
    expect(told.length).toBeGreaterThan(2)
    expect(told.every(({ progress }) => progress.phase === phase)).toBe(true)
    for (const [i, { at, progress }] of told.entries()) {
      expect(progress.done).toBeLessThanOrEqual(progress.total)
      expect(progress.total).toBeGreaterThanOrEqual(total)
      expect(progress.total).toBeLessThan(total * 1.02)
      if (i) expect(progress.done).toBeGreaterThanOrEqual(told[i - 1].progress.done)
      if (i) expect(at - told[i - 1].at).toBeGreaterThan(400)
    }
    expect(told.some(({ progress }) => progress.remainingMs !== null)).toBe(true)
    expect(d.statuses.at(-1)!.status.cloud).toMatchObject({ state: 'idle', progress: null, error: null })
  }
})

it('says nothing more for a short sync or one with nothing to do', async () => {
  bytesPerSecond = 1e9
  const a = device('a')
  writeFileSync(join(a.root, 'small.pdf'), randomBytes(1000))
  await a.sync.connect({ target: WEBDAV, password: null, unencrypted: true })
  expect(progressOf(a)).toEqual([])
  const before = a.statuses.length
  await a.sync.now()
  expect(a.statuses.length - before).toBe(2)
})

it('clears the progress when the sync fails half way, and goes on with what is left', async () => {
  const a = device('a')
  for (let i = 0; i < 12; i++) writeFileSync(join(a.root, `${i}.pdf`), randomBytes(400 * KB))
  let isOffline = false
  const stopping = setInterval(() => {
    if (!progressOf(a).length) return
    clearInterval(stopping)
    isOffline = true
  }, 50)
  const put = stored.set.bind(stored)
  stored.set = (path, data) => {
    if (isOffline && path.includes('/media/')) throw new Error('offline')
    return put(path, data)
  }
  await a.sync.connect({ target: WEBDAV, password: null, unencrypted: true })
  expect(progressOf(a).length).toBeGreaterThan(0)
  expect(a.sync.status().cloud.progress).toBeNull()
  const sent = [...stored.keys()].filter((path) => path.includes('/media/')).length
  expect(sent).toBeLessThan(12)
  isOffline = false
  bytesPerSecond /= 4
  const from = a.statuses.length
  await a.sync.now()
  const again = a.statuses.slice(from).flatMap(({ status }) => status.cloud.progress ?? [])
  expect(again[0].total).toBeLessThanOrEqual((12 - sent) * 400 * KB + 10 * KB)
  expect([...stored.keys()].filter((path) => path.includes('/media/'))).toHaveLength(12)
})

it('loads and starts nothing while sync is not set up', async () => {
  const a = device('a')
  a.sync.start()
  await pause(50)
  await a.sync.now()
  expect((a.sync as unknown as { tracker: unknown }).tracker).toBeNull()
  expect(progressOf(a)).toEqual([])
})
