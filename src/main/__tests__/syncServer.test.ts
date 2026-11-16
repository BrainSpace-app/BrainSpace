import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { SyncStatus } from '../../shared/sync'
import { available, fillInSignIn, startTestServer, type TestServer } from '../../sync/__tests__/serverHarness'
import { Store } from '../db'
import { MediaStore } from '../media'
import { Service } from '../service'
import { SYNC_SETTING, SyncController } from '../sync'

let server: TestServer
let dir: string
let open: Device[]

interface Device {
  store: Store
  service: Service
  sync: SyncController
  statuses: SyncStatus[]
}

/** A device whose "browser" signs in as `user`, the way someone fills in the server's page. */
function device(id: string, user: string, password = `password of ${user}`): Device {
  const store = new Store(join(dir, `${id}.db`))
  const service = new Service(store)
  const d: Device = { store, service, statuses: [], sync: null as unknown as SyncController }
  d.sync = new SyncController({
    store,
    service,
    media: new MediaStore(join(dir, `${id}-media`)),
    backupDir: join(dir, `${id}-backups`),
    emit: (s) => d.statuses.push(s),
    changed: () => {},
    // the server sends the window back to the app's listener on this computer
    openExternal: (page) => void fillInSignIn(page, user, password).then((back) => fetch(back), () => d.sync.stopSignIn())
  })
  open.push(d)
  return d
}

const fronts = (d: Device, deck?: string): string[] =>
  d.service.searchCards('', deck ? d.service.decks().find((x) => x.path === deck)!.id : null, 100).map((c) => c.front).sort()

