import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Store } from '../../main/db'
import { DiskLibrary } from '../../main/library'
import { MediaStore } from '../../main/media'
import { Notes } from '../../main/notes'
import { Service } from '../../main/service'
import { SyncController } from '../../main/sync'
import type { TextChange } from '../../shared/liveNotes'
import { DEFAULT_SPACE_DEFAULTS, generateSpace } from '../../shared/spaces'
import { SYNC_FILES_SETTING, SYNC_SETTING } from '../controller'
import { createVault } from '../crypto'
import { ServerClient, serverVault } from '../server'
import { FakeSpaceServer } from './fakeSpaceServer'

const COST = { memory: 64, iterations: 1, parallelism: 1 }
const START = '# Groups\n\nA group is a set.\n'

interface Inner {
  liveNotes: { gapMs: number; notes: Map<string, unknown>; isStopped: boolean; checks: ReturnType<typeof setInterval> | null; pumps: Map<string, ReturnType<typeof setTimeout> | null> } | null
  loadLiveNotes(): Promise<{ gapMs: number }>
  receivedPresence(data: string): void
  live: { server: { transport: { presenceEvent(data: string): Promise<string | null> } } }
}

interface Device {
  user: string
  sync: SyncController
  store: Store
  inner: Inner
  told: string[]
  write(path: string, text: string): void
  read(path: string): string
}

let dir: string
let server: FakeSpaceServer
let devices: Device[]
let sent: { from: string; bytes: number }[]
let isOffline = false
let secrets: Map<string, string>

async function device(user: string): Promise<Device> {
  const isRestart = existsSync(join(dir, `${user}.db`))
  const store = new Store(join(dir, `${user}.db`))
  const service = new Service(store)
  const notes = new Notes(join(dir, `${user}-notes`))
  mkdirSync(notes.root, { recursive: true })
  service.setSetting(SYNC_FILES_SETTING, true)
  const told: string[] = []
  const fetched = (async (input: string, init?: RequestInit) => {
    const response = await server.fetch(input, init)
    const [, doc] = /\/docs\/([^/]+)\/presence$/.exec(new URL(input).pathname) ?? []
    if (!doc || !response.ok) return response
    const data = Buffer.from(new Uint8Array(init!.body as unknown as ArrayBuffer))
    sent.push({ from: user, bytes: data.length })
    for (const one of devices.filter((other) => !isOffline && other.user !== user && server.has(doc, other.user))) {
      const opened = await one.inner.live.server.transport.presenceEvent(JSON.stringify({ doc, from: user, data: data.toString('base64') }))
      if (opened) one.inner.receivedPresence(opened)
    }
    return response
  }) as typeof fetch
  if (!isRestart) {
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
    onLiveNote: (session) => told.push(session),
    fetch: fetched,
    secrets: {
      get: (name) => Promise.resolve(secrets.get(`${user}/${name}`) ?? null),
      set: (name, value) => Promise.resolve(void secrets.set(`${user}/${name}`, value)),
      delete: (name) => Promise.resolve(void secrets.delete(`${user}/${name}`))
    },
    library: new DiskLibrary({ service, notes: () => notes, trash: (file) => Promise.resolve(rmSync(file, { recursive: true })) })
  })
  const write = (path: string, text: string): void => {
    mkdirSync(dirname(join(notes.root, path)), { recursive: true })
    writeFileSync(join(notes.root, path), text)
  }
  const made = { user, sync, store, told, write, read: (path: string) => readFileSync(join(notes.root, path), 'utf8'), inner: sync as unknown as Inner }
  devices.push(made)
  return made
}

async function settle(rounds = 3): Promise<void> {
  for (let round = 0; round < rounds; round++) for (const { sync } of devices) expect((await sync.now()).server.error).toBeNull()
}

async function people(role: 'read' | 'write' = 'write'): Promise<{ ada: Device; bob: Device }> {
  const ada = await device('ada')
  ada.write('Algebra/Groups.md', START)
  ada.write('Algebra/Private/Secret.md', 'mine')
  new Service(ada.store).setSetting('spaces', { Algebra: generateSpace([], DEFAULT_SPACE_DEFAULTS) })
  await ada.sync.shareSpace('Algebra')
  const { url } = (await ada.sync.sharedSpaceCreateLink('Algebra', { role, expiresInDays: null, uses: null })).links[0]
  const bob = await device('bob')
  await settle()
  await bob.sync.sharedSpaceJoin(url!)
  await settle()
  await ada.sync.sharedSpaceInfo('Algebra')
  await bob.sync.sharedSpaceInfo('Algebra')
  return { ada, bob }
}

const applied = (text: string, changes: readonly TextChange[]): string => [...changes].reverse().reduce((now, { from, to, insert }) => now.slice(0, from) + insert + now.slice(to), text)

