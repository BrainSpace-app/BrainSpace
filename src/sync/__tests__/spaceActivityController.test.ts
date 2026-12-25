import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Store } from '../../main/db'
import { DiskLibrary } from '../../main/library'
import { MediaStore } from '../../main/media'
import { Notes } from '../../main/notes'
import { Service } from '../../main/service'
import { SyncController } from '../../main/sync'
import { HERE_FOR_MS } from '../../shared/sharedSpaces'
import { DEFAULT_SPACE_DEFAULTS, generateSpace } from '../../shared/spaces'
import { SYNC_FILES_SETTING, SYNC_SETTING } from '../controller'
import { createVault } from '../crypto'
import { ServerClient, type ServerTransport, serverVault } from '../server'
import { FakeSpaceServer } from './fakeSpaceServer'

const COST = { memory: 64, iterations: 1, parallelism: 1 }
const ANY_LINK = { role: 'write', expiresInDays: null, uses: null } as const
const GAP_MS = 10_000

interface Inner {
  tick(): void
  receivedPresence(data: string): void
  workers: object | null
  activity: object | null
  engine: { activity: object | null }
  live: { server: { transport: ServerTransport & { presenceEvent(data: string): Promise<string | null> } } }
}

interface Device {
  user: string
  service: Service
  sync: SyncController
  store: Store
  changed: string[]
  inner: Inner
  write(path: string, text: string): void
}

let dir: string
let now: number
let server: FakeSpaceServer
let devices: Device[]
let payloads: string[]
let sending = 0

const wait = (ms: number): void => void (now += ms)

async function deliver(from: string, doc: string, body: Uint8Array): Promise<void> {
  for (const one of devices.filter(({ user }) => user !== from && server.has(doc, user))) {
    const opened = await one.inner.live.server.transport.presenceEvent(JSON.stringify({ doc, from, data: Buffer.from(body).toString('base64') }))
    payloads.push(opened!)
    one.inner.receivedPresence(opened!)
  }
}

async function device(user: string, connected = true): Promise<Device> {
  const store = new Store(join(dir, `${user}.db`))
  const service = new Service(store)
  const notes = new Notes(join(dir, `${user}-notes`))
  mkdirSync(notes.root, { recursive: true })
  service.setSetting(SYNC_FILES_SETTING, true)
  const changed: string[] = []
  const fetched = (async (input: string, init?: RequestInit) => {
    sending++
    try {
      const response = await server.fetch(input, init)
      const [, doc] = /\/docs\/([^/]+)\/presence$/.exec(new URL(input).pathname) ?? []
      if (doc && response.ok) await deliver(user, doc, new Uint8Array(init!.body as unknown as ArrayBuffer))
      return response
    } finally {
      sending--
    }
  }) as typeof fetch
  if (connected) {
    const tokens = { access: user, refresh: `renew ${user}` }
    const vault = Buffer.from(await createVault(serverVault(new ServerClient({ url: server.url, tokens, onTokens: () => {}, fetch: server.fetch })), 'a sync password', COST, { keyPair: true })).toString('base64')
    service.setSetting(SYNC_SETTING, { device: `${user}-device`, cloud: null, server: { target: { kind: 'server', url: server.url, user }, vault, tokens, lastSync: null, encrypted: true } })
  }
  const sync = new SyncController({
    store,
    service,
    media: new MediaStore(join(dir, `${user}-media`)),
    backupDir: join(dir, `${user}-backups`),
    emit: () => {},
    changed: () => {},
    onSpaceActivity: (space) => changed.push(space),
    clock: () => now,
    fetch: fetched,
    library: new DiskLibrary({ service, notes: () => notes, trash: (file) => Promise.resolve(rmSync(file, { recursive: true })) })
  })
  const write = (path: string, text: string): void => {
    mkdirSync(dirname(join(notes.root, path)), { recursive: true })
    writeFileSync(join(notes.root, path), text)
  }
  const made = { user, service, sync, store, changed, write, inner: sync as unknown as Inner }
  devices.push(made)
  return made
}

async function settle(): Promise<void> {
  for (let round = 0; round < 3; round++) for (const { sync } of devices) expect((await sync.now()).server.error).toBeNull()
}

async function sharedBy(ada: Device): Promise<string> {
  ada.write('Uni/Algebra/Groups.md', '# Groups\n')
  ada.write('Uni/Algebra/Private/Secret.md', 'mine')
  ada.write('Uni/Diary.md', 'mine')
  ada.service.setSetting('spaces', { 'Uni/Algebra': generateSpace([], DEFAULT_SPACE_DEFAULTS) })
  expect(await ada.sync.shareSpace('Uni/Algebra')).toMatchObject({ shared: true, reason: null })
  return (await ada.sync.sharedSpaceCreateLink('Uni/Algebra', ANY_LINK)).links[0].url!
}