describe.skipIf(!available)('sync with BrainSpace\'s server in the app', () => {
  beforeAll(async () => {
    server = await startTestServer(['ada', 'bob', 'eve'])
  }, 180_000)
  afterAll(() => server?.stop())
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'brainspace-syncserver-'))
    open = []
  })
  afterEach(async () => {
    for (const d of open) {
      await d.sync.stop()
      d.store.close()
    }
    rmSync(dir, { recursive: true, force: true })
  })

  it('signs in, sets the sync password on the first device and asks for it on the next', async () => {
    const a = device('a1', 'eve')
    expect(await a.sync.serverInfo(server.url)).toEqual({ url: server.url, local: true, registration: false, providers: [] })
    await expect(a.sync.connect({ target: { kind: 'server', url: server.url, user: 'eve' }, password: 'x' })).rejects.toThrow(/Sign in/)

    const found = await a.sync.signIn(server.url, 'browser')
    expect(found).toEqual({ target: { kind: 'server', url: server.url, user: 'eve' }, exists: false, encrypted: true })
    await expect(a.sync.connect({ target: found.target, password: null })).rejects.toThrow(/sync password/)
    a.service.addCard({ deckId: 1, front: 'from the first device', back: 'x', tags: '' })
    const connected = await a.sync.connect({ target: found.target, password: 'the sync password' })
    expect(connected.recoveryKey).toMatch(/^([0-9A-Z]{4}-){12}[0-9A-Z]{4}$/)
    expect(connected.status.server).toMatchObject({ target: { kind: 'server', url: server.url, user: 'eve' }, encrypted: true, state: 'idle', error: null, pending: false })
    // the tokens stay in the main process
    expect(JSON.stringify(connected.status)).not.toContain((a.service.settings()[SYNC_SETTING] as { server: { tokens: { refresh: string } } }).server.tokens.refresh)

    const b = device('a2', 'eve')
    const again = await b.sync.signIn(server.url, 'browser')
    expect(again.exists).toBe(true)
    await expect(b.sync.connect({ target: again.target, password: 'wrong' })).rejects.toThrow(/Wrong sync password/)
    await b.sync.connect({ target: again.target, password: 'the sync password' })
    expect(fronts(b)).toEqual(['from the first device'])

    // the password of the account is not the sync password, and a wrong account password gets nobody in
    const stranger = device('x', 'eve', 'not her password')
    await expect(stranger.sync.signIn(server.url, 'browser')).rejects.toThrow(/cancelled/)

    await a.sync.changePassword('server', 'another sync password')
    const c = device('a3', 'eve')
    const third = await c.sync.signIn(server.url, 'browser')
    await expect(c.sync.connect({ target: third.target, password: 'the sync password' })).rejects.toThrow(/Wrong sync password/)
    await c.sync.connect({ target: third.target, password: connected.recoveryKey })
    expect(fronts(c)).toEqual(['from the first device'])

    // disconnecting signs the device out: its tokens no longer work
    const { tokens } = (a.service.settings()[SYNC_SETTING] as { server: { tokens: { access: string } } }).server
    expect((await a.sync.disconnect('server')).server).toMatchObject({ target: null, state: 'off' })
    expect((await fetch(`${server.url}/api/v1/me`, { headers: { Authorization: `Bearer ${tokens.access}` } })).status).toBe(401)
    expect(fronts(a)).toEqual(['from the first device'])
  }, 60_000)

  it('syncs with cloud storage and the server at once', async () => {
    const cloud = { kind: 'folder' as const, path: join(dir, 'cloud') }
    const both = device('m-both', 'ada')
    const deck = both.service.createDeck('History')
    both.service.addCard({ deckId: deck.id, front: 'made with the folder only', back: 'x', tags: '' })
    await both.sync.connect({ target: cloud, password: null })

    // the server is added: the folder stays, and the server gets everything too
    const connected = await both.sync.connect({ target: (await both.sync.signIn(server.url, 'browser')).target, password: 'the sync password' })
    expect(connected.status.cloud).toMatchObject({ target: cloud, state: 'idle', error: null })
    expect(connected.status.server).toMatchObject({ target: { kind: 'server', user: 'ada' }, state: 'idle', error: null, pending: false })
    await expect(both.sync.connect({ target: cloud, password: null })).rejects.toThrow(/already set up/)

    const onServer = device('m-server', 'ada')
    await onServer.sync.connect({ target: (await onServer.sync.signIn(server.url, 'browser')).target, password: 'the sync password' })
    expect(fronts(onServer, 'History')).toEqual(['made with the folder only'])
    const onCloud = device('m-cloud', 'ada')
    await onCloud.sync.connect({ target: cloud, password: null })
    expect(fronts(onCloud, 'History')).toEqual(['made with the folder only'])

    // what one place brings goes on to the other: folder -> both -> server, and back
    onCloud.service.addCard({ deckId: onCloud.service.decks().find((d) => d.path === 'History')!.id, front: 'from the folder', back: 'x', tags: '' })
    await onCloud.sync.now()
    await both.sync.now()
    expect(both.sync.status()).toMatchObject({ cloud: { pending: false, error: null }, server: { pending: false, error: null } })
    await onServer.sync.now()
    expect(fronts(onServer, 'History')).toEqual(['from the folder', 'made with the folder only'])
    onServer.service.addCard({ deckId: onServer.service.decks().find((d) => d.path === 'History')!.id, front: 'from the server', back: 'x', tags: '' })
    await onServer.sync.now()
    await both.sync.now()
    await onCloud.sync.now()
    expect(fronts(onCloud, 'History')).toEqual(['from the folder', 'from the server', 'made with the folder only'])

    // one place is disconnected: the other goes on
    expect(await both.sync.disconnect('cloud')).toMatchObject({ cloud: { target: null, state: 'off' }, server: { state: 'idle' } })
    both.service.addCard({ deckId: deck.id, front: 'server only now', back: 'x', tags: '' })
    await both.sync.now()
    await onServer.sync.now()
    expect(fronts(onServer, 'History')).toContain('server only now')
    await onCloud.sync.now()
    expect(fronts(onCloud, 'History')).not.toContain('server only now')
  }, 90_000)
})