class Window {
  text: string
  canEdit = true
  private version = -1

  private constructor(private readonly on: Device, private readonly path: string, readonly session: string) {
    this.text = on.read(path)
  }

  static async open(on: Device, path = 'Algebra/Groups.md'): Promise<Window> {
    const session = await on.sync.liveNoteJoin(path, on.read(path), on.read(path))
    expect(session).not.toBeNull()
    ;(await on.inner.loadLiveNotes()).gapMs = 5
    const window = new Window(on, path, session!)
    window.look()
    return window
  }

  look(changes: TextChange[] = [], save = false): boolean {
    const answer = this.on.sync.liveNoteSync(this.session, { version: this.version, changes, selection: null, save })
    if (!answer) return false
    this.canEdit = answer.canEdit
    if (answer.accepted) this.text = applied(this.text, changes)
    for (const missed of answer.changes) this.text = applied(this.text, missed)
    this.version = answer.version
    return save ? answer.saved : true
  }

  add(insert: string, place?: number): void {
    this.look()
    const at = place ?? this.text.length
    this.look([{ from: at, to: at, insert }])
  }
}

const arrives = (window: Window, text: string): Promise<void> =>
  vi.waitFor(() => {
    window.look()
    expect(window.text).toBe(text)
  }, { timeout: 5000, interval: 10 })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-live-'))
  server = new FakeSpaceServer()
  devices = []
  sent = []
  isOffline = false
  secrets = new Map()
})

afterEach(async () => {
  for (const { sync, store } of devices) {
    await sync.stop()
    store.close()
  }
  rmSync(dir, { recursive: true, force: true })
})

async function restart(d: Device): Promise<Device> {
  await d.sync.stop()
  d.store.close()
  devices = devices.filter((one) => one !== d)
  return device(d.user)
}

