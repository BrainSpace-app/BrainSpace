import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { SyncStatus } from '../../shared/sync'
import { available, fillInSignIn, startTestServer, type TestServer } from '../../sync/__tests__/serverHarness'
import type { EncryptedCodec } from '../../sync/crypto'
import { SYNC_FILES_SETTING } from '../../sync/controller'
import { account, ServerClient, type Tokens } from '../../sync/server'
import { sha256 } from '../../sync/transport'
import { linkUrl, newLinkId, newLinkSecret } from '../../sync/spaceLinks'
import { Store } from '../db'
import { readSpaces } from '../../shared/spaces'
import { DiskLibrary } from '../library'
import { MediaStore } from '../media'
import { Notes } from '../notes'
import { MemorySecrets } from '../secrets'
import { Service } from '../service'
import { SYNC_SETTING, SyncController, type SyncDeps } from '../sync'

let server: TestServer
let dir: string
let open: Device[]

interface Device {
  store: Store
  service: Service
  media: MediaStore
  sync: SyncController
  statuses: SyncStatus[]
}

/** A device whose "browser" signs in as `user`, the way someone fills in the server's page. */
function device(id: string, user: string, password = `password of ${user}`, extra: Partial<SyncDeps> = {}, libraryOf?: (service: Service) => SyncDeps['library']): Device {
  const store = new Store(join(dir, `${id}.db`))
  const service = new Service(store)
  const media = new MediaStore(join(dir, `${id}-media`))
  const d: Device = { store, service, media, statuses: [], sync: null as unknown as SyncController }
  d.sync = new SyncController({
    store,
    service,
    media,
    backupDir: join(dir, `${id}-backups`),
    emit: (s) => d.statuses.push(s),
    changed: () => {},
    // the server sends the window back to the app's listener on this computer
    openExternal: (page) => void fillInSignIn(page, user, password).then((back) => fetch(back), () => d.sync.stopSignIn()),
    ...(libraryOf && { library: libraryOf(service) }),
    ...extra
  })
  open.push(d)
  return d
}

const fronts = (d: Device, deck?: string): string[] =>
  d.service.searchCards('', deck ? d.service.decks().find((x) => x.path === deck)!.id : null, 100).map((c) => c.front).sort()
const names = (d: Device): string[] => d.service.decks().map((deck) => deck.path)