async function twoPeople(): Promise<{ ada: Device; bob: Device; url: string }> {
  const ada = await device('ada')
  const url = await sharedBy(ada)
  const bob = await device('bob')
  await settle()
  expect(await bob.sync.sharedSpaceJoin(url)).toMatchObject({ path: 'Algebra' })
  await settle()
  await ada.sync.sharedSpaceInfo('Uni/Algebra')
  for (const one of devices) one.changed.length = 0
  return { ada, bob, url }
}

const told = async (d: Device, space: string): Promise<string[]> => (await d.sync.spaceActivity(space, {})).entries.map(({ by, action, name }) => `${by} ${action} ${name}`)
const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20))

async function flushed(): Promise<void> {
  await import('../spaceWorkers')
  for (let calm = 0; calm < 3; calm = sending ? 0 : calm + 1) await pause()
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-activity-'))
  now = new Date(2026, 2, 10, 12).getTime()
  server = new FakeSpaceServer()
  devices = []
  payloads = []
})

afterEach(async () => {
  for (const { sync, store } of devices) {
    await sync.stop()
    store.close()
  }
  rmSync(dir, { recursive: true, force: true })
})

describe('the activity of a shared space in the app', () => {
  it('tells what others did, says when it changed, and counts it until one looks', async () => {
    const { ada, bob } = await twoPeople()
    bob.write('Algebra/Rings.md', '# Rings\n')
    wait(60_000)
    await settle()
    expect(await told(ada, 'Uni/Algebra')).toEqual(['bob added Rings.md', 'bob joined bob'])
    expect((await ada.sync.spaceActivity('Uni/Algebra', { limit: 1 }))).toMatchObject({ entries: [{ path: 'Uni/Algebra/Rings.md', isNew: true, me: false }], hasMore: true })
    expect(ada.changed).toContain('Uni/Algebra')
    expect(bob.changed).toContain('Algebra')
    expect((await ada.sync.spaceActivityUnseen())[0]).toMatchObject({ path: 'Uni/Algebra' })
    expect((await ada.sync.spaceActivityUnseen())[0].count).toBeGreaterThan(0)
    expect(await bob.sync.spaceActivityUnseen()).toEqual([{ path: 'Algebra', count: 0 }])
    ada.changed.length = 0
    await ada.sync.spaceActivitySeen('Uni/Algebra')
    expect(ada.changed).toEqual(['Uni/Algebra'])
    expect(await ada.sync.spaceActivityUnseen()).toEqual([{ path: 'Uni/Algebra', count: 0 }])
    await ada.sync.spaceActivitySeen('Uni/Algebra')
    await settle()
    expect(ada.changed).toEqual(['Uni/Algebra'])
    expect(await ada.sync.spaceActivity('Uni', {})).toEqual({ entries: [], hasMore: false })
  })

  it('tells who joined and left from the list of members, and nothing when it is seen for the first time', async () => {
    const { ada, bob, url } = await twoPeople()
    expect(await told(bob, 'Algebra')).toEqual([])
    expect(await told(ada, 'Uni/Algebra')).toEqual(['bob joined bob'])
    wait(HERE_FOR_MS)
    await bob.sync.sharedSpaceLeave('Algebra')
    await ada.sync.sharedSpaceInfo('Uni/Algebra')
    expect(await told(ada, 'Uni/Algebra')).toEqual(['bob left bob', 'bob joined bob'])
    wait(HERE_FOR_MS)
    const { path } = await bob.sync.sharedSpaceJoin(url)
    await ada.sync.sharedSpaceInfo('Uni/Algebra')
    expect(await told(ada, 'Uni/Algebra')).toEqual(['bob joined bob', 'bob left bob', 'bob joined bob'])
    expect(await told(bob, path)).toEqual([])
  })

  it('notices that someone left with a later sync, though the server does not say so', async () => {
    const { ada, bob } = await twoPeople()
    await bob.sync.sharedSpaceLeave('Algebra')
    await ada.sync.now()
    expect(await told(ada, 'Uni/Algebra')).toEqual(['bob joined bob'])
    ada.changed.length = 0
    wait(5 * 60_000)
    await ada.sync.now()
    expect(await told(ada, 'Uni/Algebra')).toEqual(['bob left bob', 'bob joined bob'])
    expect(ada.changed).toEqual(['Uni/Algebra'])
  })
})