describe('writing in a note of a shared space together', () => {
  it('has nothing twice after a restart, whether or not the typing was saved', async () => {
    const { ada, bob } = await people()
    const [left, right] = [await Window.open(ada), await Window.open(bob)]
    left.add('from ada\n')
    await arrives(right, `${START}from ada\n`)
    expect(left.look([], true)).toBe(true)
    expect(right.look([], true)).toBe(true)
    left.add('not saved\n')
    const again = await restart(ada)
    bob.sync.liveNoteLeave(right.session)
    await settle()
    expect(again.read('Algebra/Groups.md')).toBe(`${START}from ada\nnot saved\n`)
    expect(bob.read('Algebra/Groups.md')).toBe(`${START}from ada\nnot saved\n`)
  })

  it('has nothing twice after a crash that followed a save', async () => {
    const { ada, bob } = await people()
    const [left, right] = [await Window.open(ada), await Window.open(bob)]
    left.add('from ada\n')
    await arrives(right, `${START}from ada\n`)
    expect(left.look([], true)).toBe(true)
    const crashed = ada.inner.liveNotes!
    crashed.isStopped = true
    clearInterval(crashed.checks!)
    crashed.pumps.forEach((pump) => clearTimeout(pump!))
    ada.inner.liveNotes = null
    const again = await restart(ada)
    await settle()
    expect(right.look([], true)).toBe(true)
    await settle()
    for (const one of [again, bob]) expect(one.read('Algebra/Groups.md')).toBe(`${START}from ada\n`)
  })

  it('brings typing across before any sync, and the sync adds nothing twice', async () => {
    const { ada, bob } = await people()
    const [left, right] = [await Window.open(ada), await Window.open(bob)]
    left.add('from ada\n')
    await arrives(right, `${START}from ada\n`)
    right.add('from bob\n')
    await arrives(left, `${START}from ada\nfrom bob\n`)
    expect(left.look([], true)).toBe(true)
    expect(ada.read('Algebra/Groups.md')).toBe(left.text)
    expect(bob.read('Algebra/Groups.md')).toBe(START)
    await settle()
    expect(right.look([], true)).toBe(true)
    right.add('more\n')
    await settle()
    await arrives(left, `${START}from ada\nfrom bob\nmore\n`)
    ada.sync.liveNoteLeave(left.session)
    bob.sync.liveNoteLeave(right.session)
    await settle()
    for (const one of devices) expect(one.read('Algebra/Groups.md')).toBe(`${START}from ada\nfrom bob\nmore\n`)
  })

  it('stays right while both type, save and sync over and over', async () => {
    const { ada, bob } = await people()
    const windows = [await Window.open(ada), await Window.open(bob)]
    for (let round = 0; round < 12; round++) {
      const [one, other] = round % 2 ? windows : [...windows].reverse()
      one.add(`<${round}>`, 9)
      other.add(`${round}\n`)
      one.look([], true)
      if (round % 3 === 0) other.look([], true)
      await Promise.all(devices.map(({ sync }) => sync.now()))
    }
    await settle()
    await vi.waitFor(() => {
      windows.forEach((one) => one.look())
      expect(windows[0].text).toBe(windows[1].text)
    }, { timeout: 5000 })
    for (let round = 0; round < 12; round++) {
      expect(windows[0].text.split(`<${round}>`)).toHaveLength(2)
      expect(windows[0].text.split('\n').filter((line) => line === String(round))).toHaveLength(1)
    }
    for (const [i, one] of devices.entries()) one.sync.liveNoteLeave(windows[i].session)
    await settle()
    for (const one of devices) expect(one.read('Algebra/Groups.md')).toBe(windows[0].text)
  })

  it('keeps what one typed when no live message arrives', async () => {
    const { ada, bob } = await people()
    const [left, right] = [await Window.open(ada), await Window.open(bob)]
    isOffline = true
    left.add('from ada\n')
    right.add('Top\n', 0)
    left.look([], true)
    right.look([], true)
    await settle()
    await arrives(left, `Top\n${START}from ada\n`)
    await arrives(right, left.text)
  })

  it('merges an edit made in another program', async () => {
    const { ada, bob } = await people()
    const [left, right] = [await Window.open(ada), await Window.open(bob)]
    left.add('from ada\n')
    expect(left.look([], true)).toBe(true)
    ada.write('Algebra/Groups.md', `Elsewhere\n${ada.read('Algebra/Groups.md')}`)
    await arrives(right, left.text)
    right.add('from bob\n')
    await arrives(left, `${START}from ada\nfrom bob\n`)
    expect(left.look([], true)).toBe(true)
    expect(ada.read('Algebra/Groups.md')).toBe(`Elsewhere\n${START}from ada\nfrom bob\n`)
    await arrives(right, ada.read('Algebra/Groups.md'))
  })

  it('names only the one who typed in the activity', async () => {
    const { ada, bob } = await people()
    const [left, right] = [await Window.open(ada), await Window.open(bob)]
    left.add('from ada\n')
    await arrives(right, `${START}from ada\n`)
    left.look([], true)
    await settle()
    const entries = (await bob.sync.spaceActivity('Algebra', {})).entries.filter(({ action }) => action === 'edited')
    expect(entries.map(({ by, name }) => `${by} ${name}`)).toEqual(['ada Groups.md'])
  })

  it('lets a reader follow, and takes nothing from them', async () => {
    const { ada, bob } = await people('read')
    const [left, right] = [await Window.open(ada), await Window.open(bob)]
    left.add('from ada\n')
    await arrives(right, `${START}from ada\n`)
    expect([left.canEdit, right.canEdit]).toEqual([true, false])
    right.add('no')
    await settle()
    expect(left.text).not.toContain('no\n')
    expect(ada.read('Algebra/Groups.md')).not.toContain('no')
  })

  it('ends when the note is deleted, and when one leaves the space', async () => {
    const { ada, bob } = await people()
    const [left, right] = [await Window.open(ada), await Window.open(bob)]
    rmSync(join(dir, 'ada-notes', 'Algebra', 'Groups.md'))
    await settle()
    expect(right.look()).toBe(false)
    expect(left.look()).toBe(false)
    bob.write('Algebra/Rings.md', 'Rings\n')
    await settle()
    const again = await Window.open(bob, 'Algebra/Rings.md')
    await bob.sync.sharedSpaceLeave('Algebra')
    expect(again.look()).toBe(false)
  })

  it('opens only notes that are shared, and stays within what the server takes', async () => {
    const { ada, bob } = await people()
    ada.write('Diary.md', 'mine')
    await settle()
    for (const path of ['Algebra/Private/Secret.md', 'Diary.md', 'Algebra/None.md', '../x.md']) expect(await ada.sync.liveNoteJoin(path, 'mine', 'mine')).toBeNull()
    expect(ada.inner.liveNotes).toBeNull()
    const [left, right] = [await Window.open(ada), await Window.open(bob)]
    left.add('ä'.repeat(9000))
    await arrives(right, left.text)
    expect(Math.max(...sent.map(({ bytes }) => bytes))).toBeLessThanOrEqual(4096)
  })
})

it('loads nothing without a shared space', async () => {
  const ada = await device('ada')
  ada.write('Algebra/Groups.md', START)
  await ada.sync.now()
  expect(await ada.sync.liveNoteJoin('Algebra/Groups.md', START, START)).toBeNull()
  expect(ada.sync.liveNoteSync('x', { version: 0, changes: [], selection: null })).toBeNull()
  expect(ada.inner.liveNotes).toBeNull()
  expect(sent).toEqual([])
})
