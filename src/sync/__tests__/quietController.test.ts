import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Store } from '../../main/db'
import { DiskLibrary } from '../../main/library'
import { MediaStore } from '../../main/media'
import { Notes } from '../../main/notes'
import { PdfAnnotations } from '../../main/pdfAnnotations'
import { Service } from '../../main/service'
import { SyncController } from '../../main/sync'
import { DEFAULT_SPACE_DEFAULTS, generateSpace } from '../../shared/spaces'
import type { DataChange } from '../../shared/dataChange'
import { LIVE_INTERVAL_MS, SYNC_FILES_SETTING, SYNC_SETTING, TYPING_GAP_MS } from '../controller'
import { createVault } from '../crypto'
import { ServerClient, ServerTransport, serverVault } from '../server'
import { FakeSpaceServer } from './fakeSpaceServer'

const COST = { memory: 64, iterations: 1, parallelism: 1 }
const NOTE = 'Algebra/Groups.md'
const MINUTE = 60_000

let dir: string
let now: number
let isLive: boolean
let server: FakeSpaceServer
let sync: SyncController
let service: Service
let say: (kind: string, data?: string) => void
let followed: (readonly string[] | null)[]
let listed: number
let told: (DataChange | undefined)[]
let isLiveBefore: PropertyDescriptor | undefined

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const tick = (): void => (sync as unknown as { tick(): void }).tick()
const write = (path: string, text: string): void => {
  mkdirSync(dirname(join(dir, 'notes', path)), { recursive: true })
  writeFileSync(join(dir, 'notes', path), text)
}
const requests = (part: string): number => server.requests.filter(({ line }) => line.includes(part)).length
const space = (): string => sync.sharedSpaces()[0].doc
const quiet = async (): Promise<void> => {
  await sleep(700)
  await sync.now()
  listed = 0
  server.requests.length = 0
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'quiet-'))
  now = 1_000_000_000
  isLive = false
  followed = []
  told = []
  server = new FakeSpaceServer()
  isLiveBefore = Object.getOwnPropertyDescriptor(ServerTransport.prototype, 'isLive')
  Object.defineProperty(ServerTransport.prototype, 'isLive', { configurable: true, get: () => isLive })
  vi.spyOn(ServerTransport.prototype, 'watch').mockImplementation((onEvent) => {
    say = onEvent
    return () => {}
  })
  vi.spyOn(ServerTransport.prototype, 'follow').mockImplementation((docs) => void followed.push(docs))
  const list = Object.getOwnPropertyDescriptor(ServerTransport.prototype, 'listDocs')!.value as (this: ServerTransport) => Promise<string[]>
  listed = 0
  vi.spyOn(ServerTransport.prototype, 'listDocs').mockImplementation(function (this: ServerTransport) {
    listed++
    return list.call(this)
  })
  const store = new Store(join(dir, 'ada.db'))
  service = new Service(store)
  const notes = new Notes(join(dir, 'notes'))
  mkdirSync(notes.root, { recursive: true })
  service.setSetting(SYNC_FILES_SETTING, true)
  const tokens = { access: 'ada', refresh: 'renew ada' }
  const vault = Buffer.from(await createVault(serverVault(new ServerClient({ url: server.url, tokens, onTokens: () => {}, fetch: server.fetch })), 'a sync password', COST, { keyPair: true })).toString('base64')
  service.setSetting(SYNC_SETTING, { device: 'ada-device', cloud: null, server: { target: { kind: 'server', url: server.url, user: 'ada' }, vault, tokens, lastSync: null, encrypted: true } })
  sync = new SyncController({
    store,
    service,
    media: new MediaStore(join(dir, 'media')),
    backupDir: join(dir, 'backups'),
    emit: () => {},
    changed: (change) => void told.push(change),
    clock: () => now,
    fetch: server.fetch,
    library: new DiskLibrary({ service, notes: () => notes, trash: (file) => Promise.resolve(rmSync(file, { recursive: true })) })
  })
  write(NOTE, '# Groups\n')
  service.setSetting('spaces', { Algebra: generateSpace([], DEFAULT_SPACE_DEFAULTS) })
  await sync.shareSpace('Algebra')
  sync.start()
  await sync.now()
  isLive = true
  await quiet()
})
afterEach(async () => {
  await sync.stop()
  vi.restoreAllMocks()
  if (isLiveBefore) Object.defineProperty(ServerTransport.prototype, 'isLive', isLiveBefore)
  rmSync(dir, { recursive: true, force: true })
})

it('syncs at once when the server tells of a change, once for several', async () => {
  for (let i = 0; i < 5; i++) say('doc', space())
  await sleep(300)
  expect(listed).toBe(1)
})

it('syncs again for what comes while a sync runs', async () => {
  const running = sync.now()
  await sleep(0)
  say('doc', space())
  await running
  await sleep(300)
  expect(listed).toBe(2)
})

