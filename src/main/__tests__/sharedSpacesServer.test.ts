import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SPACE_DEFAULTS, generateSpace } from '../../shared/spaces'
import { available, fillInSignIn, startTestServer, type TestServer } from '../../sync/__tests__/serverHarness'
import { SYNC_FILES_SETTING } from '../../sync/controller'
import { DELETE_SPACE_FEATURE, joinedDocs, serverInfo, SHARED_SPACES_FEATURES, storage, type ServerClient } from '../../sync/server'
import { Store } from '../db'
import { DiskLibrary } from '../library'
import { MediaStore } from '../media'
import { Notes } from '../notes'
import { Service } from '../service'
import { SyncController } from '../sync'

let server: TestServer
let dir: string
let devices: Device[]
let able = false
let refused: (line: string) => boolean = () => false

interface Device {
  service: Service
  sync: SyncController
  store: Store
  write(path: string, text: string): void
  read(path: string): string | null
}

const ANY_LINK = { role: 'write', expiresInDays: 7, uses: null } as const

async function device(user: string, name = user): Promise<Device> {
  const store = new Store(join(dir, `${name}.db`))
  const service = new Service(store)
  const notes = new Notes(join(dir, `${name}-notes`))
  mkdirSync(notes.root, { recursive: true })
  service.setSetting(SYNC_FILES_SETTING, true)
  const sync: SyncController = new SyncController({
    store,
    service,
    media: new MediaStore(join(dir, `${name}-media`)),
    backupDir: join(dir, `${name}-backups`),
    emit: () => {},
    changed: () => {},
    fetch: ((url: string, init?: RequestInit) => (refused(`${init?.method ?? 'GET'} ${new URL(url).pathname}`) ? Promise.reject(new Error('connection lost')) : fetch(url, init))) as typeof fetch,
    openExternal: (page) => void fillInSignIn(page, user, `password of ${user}`).then((back) => fetch(back), () => sync.stopSignIn()),
    library: new DiskLibrary({ service, notes: () => notes, trash: (file) => Promise.resolve(rmSync(file, { recursive: true })) })
  })
  const { target } = await sync.signIn(server.url, 'browser')
  await sync.connect({ target, password: `sync password of ${user}` })
  const made: Device = {
    service,
    sync,
    store,
    write: (path, text) => {
      const file = join(notes.root, path)
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, text)
    },
    read: (path) => (existsSync(join(notes.root, path)) ? readFileSync(join(notes.root, path), 'utf8') : null)
  }
  devices.push(made)
  return made
}

async function settle(): Promise<void> {
  for (let round = 0; round < 3; round++) for (const { sync } of devices) expect((await sync.now()).server.error).toBeNull()
}

const clientOf = (d: Device): ServerClient => (d.sync as unknown as { live: { server: { server: { client: ServerClient } } } }).live.server.server.client

const fronts = (d: Device): string[] => d.service.searchCards('', null, 100).map((card) => card.front).sort()

function addDeck(d: Device, name: string, folder: string, front: string): number {
  const deck = d.service.createDeck(name, null)
  d.service.setSetting('deckFolders', { ...(d.service.settings().deckFolders as object), [deck.id]: folder })
  d.service.addCard({ deckId: deck.id, front, back: 'x', tags: '' })
  return deck.id
}

async function sharedAlgebra(d: Device): Promise<string> {
  d.write('Algebra/Groups.md', '# Groups\n')
  d.service.setSetting('spaces', { Algebra: generateSpace([], DEFAULT_SPACE_DEFAULTS) })
  addDeck(d, 'Rings', 'Algebra', 'What is a ring?')
  expect(await d.sync.shareSpace('Algebra')).toMatchObject({ shared: true, reason: null, role: 'owner' })
  return (await d.sync.sharedSpaceCreateLink('Algebra', ANY_LINK)).links[0].url!
}