describe('who works on what', () => {
  it('shows it to the others for a minute, and never to oneself', async () => {
    const { ada, bob } = await twoPeople()
    await bob.sync.spaceWorkingOn('Algebra', { path: 'Algebra/Groups.md' })
    await flushed()
    expect(payloads.map((text) => JSON.parse(text) as object)).toEqual([{ here: true, card: null, on: expect.any(String) as string, doc: expect.any(String) as string, from: 'bob' }])
    expect(await ada.sync.spaceWorkers('Uni/Algebra')).toEqual([{ name: 'bob', path: 'Uni/Algebra/Groups.md', deckId: null }])
    expect(await bob.sync.spaceWorkers('Algebra')).toEqual([])
    expect(ada.changed).toEqual(['Uni/Algebra'])
    wait(HERE_FOR_MS)
    expect(await ada.sync.spaceWorkers('Uni/Algebra')).toEqual([])
    ada.inner.tick()
    expect(ada.changed).toEqual(['Uni/Algebra', 'Uni/Algebra'])
  })

  it('is not sent too often, but the last item always arrives', async () => {
    const { ada, bob } = await twoPeople()
    bob.write('Algebra/Rings.md', '# Rings\n')
    await settle()
    await bob.sync.spaceWorkingOn('Algebra', { path: 'Algebra/Groups.md' })
    await bob.sync.spaceWorkingOn('Algebra', { path: 'Algebra/Rings.md' })
    await flushed()
    bob.inner.tick()
    await flushed()
    expect(payloads).toHaveLength(1)
    wait(GAP_MS)
    bob.inner.tick()
    await flushed()
    expect(await ada.sync.spaceWorkers('Uni/Algebra')).toMatchObject([{ path: 'Uni/Algebra/Rings.md' }])
    wait(GAP_MS)
    bob.inner.tick()
    await flushed()
    expect(payloads).toHaveLength(2)
    await bob.sync.spaceWorkingOn('Algebra', null)
    await bob.sync.sharedSpaceHere('Algebra')
    await flushed()
    expect(await ada.sync.spaceWorkers('Uni/Algebra')).toEqual([])
  })

  it('never names what is private or outside the space', async () => {
    const { ada } = await twoPeople()
    for (const path of ['Uni/Algebra/Private/Secret.md', 'Uni/Algebra/Private', 'Uni/Diary.md', 'Uni/Algebra/Nothing.md']) {
      wait(GAP_MS)
      await ada.sync.spaceWorkingOn('Uni/Algebra', { path })
    }
    const deck = ada.service.createDeck('Diary deck', null)
    await settle()
    wait(GAP_MS)
    await ada.sync.spaceWorkingOn('Uni/Algebra', { deckId: deck.id })
    await flushed()
    expect(payloads).toHaveLength(5)
    for (const payload of payloads) expect(JSON.parse(payload)).toEqual({ here: true, card: null, doc: expect.any(String) as string, from: 'ada' })
  })

  it('understands presence of an older app, and leaves out what is not an item here', async () => {
    const { ada, bob } = await twoPeople()
    const [{ doc }] = bob.sync.sharedSpaces()
    ada.inner.receivedPresence(JSON.stringify({ here: true, doc, from: 'bob' }))
    expect(ada.sync.sharedSpaces()[0].members.find(({ name }) => name === 'bob')?.here).toBe(true)
    for (const on of [7, null, {}, '', '../../etc', 'x'.repeat(5000), 'unknown-uid']) ada.inner.receivedPresence(JSON.stringify({ here: true, doc, from: 'bob', on }))
    ada.inner.receivedPresence(JSON.stringify({ here: true, doc, from: 'mallory', on: 'unknown-uid' }))
    await flushed()
    expect(await ada.sync.spaceWorkers('Uni/Algebra')).toEqual([])
  })
})

describe('without a shared space', () => {
  it.each([false, true])('loads nothing of the activity and tells nothing, with a server: %s', async (connected) => {
    const ada = await device('ada', connected)
    ada.write('Algebra/Groups.md', '# Groups\n')
    const deck = ada.service.createDeck('Rings', null)
    ada.service.addCard({ deckId: deck.id, front: 'a', back: 'b', tags: '' })
    if (connected) await ada.sync.now()
    ada.inner.tick()
    expect(await ada.sync.spaceActivity('Algebra', {})).toEqual({ entries: [], hasMore: false })
    expect(await ada.sync.spaceActivityUnseen()).toEqual([])
    expect(await ada.sync.spaceWorkers('Algebra')).toEqual([])
    await ada.sync.spaceWorkingOn('Algebra', { path: 'Algebra/Groups.md' })
    await ada.sync.spaceActivitySeen('Algebra')
    expect([ada.inner.workers, ada.inner.activity, ada.inner.engine.activity, ada.changed]).toEqual([null, null, null, []])
  })
})