it('waits for the regular round without a socket', async () => {
  isLive = false
  say('doc', space())
  await sleep(300)
  expect(listed).toBe(0)
  now += 6000
  tick()
  await sync.now()
  expect(listed).toBe(1)
})

it('does not take a space that nobody changed for changed', () => {
  expect((sync as unknown as { engine: { libraryChanged(): boolean } }).engine.libraryChanged()).toBe(false)
})

it('asks only once an hour while the socket is open', async () => {
  now += LIVE_INTERVAL_MS - MINUTE
  tick()
  await sleep(100)
  expect(listed).toBe(0)
  now += MINUTE
  tick()
  await sleep(300)
  expect(listed).toBe(1)
})

it('reads everything when asked to sync, not when told of a change', async () => {
  const refresh = vi.spyOn(ServerTransport.prototype, 'refresh')
  say('doc', space())
  await sleep(300)
  expect(refresh).not.toHaveBeenCalled()
  await sync.now()
  expect(refresh).toHaveBeenCalledTimes(1)
})

it('follows the spaces the window shows, and reads one that was opened', async () => {
  expect(followed).toEqual([])
  await sync.sharedSpaceOpen('Algebra/Private/Diary.md')
  await sleep(300)
  expect([followed, listed]).toEqual([[[space()]], 1])
  await sync.sharedSpaceOpen('Algebra')
  await sync.sharedSpaceOpen(null, NOTE)
  expect(followed).toHaveLength(1)
  await sync.sharedSpaceOpen(null)
  expect(followed).toEqual([[space()], []])
})

it('sends an edit of an open space within a second or so', async () => {
  await sync.sharedSpaceOpen('Algebra')
  await quiet()
  write(NOTE, '# Groups\nA set.\n')
  await vi.waitFor(() => expect(requests(`${space()}/updates`)).toBeGreaterThan(0), 2000)
  await quiet()
  const { id } = service.createDeck('Rings', null)
  service.addCard({ deckId: id, front: 'q', back: 'a', tags: '' })
  await vi.waitFor(() => expect(server.requests.some(({ line }) => line.startsWith('POST') && line.endsWith('/updates'))).toBe(true), 2000)
})

it('sends the first comment on a PDF at once, also of a space that is not open', async () => {
  write('Algebra/Slides.pdf', 'pdf')
  await sync.now()
  await quiet()
  new PdfAnnotations(new Notes(join(dir, 'notes'))).add('Algebra/Slides.pdf', { page: 1, kind: 'note', color: 'yellow', rects: [], quote: '', comment: 'Test' })
  sync.libraryTouched()
  await vi.waitFor(() => expect(requests(`${space()}/updates`)).toBeGreaterThan(0), 1000)
})

it('reads the members again only when they changed', async () => {
  say('doc', space())
  now += 10 * MINUTE
  await sleep(300)
  expect(requests('/members')).toBe(0)
  say('changed', space())
  await sleep(300)
  expect(requests('/members')).toBe(1)
})

it('tells the window nothing when nothing came', async () => {
  told.length = 0
  write(NOTE, '# Groups\nMine.\n')
  await sync.now()
  await sync.now()
  expect(told).toEqual([])
})

it('waits with the file of a note that is being typed in, and sends it when the note is left', async () => {
  await sync.sharedSpaceOpen('Algebra')
  await quiet()
  const session = (await sync.liveNoteJoin(NOTE, '# Groups\n', '# Groups\n'))!
  expect(session).not.toBeNull()
  await quiet()
  write(NOTE, '# Groups\nTyped.\n')
  await sleep(1500)
  tick()
  await sleep(200)
  expect(listed).toBe(0)
  sync.liveNoteLeave(session)
  await vi.waitFor(() => expect(requests(`${space()}/updates`)).toBeGreaterThan(0), 2000)
})

it('does not sync at every save of a note that is being typed in', async () => {
  await sync.sharedSpaceOpen('Algebra')
  await quiet()
  const session = (await sync.liveNoteJoin(NOTE, '# Groups\n', '# Groups\n'))!
  const { version } = sync.liveNoteSync(session, { version: -1, changes: [], selection: null, save: false })!
  await quiet()
  sync.liveNoteSync(session, { version, changes: [{ from: 0, to: 0, insert: 'x' }], selection: null, save: true })
  await sleep(1500)
  tick()
  await sleep(200)
  expect(listed).toBe(0)
  now += TYPING_GAP_MS
  await vi.waitFor(() => expect(requests(`${space()}/updates`)).toBeGreaterThan(0), 3000)
})

it('sends the file of a note that is being typed in after the gap', async () => {
  await sync.sharedSpaceOpen('Algebra')
  await quiet()
  await sync.liveNoteJoin(NOTE, '# Groups\n', '# Groups\n')
  await quiet()
  write(NOTE, '# Groups\nTyped.\n')
  now += TYPING_GAP_MS
  tick()
  await vi.waitFor(() => expect(requests(`${space()}/updates`)).toBeGreaterThan(0), 2000)
})