describe.skipIf(!available)('shared spaces with BrainSpace\'s server', () => {
  beforeAll(async () => {
    server = await startTestServer(['ada', 'bob', 'eve', 'carl', 'dora', 'finn', 'gina', 'hana', 'ivo', 'jack', 'kira', 'lena', 'mira'])
    const { features } = await serverInfo(server.url)
    able = SHARED_SPACES_FEATURES.every((feature) => features.includes(feature))
  }, 180_000)
  afterAll(async () => {
    await server?.stop()
  })
  beforeEach(({ skip }) => {
    skip(!able, 'this server cannot share spaces yet')
    dir = mkdtempSync(join(tmpdir(), 'brainspace-shared-'))
    devices = []
    refused = () => false
  })
  afterEach(async () => {
    for (const { sync, store } of devices) {
      await sync.stop()
      store.close()
    }
    if (dir) rmSync(dir, { recursive: true, force: true })
  })

  it('shares a space by link, brings changes both ways and ends it for who is removed', async () => {
    const ada = await device('ada')
    ada.write('Diary.md', 'mine')
    ada.write('Algebra/Private/Draft.md', 'not yet')
    const url = await sharedAlgebra(ada)
    const bob = await device('bob')
    expect(await bob.sync.sharedSpaceOpenLink(url)).toMatchObject({ next: 'join', name: 'Algebra', owner: 'ada', role: 'write' })
    expect(await bob.sync.sharedSpaceJoin(url)).toMatchObject({ path: 'Algebra' })
    await settle()
    expect(bob.read('Algebra/Groups.md')).toBe('# Groups\n')
    expect(bob.read('Diary.md')).toBeNull()
    expect(bob.read('Algebra/Private/Draft.md')).toBeNull()
    expect(fronts(bob)).toEqual(['What is a ring?'])

    bob.write('Algebra/Groups.md', '# Groups\n\nFrom Bob\n')
    bob.write('Algebra/Private/Own.md', 'only Bob')
    addDeck(bob, 'Fields', 'Algebra', 'What is a field?')
    await settle()
    expect(ada.read('Algebra/Groups.md')).toBe('# Groups\n\nFrom Bob\n')
    expect(ada.read('Algebra/Private/Own.md')).toBeNull()
    expect(fronts(ada)).toEqual(['What is a field?', 'What is a ring?'])
    expect((await ada.sync.sharedSpaceInfo('Algebra')).members).toMatchObject([{ name: 'ada', role: 'owner', me: true }, { name: 'bob', role: 'write' }])

    expect(await ada.sync.sharedSpaceRemove('Algebra', 'bob')).toMatchObject({ links: [], pendingRemovals: [], members: [{ name: 'ada' }] })
    ada.write('Algebra/Later.md', 'after Bob')
    await settle()
    expect(bob.read('Algebra/Later.md')).toBeNull()
    expect(bob.read('Algebra/Groups.md')).toBe('# Groups\n\nFrom Bob\n')
    expect(fronts(bob)).toEqual(['What is a field?', 'What is a ring?'])
    expect(bob.sync.sharedSpaces()).toEqual([])
    await expect(bob.sync.sharedSpaceJoin(url)).rejects.toThrow(/does not work/)

    const again = (await ada.sync.sharedSpaceCreateLink('Algebra', { role: 'read', expiresInDays: null, uses: 1 })).links[0].url!
    const eve = await device('eve')
    await eve.sync.sharedSpaceJoin(again)
    await settle()
    expect(eve.read('Algebra/Later.md')).toBe('after Bob')
    eve.write('Algebra/Later.md', 'by a reader')
    await settle()
    expect(ada.read('Algebra/Later.md')).toBe('after Bob')
  }, 60_000)

  it('invites an account, tells who is here, and keeps dorarything for who leaves', async () => {
    const dora = await device('dora')
    const url = await sharedAlgebra(dora)
    const carl = await device('carl')
    const { fingerprint } = await dora.sync.sharePerson('carl')
    expect((await dora.sync.sharedSpaceAdd('Algebra', 'carl', 'write', fingerprint)).members[1]).toMatchObject({ name: 'carl', state: 'invited' })
    const [invitation] = await carl.sync.serverInvitations()
    expect(invitation).toMatchObject({ owner: 'dora', deckName: 'Algebra' })
    await carl.sync.acceptServerInvitation('dora', invitation.doc)
    await settle()
    expect(carl.read('Algebra/Groups.md')).toBe('# Groups\n')

    await expect.poll(async () => {
      await carl.sync.sharedSpaceHere('Algebra')
      return dora.sync.sharedSpaces()[0].members.find((member) => member.name === 'carl')?.here
    }, { timeout: 30_000, interval: 1000 }).toBe(true)

    await carl.sync.sharedSpaceLeave('Algebra')
    dora.write('Algebra/Later.md', 'after Carl')
    await settle()
    expect(carl.read('Algebra/Groups.md')).toBe('# Groups\n')
    expect(fronts(carl)).toEqual(['What is a ring?'])
    expect(carl.read('Algebra/Later.md')).toBeNull()
    await dora.sync.sharedSpaceLeave('Algebra')
    await settle()
    expect(dora.read('Algebra/Later.md')).toBe('after Carl')
    expect(fronts(dora)).toEqual(['What is a ring?'])
    await expect(carl.sync.sharedSpaceOpenLink(url)).rejects.toThrow(/does not work/)
  }, 60_000)

  it('goes on writing into a deck that was taken over, with keys the new owner keeps', async () => {
    const finn = await device('finn')
    const deck = addDeck(finn, 'Handover', '', 'from Finn')
    const gina = await device('gina')
    await finn.sync.share(deck, 'gina', 'write', (await finn.sync.sharePerson('gina')).fingerprint)
    await settle()
    await finn.sync.offerOwnership(deck, 'gina')
    const [offer] = await gina.sync.serverInvitations()
    expect(offer).toMatchObject({ owner: 'finn', role: 'owner' })
    await gina.sync.acceptServerInvitation('finn', offer.doc)
    await settle()
    const theirs = gina.store.listDecks().find((one) => one.name === 'Handover')!
    gina.service.addCard({ deckId: theirs.id, front: 'from Gina', back: 'x', tags: '' })
    await settle()
    expect(fronts(finn)).toEqual(['from Finn', 'from Gina'])
    finn.service.addCard({ deckId: deck, front: 'again Finn', back: 'x', tags: '' })
    await settle()
    const second = await device('gina', 'second')
    await settle()
    second.service.addCard({ deckId: second.store.listDecks().find((one) => one.name === 'Handover')!.id, front: 'second Gina', back: 'x', tags: '' })
    await settle()
    for (const one of devices) expect(fronts(one)).toEqual(['again Finn', 'from Finn', 'from Gina', 'second Gina'])
  }, 60_000)

  it('deletes the space on the server when its owner ends it, once the owner has all of it', async ({ skip }) => {
    skip(!(await serverInfo(server.url)).features.includes(DELETE_SPACE_FEATURE), 'this server deletes no spaces')
    const hana = await device('hana')
    hana.write('Algebra/Sheet.pdf', 'a file')
    const url = await sharedAlgebra(hana)
    const laptop = await device('hana', 'laptop')
    const ivo = await device('ivo')
    await ivo.sync.sharedSpaceJoin(url)
    ivo.write('Algebra/Ivo.md', 'from Ivo')
    await settle()
    const [{ doc }] = hana.sync.sharedSpaces()
    expect(laptop.read('Algebra/Ivo.md')).toBe('from Ivo')
    ivo.write('Algebra/Late.md', 'just before the end')
    await ivo.sync.now()
    laptop.write('Algebra/Offline.md', 'not sent yet')

    refused = (line) => line === 'POST /api/v1/docs/user/updates'
    await hana.sync.sharedSpaceLeave('Algebra')
    await hana.sync.now()
    expect([...(await joinedDocs(clientOf(hana))).keys()]).toContain(doc)
    refused = () => false
    await settle()
    expect([...(await joinedDocs(clientOf(hana))).keys()]).not.toContain(doc)
    expect((await storage(clientOf(hana))).decks.map(({ id }) => id).filter((id) => id.startsWith('s-'))).toEqual([])

    const later = await device('hana', 'later')
    await settle()
    for (const one of [hana, laptop, later]) {
      expect(one.sync.sharedSpaces()).toEqual([])
      expect(['Groups', 'Ivo', 'Late', 'Offline'].map((name) => one.read(`Algebra/${name}.md`))).toEqual(['# Groups\n', 'from Ivo', 'just before the end', 'not sent yet'])
      expect(one.read('Algebra/Sheet.pdf')).toBe('a file')
      expect(fronts(one)).toEqual(['What is a ring?'])
    }
    expect(ivo.sync.sharedSpaces()).toEqual([])
    expect(ivo.read('Algebra/Groups.md')).toBe('# Groups\n')
    expect(fronts(ivo)).toEqual(['What is a ring?'])
    expect([...(await joinedDocs(clientOf(hana))).keys()]).not.toContain(doc)
  }, 60_000)

  it('tells who did what, what is new, who works on what and who left, and names nothing private', async () => {
    const jack = await device('jack')
    jack.write('Algebra/Private/Hidden.md', 'mine')
    const url = await sharedAlgebra(jack)
    const kira = await device('kira')
    await kira.sync.now()
    await kira.sync.sharedSpaceJoin(url)
    await settle()
    const told = async (d: Device): Promise<string[]> => (await d.sync.spaceActivity('Algebra', {})).entries.map(({ by, action, kind, name }) => `${by} ${action} ${kind} ${name}`)
    await expect.poll(() => told(jack), { timeout: 30_000, interval: 500 }).toEqual(['kira joined member kira'])
    expect(await told(kira)).toEqual([])

    kira.write('Algebra/Rings.md', '# Rings')
    kira.write('Algebra/Private/Own.md', 'only Kira')
    jack.write('Algebra/Private/More.md', 'only Jack')
    kira.service.addCard({ deckId: kira.store.listDecks().find(({ name }) => name === 'Rings')!.id, front: 'What is an ideal?', back: 'x', tags: '' })
    await settle()
    const both = ['kira added card Rings', 'kira added note Rings.md']
    expect((await told(kira)).sort()).toEqual(both)
    expect((await told(jack)).sort()).toEqual([...both, 'kira joined member kira'])
    expect(await kira.sync.spaceActivityUnseen()).toEqual([{ path: 'Algebra', count: 0 }])
    expect((await jack.sync.spaceActivityUnseen())[0].count).toBeGreaterThanOrEqual(2)
    await jack.sync.spaceActivitySeen('Algebra')
    expect(await jack.sync.spaceActivityUnseen()).toEqual([{ path: 'Algebra', count: 0 }])

    await expect.poll(async () => {
      await kira.sync.spaceWorkingOn('Algebra', { path: 'Algebra/Rings.md' })
      await kira.sync.sharedSpaceHere('Algebra')
      return jack.sync.spaceWorkers('Algebra')
    }, { timeout: 30_000, interval: 1000 }).toEqual([{ name: 'kira', path: 'Algebra/Rings.md', deckId: null }])

    await kira.sync.sharedSpaceLeave('Algebra')
    await jack.sync.sharedSpaceInfo('Algebra')
    expect((await told(jack))[0]).toBe('kira left member kira')
    expect(await kira.sync.spaceActivity('Algebra', {})).toEqual({ entries: [], hasMore: false })
  }, 90_000)

  it('shows typing to the others within moments, before any sync, and the sync adds nothing twice', async () => {
    const lena = await device('lena')
    const url = await sharedAlgebra(lena)
    const mira = await device('mira')
    await mira.sync.now()
    await mira.sync.sharedSpaceJoin(url)
    await settle()
    for (const one of [lena, mira]) await one.sync.sharedSpaceInfo('Algebra')
    const path = 'Algebra/Groups.md'
    const windows = await Promise.all([lena, mira].map(async (d) => ({ d, session: (await d.sync.liveNoteJoin(path, d.read(path)!, d.read(path)!))!, text: d.read(path)!, version: -1 })))
    const look = (window: (typeof windows)[number], typed = ''): string => {
      const at = window.text.length
      const answer = window.d.sync.liveNoteSync(window.session, { version: window.version, changes: typed ? [{ from: at, to: at, insert: typed }] : [], selection: { anchor: at, head: at }, save: typed !== '' })!
      if (answer.accepted) window.text += typed
      for (const { from, to, insert } of answer.changes.flat()) window.text = window.text.slice(0, from) + insert + window.text.slice(to)
      window.version = answer.version
      return window.text
    }
    windows.forEach((window) => look(window))
    const [hers, theirs] = windows
    await expect.poll(() => {
      look(theirs)
      return theirs.d.sync.liveNoteSync(theirs.session, { version: theirs.version, changes: [], selection: null })!.cursors.map(({ name }) => name)
    }, { timeout: 30_000, interval: 50 }).toEqual(['lena'])
    for (let line = 0; line < 5; line++) {
      const writer = windows[line % 2]
      look(writer, `line ${line}\n`)
      await expect.poll(() => look(windows[1 - (line % 2)]), { timeout: 5_000, interval: 20 }).toBe(writer.text)
    }
    await settle()
    expect(look(hers)).toBe('# Groups\nline 0\nline 1\nline 2\nline 3\nline 4\n')
    for (const { d, session } of windows) d.sync.liveNoteLeave(session)
    await settle()
    expect([lena, mira].map((d) => d.read(path))).toEqual([hers.text, hers.text])
  }, 90_000)
})