describe.skipIf(!available)('sync with BrainSpace\'s server in the app', () => {
  beforeAll(async () => {
    server = await startTestServer(['ada', 'bob', 'eve', 'zoe', 'kim', 'lib', 'max', 'new'])
  }, 180_000)
  afterAll(async () => {
    await server?.stop()
  })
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

  it('brings many decks, images and files over, asks once when nothing is new, and tells the other device at once', async () => {
    let requests = 0
    const counting = ((url: string, init?: RequestInit) => {
      requests++
      return fetch(url, init)
    }) as typeof fetch
    const withFiles = (id: string): { d: Device; root: string } => {
      const notes = new Notes(join(dir, `${id}-notes`))
      mkdirSync(notes.root, { recursive: true })
      const library = (service: Service): DiskLibrary => new DiskLibrary({ service, notes: () => notes, trash: (file) => Promise.resolve(rmSync(file, { recursive: true })) })
      const d = device(id, 'max', undefined, { fetch: counting }, library)
      d.service.setSetting(SYNC_FILES_SETTING, true)
      return { d, root: notes.root }
    }
    const a = withFiles('m1')
    const b = withFiles('m2')
    for (let n = 0; n < 20; n++) {
      const deck = a.d.service.createDeck(`Deck ${n}`, null)
      const image = a.d.media.save(`image ${n}.png`, new Uint8Array([n, 1, 2]))
      a.d.service.addCard({ deckId: deck.id, front: `q${n} <img src="${image}">`, back: 'x', tags: '' })
      writeFileSync(join(a.root, `File ${n}.zip`), `file ${n}`)
      writeFileSync(join(a.root, `Note ${n}.md`), `note ${n}`)
    }
    for (const { d } of [a, b]) {
      const { target } = await d.sync.signIn(server.url, 'browser')
      await d.sync.connect({ target, password: 'the sync password' })
      expect((await d.sync.now()).server.error).toBeNull()
    }
    for (let n = 0; n < 20; n++) {
      expect(readFileSync(join(b.root, `File ${n}.zip`), 'utf8')).toBe(`file ${n}`)
      expect(readFileSync(join(b.root, `Note ${n}.md`), 'utf8')).toBe(`note ${n}`)
    }
    expect(fronts(b.d)).toEqual(fronts(a.d))
    expect(readdirSync(join(dir, 'm2-media')).sort()).toEqual(readdirSync(join(dir, 'm1-media')).sort())

    await a.d.sync.now()
    await a.d.sync.now()
    requests = 0
    await a.d.sync.now()
    expect(requests).toBe(1)

    b.d.sync.start()
    await b.d.sync.now()
    await new Promise((resolve) => setTimeout(resolve, 2_500))
    writeFileSync(join(a.root, 'Fresh.md'), 'just now')
    const sent = performance.now()
    await a.d.sync.now()
    await expect.poll(() => existsSync(join(b.root, 'Fresh.md')), { timeout: 4_500, interval: 50 }).toBe(true)
    expect(performance.now() - sent).toBeLessThan(3_000)
  }, 60_000)

  it('signs in, sets the sync password on the first device and asks for it on the next', async () => {
    const a = device('a1', 'eve')
    expect(await a.sync.serverInfo(server.url)).toEqual({ url: server.url, local: true, registration: false, registrationMode: 'closed', providers: [], features: expect.arrayContaining(['share']) as string[] })
    await expect(a.sync.connect({ target: { kind: 'server', url: server.url, user: 'eve' }, password: 'x' })).rejects.toThrow(/Sign in/)

    const found = await a.sync.signIn(server.url, 'browser')
    expect(found).toEqual({ target: { kind: 'server', url: server.url, user: 'eve' }, exists: false, encrypted: true })
    await expect(a.sync.connect({ target: found.target, password: null })).rejects.toThrow(/sync password/)
    a.service.addCard({ deckId: 1, front: 'from the first device', back: 'x', tags: '' })
    const connected = await a.sync.connect({ target: found.target, password: 'the sync password' })
    expect(connected.recoveryKey).toMatch(/^([0-9A-Z]{4}-){12}[0-9A-Z]{4}$/)
    expect(connected.status.server).toMatchObject({ target: { kind: 'server', url: server.url, user: 'eve' }, encrypted: true, state: 'idle', error: null, pending: false })
    // what the account's decks hold on the server
    const store = await a.sync.serverStorage()
    expect(store.usedBytes).toBeGreaterThan(0)
    expect(store.quotaBytes).toBeGreaterThan(0)
    expect(store.decks.length).toBeGreaterThan(0)
    // the tokens stay in the main process, and out of the database
    const { refresh } = (a.sync as unknown as { config: { server: { tokens: { refresh: string } } } }).config.server.tokens
    expect(JSON.stringify(connected.status)).not.toContain(refresh)
    expect(JSON.stringify(a.service.settings()[SYNC_SETTING])).not.toContain(refresh)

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
    const { tokens } = (a.sync as unknown as { config: { server: { tokens: { access: string } } } }).config.server
    expect((await a.sync.disconnect('server')).server).toMatchObject({ target: null, state: 'off' })
    expect((await fetch(`${server.url}/api/v1/me`, { headers: { Authorization: `Bearer ${tokens.access}` } })).status).toBe(401)
    expect(fronts(a)).toEqual(['from the first device'])
  }, 60_000)

  it('syncs with cloud storage and the server at once, and shares through the server', async () => {
    const cloud = { kind: 'folder' as const, path: join(dir, 'cloud') }
    const both = device('m-both', 'ada')
    const deck = both.service.createDeck('History')
    both.service.addCard({ deckId: deck.id, front: 'made with the folder only', back: 'x', tags: '' })
    await both.sync.connect({ target: cloud, password: null, unencrypted: true })
    // sharing needs the server
    expect(await both.sync.shareInfo(deck.id)).toMatchObject({ available: false, reason: expect.stringMatching(/sync server/) as string })

    // the server is added: the folder stays, and the server gets everything too
    const connected = await both.sync.connect({ target: (await both.sync.signIn(server.url, 'browser')).target, password: 'the sync password' })
    expect(connected.status.cloud).toMatchObject({ target: cloud, state: 'idle', error: null })
    expect(connected.status.server).toMatchObject({ target: { kind: 'server', user: 'ada' }, state: 'idle', error: null, pending: false })
    await expect(both.sync.connect({ target: cloud, password: null, unencrypted: true })).rejects.toThrow(/already set up/)

    const onServer = device('m-server', 'ada')
    await onServer.sync.connect({ target: (await onServer.sync.signIn(server.url, 'browser')).target, password: 'the sync password' })
    expect(fronts(onServer, 'History')).toEqual(['made with the folder only'])
    const onCloud = device('m-cloud', 'ada')
    await onCloud.sync.connect({ target: cloud, password: null, unencrypted: true })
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

    // a deck shared through the server, by a device that also syncs with the folder
    const bob = device('m-bob', 'bob')
    await bob.sync.connect({ target: (await bob.sync.signIn(server.url, 'browser')).target, password: "bob's sync password" })
    expect((await both.sync.share(deck.id, 'bob', 'write', (await both.sync.sharePerson('bob')).fingerprint)).members).toEqual([
      { name: 'ada', role: 'owner', state: 'member', fingerprintWords: null, fingerprint: null, verified: false, keyChanged: false },
      { name: 'bob', role: 'write', state: 'member', fingerprintWords: expect.any(String) as string, fingerprint: expect.stringMatching(/^([0-9A-F]{4}-){7}[0-9A-F]{4}$/) as string, verified: false, keyChanged: false }
    ])
    await bob.sync.now()
    bob.service.addCard({ deckId: bob.service.decks().find((d) => d.path === 'History')!.id, front: 'from bob', back: 'x', tags: '' })
    await bob.sync.now()
    await both.sync.now()
    await onCloud.sync.now()
    expect(fronts(onCloud, 'History')).toContain('from bob')

    // a deck someone else shares does not go into a folder that is not encrypted
    const bobs = bob.service.createDeck('From Bob')
    bob.service.addCard({ deckId: bobs.id, front: "bob's card", back: 'x', tags: '' })
    await bob.sync.share(bobs.id, 'ada', 'read', (await bob.sync.sharePerson('ada')).fingerprint)
    await both.sync.now()
    await both.sync.now()
    expect(fronts(both, 'From Bob')).toEqual(["bob's card"])
    expect(both.sync.status().cloud.pending).toBe(false)
    const uid = (bob.store.connection().prepare('SELECT uid FROM decks WHERE id = ?').get(bobs.id) as { uid: string }).uid
    expect(readdirSync(join(cloud.path, 'docs'))).not.toContain(`d-${uid}`)
    await onCloud.sync.now()
    expect(names(onCloud)).not.toContain('From Bob')

    // asking for the server while a sync with the cloud alone runs waits for a sync with the server too
    both.service.addCard({ deckId: deck.id, front: 'asked for during a cloud sync', back: 'x', tags: '' })
    const cloudOnly = both.sync.now(['cloud'])
    expect((await both.sync.now(['server'])).server.pending).toBe(false)
    await cloudOnly

    // one place is disconnected: the other goes on
    expect(await both.sync.disconnect('cloud')).toMatchObject({ cloud: { target: null, state: 'off' }, server: { state: 'idle' } })
    both.service.addCard({ deckId: deck.id, front: 'server only now', back: 'x', tags: '' })
    await both.sync.now()
    await onServer.sync.now()
    expect(fronts(onServer, 'History')).toContain('server only now')
    await onCloud.sync.now()
    expect(fronts(onCloud, 'History')).not.toContain('server only now')

    // without the server, bob's deck still stays out of the folder: also after it is connected again, and after an edit
    await both.sync.disconnect('server')
    await both.sync.connect({ target: cloud, password: null, unencrypted: true })
    both.service.addCard({ deckId: both.service.decks().find((d) => d.path === 'From Bob')!.id, front: 'edited without the server', back: 'x', tags: '' })
    await both.sync.now()
    expect(readdirSync(join(cloud.path, 'docs'))).not.toContain(`d-${uid}`)
    expect(fronts(both)).toContain('edited without the server')
  }, 90_000)

  it('keeps only the newest sign-in when an older one finishes after it started', async () => {
    const store = new Store(join(dir, 'overlap.db'))
    const service = new Service(store)
    const media = new MediaStore(join(dir, 'overlap-media'))
    let release = (): void => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    let exchanges = 0
    const users = ['eve', 'zoe']
    const sync: SyncController = new SyncController({
      store,
      service,
      media,
      backupDir: join(dir, 'overlap-backups'),
      emit: () => {},
      changed: () => {},
      // the first sign-in's code exchange is held until the second sign-in is done
      fetch: (async (input: string | URL | Request, init?: RequestInit) => {
        if ((input instanceof Request ? input.url : input.toString()).endsWith('/token') && exchanges++ === 0) await held
        return fetch(input, init)
      }) as typeof fetch,
      openExternal: (page) => {
        const user = users.shift()!
        void fillInSignIn(page, user, `password of ${user}`).then((back) => fetch(back))
      }
    })
    open.push({ store, service, media, sync, statuses: [] })
    const first = sync.signIn(server.url, 'browser')
    const firstDone = first.then(() => 'finished', (e: Error) => e.message)
    // wait until the first sign-in asks the server for its tokens, but not forever: it may fail before that
    let asked = false
    for (let waited = 0; waited < 10_000 && !asked; waited += 20) {
      const tick = new Promise<'tick'>((resolve) => setTimeout(() => resolve('tick'), 20))
      if ((await Promise.race([tick, firstDone.then(() => 'done' as const)])) === 'done') throw new Error(`The first sign-in ended before it asked for tokens: ${await firstDone}`)
      asked = exchanges > 0
    }
    expect(asked).toBe(true)
    const second = await sync.signIn(server.url, 'browser')
    expect(second.target).toMatchObject({ user: 'zoe' })
    release()
    expect(await firstDone).toMatch(/cancelled/)
    expect((sync as unknown as { signedIn: { user: string } }).signedIn.user).toBe('zoe')
  })

  it('names the invitations that remain after one is declined', async () => {
    const ada = device('i-ada', 'ada')
    await ada.sync.connect({ target: (await ada.sync.signIn(server.url, 'browser')).target, password: 'the sync password' })
    const bob = device('i-bob', 'bob')
    await bob.sync.connect({ target: (await bob.sync.signIn(server.url, 'browser')).target, password: "bob's sync password" })
    const code = (await ada.sync.sharePerson('bob')).fingerprint
    for (const name of ['First invitation', 'Second invitation']) await ada.sync.share(ada.service.createDeck(name).id, 'bob', 'read', code, true)
    const offered = await bob.sync.serverInvitations()
    const first = offered.find((i) => i.deckName === 'First invitation')!
    expect((await bob.sync.declineServerInvitation(first.owner, first.doc)).map((i) => i.deckName)).toEqual(['Second invitation'])
  })

  it('signs out everywhere on the server and ends the sync with it here', async () => {
    const a = device('o-ada', 'ada')
    await a.sync.connect({ target: (await a.sync.signIn(server.url, 'browser')).target, password: 'the sync password' })
    // another device of the same account
    const b = device('o-ada-2', 'ada')
    await b.sync.connect({ target: (await b.sync.signIn(server.url, 'browser')).target, password: 'the sync password' })
    const tokensOf = (d: Device) => (d.sync as unknown as { config: { server: { tokens: Tokens } } }).config.server.tokens
    const tokensA = tokensOf(a)
    const tokensB = tokensOf(b)

    const status = await a.sync.signOutEverywhere()
    expect(status.server).toMatchObject({ target: null, state: 'off' })
    // every sign-in of the account is ended on the server, the other device's too
    await expect(account(new ServerClient({ url: server.url, tokens: tokensA, onTokens: () => {} }))).rejects.toThrow(/signed out/i)
    await expect(account(new ServerClient({ url: server.url, tokens: tokensB, onTokens: () => {} }))).rejects.toThrow(/signed out/i)
    // and the sync with the server is off here
    await expect(a.sync.shareInfo(1)).resolves.toMatchObject({ available: false })
  })

  const REACHED_THE_LINK = /link|cannot share spaces/i
  const linkOn = (url: string): string => linkUrl({ serverUrl: url, id: newLinkId(), secret: newLinkSecret() })

  it('signs a new person in once for a join link, and shows the app again', async () => {
    let [pages, shown] = [0, 0]
    const a: Device = device('link-new', 'new', undefined, {
      showApp: () => void shown++,
      openExternal: (page) => {
        pages++
        void fillInSignIn(page, 'new', 'password of new').then((back) => fetch(back))
      }
    })
    const link = linkOn(server.url)
    expect(await a.sync.sharedSpaceOpenLink(link)).toMatchObject({ next: 'connect', signedIn: null })
    const found = await a.sync.signIn(server.url, 'browser')
    expect(shown).toBe(1)
    expect(await a.sync.sharedSpaceOpenLink(link)).toMatchObject({ next: 'connect', signedIn: found })
    expect(await a.sync.sharedSpaceOpenLink(linkOn('https://other.example.org'))).toMatchObject({ next: 'connect', signedIn: null })
    await a.sync.connect({ target: found.target, password: 'the sync password' })
    await expect(a.sync.sharedSpaceOpenLink(link)).rejects.toThrow(REACHED_THE_LINK)
    expect(pages).toBe(1)
  })

  it('goes straight to the link after a start, with the secrets from the keychain', async () => {
    const secrets = new MemorySecrets()
    const a = device('link-start', 'new', undefined, { secrets })
    const { target } = await a.sync.signIn(server.url, 'browser')
    await a.sync.connect({ target, password: 'the sync password' })
    await a.sync.stop()

    const started = device('link-start', 'new', undefined, { secrets })
    await expect(started.sync.sharedSpaceOpenLink(linkOn(`${server.url.toUpperCase().replace('HTTP', 'http')}/`))).rejects.toThrow(REACHED_THE_LINK)
    expect(started.sync.status().server).toMatchObject({ locked: null, signedOut: false })
    const mine = (await started.sync.serverSessions()).find((s) => s.current)!
    await started.sync.stop()

    const late = device('link-start', 'new', undefined, { secrets })
    const other = device('link-start-2', 'new')
    await other.sync.connect({ target: (await other.sync.signIn(server.url, 'browser')).target, password: 'the sync password' })
    await other.sync.endServerSession(mine.id)
    await expect(late.sync.sharedSpaceOpenLink(linkOn(server.url))).rejects.toThrow()
    expect(late.sync.status().server.signedOut).toBe(true)
    await late.sync.stop()

    const lost = device('link-start', 'new', undefined, { secrets: new MemorySecrets() })
    expect(await lost.sync.sharedSpaceOpenLink(linkOn(server.url))).toMatchObject({ next: 'unlock' })
    expect(lost.sync.status().server).toMatchObject({ locked: { syncPassword: true }, signedOut: true })
    expect((await lost.sync.signInAgain('browser')).server).toMatchObject({ locked: { syncPassword: true }, signedOut: false })
    expect((await lost.sync.unlock('server', { password: 'the sync password', webdavPassword: null })).server).toMatchObject({ locked: null, error: null })
    await expect(lost.sync.sharedSpaceOpenLink(linkOn(server.url))).rejects.toThrow(REACHED_THE_LINK)
  })

  it('signs a signed-out device in again and goes on where it stopped', async () => {
    let user = 'kim'
    const asked: string[] = []
    const a: Device = device('again-1', 'kim', undefined, {
      openExternal: (page) => void fillInSignIn(page, user, `password of ${user}`).then((back) => fetch(back), () => a.sync.stopSignIn()),
      fetch: ((input: string | URL | Request, init?: RequestInit) => {
        asked.push(input instanceof Request ? input.url : input.toString())
        return fetch(input, init)
      }) as typeof fetch
    })
    a.service.addCard({ deckId: 1, front: 'before', back: 'x', tags: '' })
    await a.sync.connect({ target: (await a.sync.signIn(server.url, 'browser')).target, password: 'the sync password' })
    const b = device('again-2', 'kim')
    await b.sync.connect({ target: (await b.sync.signIn(server.url, 'browser')).target, password: 'the sync password' })
    await a.sync.now()

    const mine = (await a.sync.serverSessions()).find((s) => s.current)!
    expect(await a.sync.endServerSession(mine.id)).toEqual([])
    expect(a.sync.status().server).toMatchObject({ signedOut: true })
    b.service.addCard({ deckId: b.service.decks()[0].id, front: 'while signed out', back: 'x', tags: '' })
    await b.sync.now()
    expect((await a.sync.now()).server).toMatchObject({ state: 'error', signedOut: true, error: expect.stringMatching(/Sign in again/) as string })

    const kept = a.service.settings()[SYNC_SETTING]
    user = 'ada'
    await expect(a.sync.signInAgain('browser')).rejects.toThrow(/signed in as ada, but this device syncs the data of kim/)
    expect(a.sync.status().server).toMatchObject({ signedOut: true, target: { user: 'kim' } })
    expect(a.service.settings()[SYNC_SETTING]).toEqual(kept)

    user = 'kim'
    asked.length = 0
    expect((await a.sync.signInAgain('browser')).server).toMatchObject({ state: 'idle', signedOut: false, error: null, locked: null, encrypted: true })
    expect(fronts(a)).toEqual(['before', 'while signed out'])
    const reads = asked.filter((url) => url.includes('/updates?after='))
    expect(reads.length).toBeGreaterThan(0)
    expect(reads.filter((url) => url.endsWith('after=0'))).toEqual([])
  })

  it('brings folders, spaces, notes and files to the next device', async () => {
    const withLibrary = (id: string): Device & { notes: Notes } => {
      const notes = new Notes(join(dir, `${id}-notes`))
      const holder: { service?: Service } = {}
      const library = new DiskLibrary({ get service() { return holder.service! }, notes: () => notes, trash: (file) => Promise.resolve(rmSync(file, { recursive: true })) })
      const d = device(id, 'lib', undefined, { library })
      holder.service = d.service
      return { ...d, notes }
    }
    const [a, b] = [withLibrary('l1'), withLibrary('l2')]
    a.notes.createFolder('', 'Math')
    a.notes.createNote('Math', 'Intro')
    a.notes.write('Math/Intro.md', '# Intro')
    a.notes.saveFile('Math', 'slides.pdf', new Uint8Array(3_000_000).fill(7))
    const deck = a.service.createDeck('Analysis')
    a.service.moveDeckToFolder(deck.id, 'Math', a.notes.tree())
    a.service.setSetting('spaces', { Math: { color: 'plain', pattern: 'none', groups: [{ id: 'g', title: 'Decks', collapsed: false, modules: [{ kind: 'deck', deckId: deck.id, id: 'm', w: 1, collapsed: false }] }] } })
    await a.sync.connect({ target: (await a.sync.signIn(server.url, 'browser')).target, password: 'the sync password' })
    expect(a.sync.status()).toMatchObject({ server: { state: 'idle', error: null }, library: { files: true, left: [] } })
    await b.sync.connect({ target: (await b.sync.signIn(server.url, 'browser')).target, password: 'the sync password' })
    expect(b.sync.status()).toMatchObject({ server: { state: 'idle', error: null }, library: { left: [] } })
    expect(b.notes.read('Math/Intro.md')).toBe('# Intro')
    expect(b.notes.files('')).toMatchObject([{ path: 'Math/slides.pdf', bytes: 3_000_000 }])
    const there = b.service.decks().find((d) => d.name === 'Analysis')!
    expect(there.folderPath).toBe('Math')
    expect(readSpaces(b.service.settings().spaces).Math.groups[0].modules).toMatchObject([{ kind: 'deck', deckId: there.id }])

    b.notes.write('Math/Intro.md', '# Intro\nfrom b')
    b.notes.rename('Math', 'Maths')
    await b.sync.now()
    await a.sync.now()
    expect(a.notes.read('Maths/Intro.md')).toBe('# Intro\nfrom b')
    expect(a.service.decks().find((d) => d.name === 'Analysis')!.folderPath).toBe('Maths')

    const c = device('l3', 'lib')
    await c.sync.connect({ target: (await c.sync.signIn(server.url, 'browser')).target, password: 'the sync password' })
    expect(c.sync.status().server.error).toBeNull()
    expect(names(c)).toContain('Analysis')
  }, 60_000)

  it('stays disconnected when the user disconnects while signing in again', async () => {
    const a: Device = device('again-3', 'kim', undefined, {
      openExternal: (page) => {
        if (a.sync.status().server.target) void a.sync.disconnect('server').then(() => fillInSignIn(page, 'kim', 'password of kim')).then((back) => fetch(back))
        else void fillInSignIn(page, 'kim', 'password of kim').then((back) => fetch(back))
      }
    })
    await a.sync.connect({ target: (await a.sync.signIn(server.url, 'browser')).target, password: 'the sync password' })
    await expect(a.sync.signInAgain('browser')).rejects.toThrow(/cancelled/)
    expect(a.sync.status().server).toMatchObject({ target: null, state: 'off' })
  })

  it('shares a deck with another user and ends it', async () => {
    const ada = device('s-ada', 'ada')
    await ada.sync.connect({ target: (await ada.sync.signIn(server.url, 'browser')).target, password: 'the sync password' })
    const bob = device('s-bob', 'bob')
    await bob.sync.connect({ target: (await bob.sync.signIn(server.url, 'browser')).target, password: "bob's sync password" })

    const deck = ada.service.createDeck('Chemistry')
    const sub = ada.service.createDeck('Acids', deck.id)
    ada.service.addCard({ deckId: sub.id, front: 'HCl', back: 'hydrochloric acid', tags: '' })
    expect(await ada.sync.shareInfo(sub.id)).toMatchObject({ available: false, reason: expect.stringMatching(/inside another deck/) as string })
    // asking is enough to send a new deck to the server
    expect(await ada.sync.shareInfo(deck.id)).toEqual({
      available: true,
      reason: null,
      me: 'ada',
      role: 'owner',
      members: [{ name: 'ada', role: 'owner', state: 'member', fingerprintWords: null, fingerprint: null, verified: false, keyChanged: false }],
      meFingerprintWords: expect.any(String) as string,
      pendingRemovals: []
    })

    await expect(ada.sync.sharePerson('nobody')).rejects.toThrow(/no user "nobody"/)
    // an account that never connected an app has no key yet: the server does not tell that apart from an unknown name
    await expect(ada.sync.sharePerson('zoe')).rejects.toThrow(/not set up sync yet/)
    await expect(ada.sync.sharePerson('Ada')).rejects.toThrow(/That is you/)
    const bobs = await ada.sync.sharePerson(' Bob ')
    expect(bobs).toEqual({
      name: 'bob',
      fingerprint: expect.stringMatching(/^([0-9A-F]{4}-){7}[0-9A-F]{4}$/) as string,
      fingerprintWords: expect.any(String) as string,
      previous: null,
      previousWords: null,
      verified: false,
      changed: false
    })
    await expect(ada.sync.share(deck.id, 'bob', 'write', '0000-0000-0000-0000-0000-0000-0000-0000')).rejects.toThrow(/another key for bob than the one shown/)

    const shared = await ada.sync.share(deck.id, 'bob', 'write', bobs.fingerprint)
    expect(shared.members).toEqual([
      { name: 'ada', role: 'owner', state: 'member', fingerprintWords: null, fingerprint: null, verified: false, keyChanged: false },
      { name: 'bob', role: 'write', state: 'member', fingerprintWords: expect.any(String) as string, fingerprint: bobs.fingerprint, verified: false, keyChanged: false }
    ])
    // the owner marks bob's key as verified: signed with the owner's key, kept in the vault, shown in the list
    await expect(ada.sync.verifyMember(deck.id, 'bob', true, null)).rejects.toThrow(/another key for bob than the one shown/)
    await expect(ada.sync.verifyMember(deck.id, 'bob', true, '0000-0000-0000-0000-0000-0000-0000-0000')).rejects.toThrow(/another key for bob than the one shown/)
    expect((await ada.sync.verifyMember(deck.id, 'bob', true, bobs.fingerprint)).members.find((m) => m.name === 'bob')).toMatchObject({ verified: true, keyChanged: false, fingerprint: bobs.fingerprint })
    expect((await ada.sync.verifyMember(deck.id, 'bob', false, null)).members.find((m) => m.name === 'bob')).toMatchObject({ verified: false })
    // a key that differs from the one this device pinned for bob is not verified, even when the dialog showed it
    const config = (ada.sync as unknown as { config: { server: { pins: Record<string, string> } } }).config.server
    const pinned = config.pins.bob
    config.pins = { ...config.pins, bob: 'BAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' }
    const forged = (await ada.sync.shareInfo(deck.id)).members.find((m) => m.name === 'bob')!
    await expect(ada.sync.verifyMember(deck.id, 'bob', true, forged.fingerprint)).rejects.toThrow(/another key for bob than the one shown/)
    await expect(ada.sync.verifyMember(deck.id, 'bob', true, bobs.fingerprint)).rejects.toThrow(/another key for bob than when you shared/)
    config.pins = { ...config.pins, bob: pinned }
    await bob.sync.now()
    expect(names(bob)).toEqual(expect.arrayContaining(['Chemistry', 'Chemistry::Acids']))
    expect(fronts(bob, 'Chemistry')).toEqual(['HCl'])
    const there = bob.service.decks().find((d) => d.path === 'Chemistry')!
    expect(await bob.sync.shareInfo(there.id)).toMatchObject({ available: true, me: 'bob', role: 'write' })
    // only the owner of a deck may mark a member as verified
    await expect(bob.sync.verifyMember(there.id, 'ada', true, null)).rejects.toThrow(/Only the owner/)
    bob.service.addCard({ deckId: there.id, front: 'NaOH', back: 'a base', tags: '' })
    await bob.sync.now()
    await ada.sync.now()
    expect(fronts(ada, 'Chemistry')).toEqual(['HCl', 'NaOH'])

    // the sync notes who changed a card, and an old version restores as a new change by this device
    const naoh = ada.service.searchCards('NaOH', null, 10)[0]
    expect(ada.sync.cardVersions(naoh.id).map((v) => v.front)).toEqual(['NaOH'])
    bob.service.updateCard(bob.service.searchCards('NaOH', null, 10)[0].id, { deckId: there.id, front: 'NaOH', back: 'a base, edited', tags: '' })
    await bob.sync.now()
    await ada.sync.now()
    const versions = ada.sync.cardVersions(naoh.id)
    expect(versions.length).toBe(2)
    expect(versions[1]).toMatchObject({ back: 'a base, edited' })
    expect(versions[1].by).toContain('bob')
    ada.sync.restoreCardVersion(naoh.id, versions[0])
    await ada.sync.now()
    await bob.sync.now()
    expect(ada.service.searchCards('NaOH', null, 10)[0].back).toBe('a base')
    expect(bob.service.searchCards('NaOH', null, 10)[0].back).toBe('a base')
    expect(ada.sync.cardVersions(naoh.id).at(-1)).toMatchObject({ back: 'a base' })
    expect(ada.sync.cardVersions(naoh.id).at(-1)!.by).toContain('ada')

    const ended = await ada.sync.unshare(deck.id, 'bob')
    expect(ended.members).toEqual([{ name: 'ada', role: 'owner', state: 'member', fingerprintWords: null, fingerprint: null, verified: false, keyChanged: false }])
    ada.service.addCard({ deckId: deck.id, front: 'after', back: 'x', tags: '' })
    await ada.sync.now()
    await bob.sync.now()
    expect(fronts(bob, 'Chemistry')).toEqual(['HCl', 'NaOH'])
    expect(bob.sync.status().server.error).toBeNull()

    // a deck bob leaves by himself
    const second = ada.service.createDeck('Physics')
    await ada.sync.share(second.id, 'bob', 'read', bobs.fingerprint)
    await bob.sync.now()
    const physics = bob.service.decks().find((d) => d.path === 'Physics')!
    expect(await bob.sync.unshare(physics.id, 'bob')).toMatchObject({ available: false, role: null })
    expect((await ada.sync.shareInfo(second.id)).members).toEqual([{ name: 'ada', role: 'owner', state: 'member', fingerprintWords: null, fingerprint: null, verified: false, keyChanged: false }])
    expect(names(bob)).toContain('Physics')

    // the server hands out another key for bob than the one ada shared with: it is shown, and not used
    const settings = ada.service.settings()[SYNC_SETTING] as { server: { pins: Record<string, string> } }
    await ada.sync.stop()
    ada.service.setSetting(SYNC_SETTING, { ...settings, server: { ...settings.server, pins: { bob: 'BAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' } } })
    const later = device('s-ada', 'ada')
    // without a keychain the sync password opens the sign-in again, without signing in anew
    expect(later.sync.status().server.locked).toEqual({ syncPassword: true, webdavPassword: false })
    expect((await later.sync.unlock('server', { password: 'the sync password', webdavPassword: null })).server).toMatchObject({ locked: null, error: null })
    expect((await later.sync.sharePerson('bob')).previous).toMatch(/^([0-9A-F]{4}-){7}[0-9A-F]{4}$/)
    // sharing after comparing the code trusts the key again
    await later.sync.share(later.service.createDeck('Biology').id, 'bob', 'read', bobs.fingerprint)
    expect((await later.sync.sharePerson('bob')).previous).toBeNull()

    // without a server there is nothing to share through
    const local = device('local', 'ada')
    expect(await local.sync.shareInfo(1)).toMatchObject({ available: false, reason: expect.stringMatching(/sync server/) as string })
  }, 60_000)

  it('retries a removal whose rekey was interrupted after the member was removed', async () => {
    // the upload of the new key fails after the member was deleted, as a crash would
    let failKeys = false
    const ada = device('r-ada', 'ada', undefined, {
      fetch: (async (input: string | URL | Request, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : input.toString()
        if (failKeys && init?.method === 'PUT' && /\/docs\/[^/]+\/keys\/[^/]+$/.test(url)) throw new Error('the key upload failed')
        return fetch(input, init)
      }) as typeof fetch
    })
    await ada.sync.connect({ target: (await ada.sync.signIn(server.url, 'browser')).target, password: 'the sync password' })
    const bob = device('r-bob', 'bob')
    await bob.sync.connect({ target: (await bob.sync.signIn(server.url, 'browser')).target, password: "bob's sync password" })
    const deck = ada.service.createDeck('Geology')
    ada.service.addCard({ deckId: deck.id, front: 'basalt', back: 'volcanic rock', tags: '' })
    await ada.sync.share(deck.id, 'bob', 'write', (await ada.sync.sharePerson('bob')).fingerprint)
    await bob.sync.now()
    expect(fronts(bob, 'Geology')).toEqual(['basalt'])
    const doc = `d-${(ada.store.connection().prepare('SELECT uid FROM decks WHERE id = ?').get(deck.id) as { uid: string }).uid}`

    // the member is removed, then the key upload fails: the removal is remembered as not finished
    failKeys = true
    await expect(ada.sync.unshare(deck.id, 'bob')).rejects.toThrow(/key upload failed/)
    failKeys = false
    const pending = () => ((ada.service.settings()[SYNC_SETTING] as { server: { rekeyPending?: Record<string, string> } }).server.rekeyPending) ?? {}
    expect(pending()).toEqual({ [doc]: 'bob' })
    // the share dialog still offers to finish it, though bob is no longer listed
    expect((await ada.sync.shareInfo(deck.id)).pendingRemovals).toEqual(['bob'])

    // a start of the app again retries it before the document is written to, and finishes it
    await ada.sync.stop()
    const again = device('r-ada', 'ada')
    expect(again.sync.status().server.locked).toEqual({ syncPassword: true, webdavPassword: false })
    await again.sync.unlock('server', { password: 'the sync password', webdavPassword: null })
    again.service.addCard({ deckId: deck.id, front: 'after the interrupted removal', back: 'x', tags: '' })
    await again.sync.now()
    expect(((again.service.settings()[SYNC_SETTING] as { server: { rekeyPending?: Record<string, string> } }).server.rekeyPending) ?? {}).toEqual({})
    expect((await again.sync.shareInfo(deck.id)).pendingRemovals).toEqual([])
    // what was added goes to the server under the new key; the removed member gets nothing of it
    await bob.sync.now()
    expect(fronts(bob, 'Geology')).toEqual(['basalt'])
    expect(bob.sync.status().server.error).toBeNull()
  }, 60_000)

  it('finishes a removal after a restart, though nothing is new on the server', async () => {
    const ada = device('n-ada', 'ada')
    await ada.sync.connect({ target: (await ada.sync.signIn(server.url, 'browser')).target, password: 'the sync password' })
    const bob = device('n-bob', 'bob')
    await bob.sync.connect({ target: (await bob.sync.signIn(server.url, 'browser')).target, password: "bob's sync password" })
    const deck = ada.service.createDeck('Botany')
    ada.service.addCard({ deckId: deck.id, front: 'moss', back: 'x', tags: '' })
    await ada.sync.share(deck.id, 'bob', 'write', (await ada.sync.sharePerson('bob')).fingerprint)
    await bob.sync.now()
    await ada.sync.now()
    await ada.sync.now()
    await ada.sync.stop()

    const again = device('n-ada', 'ada')
    await again.sync.unlock('server', { password: 'the sync password', webdavPassword: null })
    await again.sync.now()
    await again.sync.unshare(deck.id, 'bob')
    expect((await again.sync.shareInfo(deck.id)).pendingRemovals).toEqual([])
    expect(again.sync.status().server.error).toBeNull()
  }, 60_000)

  it('leaves a set-aside update on the server when a rekey retry runs', async () => {
    // the upload of the new key fails after the member was deleted, as a crash would
    let failKeys = false
    const ada = device('u-ada', 'ada', undefined, {
      fetch: (async (input: string | URL | Request, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : input.toString()
        if (failKeys && init?.method === 'PUT' && /\/docs\/[^/]+\/keys\/[^/]+$/.test(url)) throw new Error('the key upload failed')
        return fetch(input, init)
      }) as typeof fetch
    })
    await ada.sync.connect({ target: (await ada.sync.signIn(server.url, 'browser')).target, password: 'the sync password' })
    const bob = device('u-bob', 'bob')
    await bob.sync.connect({ target: (await bob.sync.signIn(server.url, 'browser')).target, password: "bob's sync password" })
    const deck = ada.service.createDeck('Volcanoes')
    ada.service.addCard({ deckId: deck.id, front: 'magma', back: 'molten rock', tags: '' })
    await ada.sync.share(deck.id, 'bob', 'write', (await ada.sync.sharePerson('bob')).fingerprint)
    await bob.sync.now()
    const doc = `d-${(ada.store.connection().prepare('SELECT uid FROM decks WHERE id = ?').get(deck.id) as { uid: string }).uid}`

    // the member is removed, then the key upload fails: the removal stays pending
    failKeys = true
    await expect(ada.sync.unshare(deck.id, 'bob')).rejects.toThrow(/key upload failed/)
    failKeys = false
    const pending = () => ((ada.service.settings()[SYNC_SETTING] as { server: { rekeyPending?: Record<string, string> } }).server.rekeyPending) ?? {}
    expect(pending()).toEqual({ [doc]: 'bob' })

    // an update the app cannot apply reaches the server, sealed under the document's key as any update is
    const side = (ada.sync as unknown as { live: { server: { server: { client: ServerClient; codec: EncryptedCodec } } } }).live.server.server
    const garbage = new Uint8Array([0xff, 0xff, 0xff, 0xff, 0x01])
    await side.client.call('POST', `/docs/${doc}/updates`, { body: await side.codec.seal(doc, 'update', garbage) })
    const readUpdates = async (): Promise<Uint8Array[]> => {
      const response = await side.client.call('GET', `/docs/${doc}/updates?after=0`)
      expect(response.ok).toBe(true)
      const data = new Uint8Array(await response.arrayBuffer())
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
      const blobs: Uint8Array[] = []
      for (let at = 0; at + 12 <= data.length; ) {
        const size = view.getUint32(at + 8)
        blobs.push(data.subarray(at + 12, at + 12 + size))
        at += 12 + size
      }
      return blobs
    }
    expect((await readUpdates()).length).toBeGreaterThan(1)

    // the rekey retry reads the update and sets it aside: the rekey stays pending, and the update stream on the
    // server is not replaced by a snapshot under the new key
    await ada.sync.now()
    expect(pending()).toEqual({ [doc]: 'bob' })
    expect((await ada.sync.shareInfo(deck.id)).pendingRemovals).toEqual(['bob'])
    const blobs = await readUpdates()
    expect(blobs.length).toBeGreaterThan(1)
    const opened = await Promise.all(blobs.map((blob) => side.codec.open(doc, 'update', blob)))
    expect(opened.some((update) => !!update && Buffer.from(update).equals(Buffer.from(garbage)))).toBe(true)
  }, 60_000)

  it('keeps a deck that arrives during a rekey retry out of the unencrypted cloud storage', async () => {
    // the upload of the new key fails after the member was deleted, as a crash would
    let failKeys = false
    const failingFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString()
      if (failKeys && init?.method === 'PUT' && /\/docs\/[^/]+\/keys\/[^/]+$/.test(url)) throw new Error('the key upload failed')
      return fetch(input, init)
    }) as typeof fetch
    const ada = device('c-ada', 'ada', undefined, { fetch: failingFetch })
    const cloud = { kind: 'folder' as const, path: join(dir, 'cloud') }
    await ada.sync.connect({ target: cloud, password: null, unencrypted: true })
    await ada.sync.connect({ target: (await ada.sync.signIn(server.url, 'browser')).target, password: 'the sync password' })
    const deck = ada.service.createDeck('Shared')
    ada.service.addCard({ deckId: deck.id, front: 'from ada', back: 'x', tags: '' })
    const bob = device('c-bob', 'bob')
    await bob.sync.connect({ target: (await bob.sync.signIn(server.url, 'browser')).target, password: "bob's sync password" })
    await ada.sync.share(deck.id, 'bob', 'write', (await ada.sync.sharePerson('bob')).fingerprint)
    await bob.sync.now()

    // the removal of bob is interrupted after the member was deleted: the rekey stays pending, also over the
    // start of the app again below, until the key upload works again
    failKeys = true
    await expect(ada.sync.unshare(deck.id, 'bob')).rejects.toThrow(/key upload failed/)
    await ada.sync.stop()
    const again = device('c-ada', 'ada', undefined, { fetch: failingFetch })
    await again.sync.unlock('server', { password: 'the sync password', webdavPassword: null })
    // bob shares his own deck with ada now: ada's next sync with the server brings it in
    const bobs = bob.service.createDeck('Bobs Own')
    bob.service.addCard({ deckId: bobs.id, front: "bob's card", back: 'x', tags: '' })
    await bob.sync.share(bobs.id, 'ada', 'read', (await bob.sync.sharePerson('ada')).fingerprint)
    await bob.sync.now()
    const bobsDoc = `d-${(bob.store.connection().prepare('SELECT uid FROM decks WHERE id = ?').get(bobs.id) as { uid: string }).uid}`

    // a sync of both places retries the rekey first; the cloud syncs before the server in the same run, and the
    // deck that arrives during the retry must not be written to the unencrypted folder
    failKeys = false
    await again.sync.now()
    expect(fronts(again, 'Bobs Own')).toEqual(["bob's card"])
    expect(readdirSync(join(cloud.path, 'docs'))).not.toContain(bobsDoc)
  }, 60_000)

  it('re-encrypts the deck\'s images on a removal only when the server can delete media (feature media-delete)', async () => {
    const ada = device('n-ada', 'ada')
    await ada.sync.connect({ target: (await ada.sync.signIn(server.url, 'browser')).target, password: 'the sync password' })
    const bob = device('n-bob', 'bob')
    await bob.sync.connect({ target: (await bob.sync.signIn(server.url, 'browser')).target, password: "bob's sync password" })
    const offers = (await ada.sync.serverInfo(server.url)).features.includes('media-delete')

    const deck = ada.service.createDeck('Art')
    const image = new Uint8Array([1, 2, 3, 4])
    ada.media.save('painting.png', image)
    ada.service.addCard({ deckId: deck.id, front: '<img src="painting.png">', back: 'a painting', tags: '' })
    await ada.sync.share(deck.id, 'bob', 'write', (await ada.sync.sharePerson('bob')).fingerprint)
    await bob.sync.now()
    expect(readdirSync(join(dir, 'n-bob-media'))).toContain('painting.png')
    const doc = `d-${(ada.store.connection().prepare('SELECT uid FROM decks WHERE id = ?').get(deck.id) as { uid: string }).uid}`
    const side = (ada.sync as unknown as { live: { server: { server: { client: ServerClient; codec: EncryptedCodec } } } }).live.server.server
    const hash = await sha256(image)
    const [oldId] = await side.codec.mediaIds(doc, hash)
    expect((await side.client.call('GET', `/docs/${doc}/media/${oldId}`)).status).toBe(200)

    // the removal's rekey finishes
    const ended = await ada.sync.unshare(deck.id, 'bob')
    expect(ended.members.map((m) => m.name)).toEqual(['ada'])
    expect(((ada.service.settings()[SYNC_SETTING] as { server: { rekeyPending?: Record<string, string> } }).server.rekeyPending) ?? {}).toEqual({})

    // with media-delete the image was re-uploaded under the new key and the old blob deleted; without it, the
    // blob under the old key's id stays on the server
    const [freshId, ...staleIds] = await side.codec.mediaIds(doc, hash)
    expect(staleIds).toEqual([oldId])
    expect((await side.client.call('GET', `/docs/${doc}/media/${freshId}`)).status).toBe(offers ? 200 : 404)
    expect((await side.client.call('GET', `/docs/${doc}/media/${oldId}`)).status).toBe(offers ? 404 : 200)
  }, 60_000)
})
