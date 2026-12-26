import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DiskLibrary } from '../../main/library'
import { MediaStore } from '../../main/media'
import { Notes } from '../../main/notes'
import type { SecretStore } from '../../main/secrets'
import { Service } from '../../main/service'
import { SyncController } from '../../main/sync'
import { Store } from '../../main/db'
import { HERE_FOR_MS, readSharedSpaces, SHARED_SPACES_SETTING, type SharedSpaceSummary } from '../../shared/sharedSpaces'
import { isWithin } from '../../shared/notes'
import { SYNC_FILES_SETTING, SYNC_SETTING } from '../controller'
import { createVault, type EncryptedCodec, wrapForUser } from '../crypto'
import { MEMBER_PROOF_FEATURE, ServerClient, type ServerTransport, serverVault } from '../server'
import { FakeSpaceServer } from './fakeSpaceServer'

const COST = { memory: 64, iterations: 1, parallelism: 1 }
const ANY_LINK = { role: 'write', expiresInDays: null, uses: null } as const

let dir: string
let now: number
let server: FakeSpaceServer
let devices: Device[]

interface Device {
  service: Service
  sync: SyncController
  store: Store
  told: SharedSpaceSummary[][]
  secrets: Map<string, string>
  notes: string
  vault: string
  mounts(): Record<string, string>
}

const keychain = (kept: Map<string, string>): SecretStore => ({
  get: (name) => Promise.resolve(kept.get(name) ?? null),
  set: (name, value) => Promise.resolve(void kept.set(name, value)),
  delete: (name) => Promise.resolve(void kept.delete(name))
})

async function device(user: string, options: { connected?: boolean; url?: string; secrets?: Map<string, string>; name?: string; vault?: string; ownFolders?: boolean } = {}): Promise<Device> {
  const name = options.name ?? user
  const store = new Store(join(dir, `${name}.db`))
  const service = new Service(store)
  const notes = new Notes(join(dir, `${name}-notes`))
  mkdirSync(notes.root, { recursive: true })
  const saved = service.settings()
  let vault = options.vault ?? ''
  if (!(SYNC_FILES_SETTING in saved)) service.setSetting(SYNC_FILES_SETTING, true)
  if (options.connected !== false && !saved[SYNC_SETTING]) {
    const tokens = { access: user, refresh: `renew ${user}` }
    const where = serverVault(new ServerClient({ url: server.url, tokens, onTokens: () => {}, fetch: server.fetch }))
    vault ||= Buffer.from(await createVault(where, 'a sync password', COST, { keyPair: true })).toString('base64')
    service.setSetting(SYNC_SETTING, { device: name, cloud: null, server: { target: { kind: 'server', url: options.url ?? server.url, user }, vault, tokens, lastSync: null, encrypted: true } })
  }
  const mounts = (): Record<string, string> => (service.settings()[SHARED_SPACES_SETTING] ?? {}) as Record<string, string>
  const setMounts = (next: Record<string, string>): void => service.setSetting(SHARED_SPACES_SETTING, next)
  const told: SharedSpaceSummary[][] = []
  const secrets = options.secrets ?? new Map<string, string>()
  const sync = new SyncController({
    store,
    service,
    media: new MediaStore(join(dir, `${name}-media`)),
    backupDir: join(dir, `${name}-backups`),
    emit: () => {},
    changed: () => {},
    onSharedSpaces: (spaces) => told.push(spaces),
    clock: () => now,
    fetch: server.fetch,
    secrets: keychain(secrets),
    library: new DiskLibrary({ service, notes: () => notes, trash: () => Promise.resolve() }),
    spaceFolders: options.ownFolders ? undefined : {
      mounts: () => readSharedSpaces(mounts()),
      obstacle: (path) => {
        const around = readSharedSpaces(mounts()).find((mount) => isWithin(path, mount.path))
        const inside = readSharedSpaces(mounts()).find((mount) => isWithin(mount.path, path))
        return around ? { kind: 'inside-shared', path: around.path } : inside ? { kind: 'contains-shared', path: inside.path } : null
      },
      share: (path) => {
        const doc = `s-${crypto.randomUUID()}`
        setMounts({ ...mounts(), [doc]: path })
        server.create(doc, user)
        return Promise.resolve({ doc, path })
      },
      mount: (doc, wanted) => {
        const taken = new Set(Object.values(mounts()))
        let path = wanted
        for (let n = 2; taken.has(path); n++) path = `${wanted} ${n}`
        mkdirSync(join(notes.root, path), { recursive: true })
        setMounts({ ...mounts(), [doc]: path })
        return Promise.resolve({ doc, path })
      },
      unmount: (doc) => {
        const path = mounts()[doc] ?? null
        setMounts(Object.fromEntries(Object.entries(mounts()).filter(([other]) => other !== doc)))
        return Promise.resolve({ path, notDownloaded: [] })
      },
      isSent: () => true
    }
  })
  const made = { service, sync, store, told, secrets, notes: notes.root, vault, mounts }
  devices.push(made)
  return made
}

const space = (d: Device, path: string): void => {
  mkdirSync(join(d.notes, path), { recursive: true })
  d.service.setSetting('spaces', { ...(d.service.settings().spaces as object), [path]: { color: 'sky', pattern: 'dots', groups: [{ id: 'all', title: '', collapsed: false, modules: [] }] } })
}

async function shared(d: Device, path = 'Algebra'): Promise<string> {
  space(d, path)
  expect(await d.sync.shareSpace(path)).toMatchObject({ shared: true, reason: null, role: 'owner', canLink: true })
  return readSharedSpaces(d.mounts())[0].doc
}

const linkOf = async (d: Device, path = 'Algebra'): Promise<string> => (await d.sync.sharedSpaceCreateLink(path, ANY_LINK)).links.at(-1)!.url!

const newestFirst = (doc: string): string[] => server.docs.get(doc)!.keys.map((key) => key.id).reverse()

const sealedWith = (doc: string): string => Buffer.from(server.docs.get(doc)!.updates.at(-1)!.data.subarray(4, 12)).toString('hex')

async function inject(doc: string, user: string): Promise<string> {
  const id = 'f'.repeat(16)
  const { publicKey } = JSON.parse(server.vaults.get(user)!) as { publicKey: string }
  const copy = await wrapForUser(publicKey, doc.replace(/\/.*/, ''), id, new Uint8Array(32).fill(7))
  server.docs.get(doc)!.keys.push({ id, wrapped: new Map([[user, Buffer.from(copy).toString('base64')]]) })
  return id
}

function sideOf(d: Device): { transport: ServerTransport; codec: EncryptedCodec } {
  const { server: live } = (d.sync as unknown as { live: { server: { transport: ServerTransport; server: { codec: EncryptedCodec } } } }).live
  return { transport: live.transport, codec: live.server.codec }
}

const docOf = (d: Device, deckId: number): string => (d.sync as unknown as { engine: { deckDoc(id: number): string } }).engine.deckDoc(deckId)

const kinds = async (d: Device, path = 'Algebra'): Promise<string | undefined> => (await d.sync.sharedSpaceInfo(path)).reason?.kind

describe('sharing a space', () => {
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'brainspace-spaces-'))
    now = new Date(2026, 2, 10, 12).getTime()
    server = new FakeSpaceServer()
    devices = []
  })
  afterEach(async () => {
    for (const { sync, store } of devices) {
      await sync.stop()
      store.close()
    }
    rmSync(dir, { recursive: true, force: true })
  })

  it('shares it, and lets who has the link join', async () => {
    const ada = await device('ada')
    const doc = await shared(ada)
    expect(ada.sync.sharedSpaces()).toMatchObject([{ doc, path: 'Algebra', role: 'owner', owner: 'ada', members: [{ name: 'ada', me: true, here: false }] }])
    const url = await linkOf(ada)
    expect(url).toMatch(/^https:\/\/sync\.example\.org\/join\/[0-9a-f]{32}#[\w-]{43}$/)

    const bob = await device('bob')
    expect(await bob.sync.sharedSpaceOpenLink(url)).toEqual({ serverUrl: server.url, next: 'join', connectedTo: server.url, name: 'Algebra', owner: 'ada', role: 'write', path: null })
    expect(await bob.sync.sharedSpaceJoin(url)).toEqual({ doc, path: 'Algebra' })
    expect(bob.sync.sharedSpaces()).toMatchObject([{ doc, role: 'write', owner: 'ada', members: [{ name: 'ada' }, { name: 'bob', me: true }] }])
    expect(bob.told.at(-1)).toEqual(bob.sync.sharedSpaces())
    expect(bob.told[0]).toMatchObject([{ role: 'write', owner: 'ada', members: [] }])
    expect(await bob.sync.sharedSpaceOpenLink(url)).toMatchObject({ next: 'open', path: 'Algebra' })
    expect(await bob.sync.sharedSpaceJoin(url)).toEqual({ doc, path: 'Algebra' })
    expect(await bob.sync.sharedSpaceInfo('Algebra')).toMatchObject({ role: 'write', links: [], canLink: false })
    await expect(bob.sync.sharedSpaceCreateLink('Algebra', ANY_LINK)).rejects.toThrow(/Only the owner/)
    expect((await ada.sync.sharedSpaceInfo('Algebra')).members).toMatchObject([{ name: 'ada' }, { name: 'bob', fingerprintWords: expect.stringMatching(/\w+ \w+/) as string }])
  })

  it('says why a space cannot be shared', async () => {
    const alone = await device('ada', { connected: false, name: 'alone' })
    space(alone, 'Algebra')
    expect(await kinds(alone)).toBe('no-server')

    const ada = await device('ada')
    await expect(ada.sync.shareSpace('Not a space')).rejects.toThrow(/Only a space/)
    space(ada, 'Uni')
    space(ada, 'Uni/Algebra')
    space(ada, 'Uni/Algebra/Sheets')
    const deck = ada.service.createDeck('Rings', null)
    ada.service.setSetting('deckFolders', { [deck.id]: 'Uni/Algebra' })
    await ada.sync.now()
    for (const [id, doc] of server.docs) if (id.startsWith('d-')) doc.members.set('bob', { role: 'read', state: 'member', deckName: '' })
    expect((await ada.sync.shareSpace('Uni/Algebra')).reason).toEqual({ kind: 'deck-shared', deck: 'Rings' })
    expect(ada.mounts()).toEqual({})
    ada.service.setSetting('deckFolders', { [deck.id]: 'Uni/Algebra/Private' })
    expect(await ada.sync.shareSpace('Uni/Algebra')).toMatchObject({ shared: true })
    expect((await ada.sync.shareSpace('Uni')).reason).toEqual({ kind: 'contains-shared', path: 'Uni/Algebra' })
    expect((await ada.sync.shareSpace('Uni/Algebra/Sheets')).reason).toEqual({ kind: 'inside-shared', path: 'Uni/Algebra' })

    space(ada, 'Other')
    ada.service.setSetting(SYNC_FILES_SETTING, false)
    expect(await kinds(ada, 'Other')).toBe('files-off')
  })

  it('says that a server is too old, and leaves everything as it is', async () => {
    const ada = await device('ada')
    space(ada, 'Algebra')
    server.features = server.features.filter((feature) => feature !== 'share-links' && feature !== 'shared-spaces')
    expect((await ada.sync.shareSpace('Algebra')).reason).toEqual({ kind: 'server-too-old' })
    expect(ada.mounts()).toEqual({})
    await expect(ada.sync.sharedSpaceJoin(`${server.url}/join/${'0'.repeat(32)}#${'A'.repeat(43)}`)).rejects.toThrow(/cannot share spaces yet/)
    expect((await ada.sync.now()).server.error).toBeNull()
  })

  it('shares nothing while the server cannot be reached, and goes on after a stop half way', async () => {
    const ada = await device('ada')
    space(ada, 'Algebra')
    server.offline = true
    expect(await ada.sync.shareSpace('Algebra')).toMatchObject({ shared: false, reason: { kind: 'error', message: expect.stringMatching(/reached/) as string } })
    expect(ada.mounts()).toEqual({})
    server.offline = false
    const doc = await shared(ada)
    server.offline = true
    expect(await ada.sync.sharedSpaceInfo('Algebra')).toMatchObject({ shared: true, role: 'owner', reason: { kind: 'error' }, members: [{ name: 'ada' }] })
    server.offline = false
    expect(await ada.sync.shareSpace('Algebra')).toMatchObject({ shared: true, reason: null })
    expect(Object.keys(ada.mounts())).toEqual([doc])
  })

  it('asks for the right server before it opens a link, and sends that server nothing', async () => {
    const link = `https://elsewhere.example.org/join/${'0'.repeat(32)}#${'A'.repeat(43)}`
    const alone = await device('eve', { connected: false })
    expect(await alone.sync.sharedSpaceOpenLink(link)).toEqual({ serverUrl: 'https://elsewhere.example.org', next: 'connect', signedIn: null, connectedTo: null, name: null, owner: null, role: null, path: null })
    await expect(alone.sync.sharedSpaceJoin(link)).rejects.toThrow(/Connect to the sync server https:\/\/elsewhere/)
    const ada = await device('ada')
    server.requests.length = 0
    expect(await ada.sync.sharedSpaceOpenLink(link)).toMatchObject({ next: 'other-server', connectedTo: server.url })
    await expect(ada.sync.sharedSpaceJoin(link)).rejects.toThrow(/connected to https:\/\/sync/)
    expect(server.requests).toEqual([])
    await expect(ada.sync.sharedSpaceOpenLink('https://example.org')).rejects.toThrow(/not a link/)
  })

  it('asks to unlock the server first where there is no keychain', async () => {
    const ada = await device('ada')
    const doc = await shared(ada)
    const url = await linkOf(ada)
    const stored = ada.service.settings()[SYNC_SETTING] as { server: object }
    const bob = await device('bob')
    await bob.sync.stop()
    bob.service.setSetting(SYNC_SETTING, { device: 'bob', cloud: null, server: { target: { kind: 'server', url: server.url, user: 'bob' }, vault: null, tokens: null, lastSync: null, encrypted: true } })
    const again = await device('bob', { name: 'bob' })
    expect(await again.sync.sharedSpaceOpenLink(url)).toMatchObject({ next: 'unlock', name: null })
    await expect(again.sync.sharedSpaceJoin(url)).rejects.toThrow(/Unlock/)
    expect(JSON.stringify(stored)).not.toContain(url.split('#')[1])
    expect(doc).toMatch(/^s-/)
  })

  it('keeps the address of a link with the sign-in, on the device that made it', async () => {
    const ada = await device('ada')
    await shared(ada)
    const url = await linkOf(ada)
    const secret = url.split('#')[1]
    await ada.sync.stop()
    expect(JSON.stringify(ada.service.settings())).not.toContain(secret)
    expect([...ada.secrets.values()].join()).toContain(secret)
    expect(server.requests.map(({ line }) => line).join()).not.toContain(secret)
    const restarted = await device('ada', { secrets: ada.secrets })
    expect((await restarted.sync.sharedSpaceInfo('Algebra')).links).toMatchObject([{ url, role: 'write', usesLeft: null, expiresAt: null }])
    const [link] = (await restarted.sync.sharedSpaceInfo('Algebra')).links
    expect((await restarted.sync.sharedSpaceRevokeLink('Algebra', link.id)).links).toEqual([])
    await restarted.sync.stop()
    expect([...ada.secrets.values()].join()).not.toContain(secret)
    const bob = await device('bob')
    await expect(bob.sync.sharedSpaceJoin(url)).rejects.toThrow(/does not work/)
  })

  it('takes a time and a number of uses for a link', async () => {
    const ada = await device('ada')
    await shared(ada)
    const { links } = await ada.sync.sharedSpaceCreateLink('Algebra', { role: 'read', expiresInDays: 7, uses: 1 })
    expect(links).toMatchObject([{ role: 'read', usesLeft: 1, expiresAt: now + 7 * 86_400_000 }])
    for (const wrong of [{ expiresInDays: 0 }, { uses: 0 }, { uses: 1.5 }, { role: 'owner' as never }]) await expect(ada.sync.sharedSpaceCreateLink('Algebra', { ...ANY_LINK, ...wrong })).rejects.toThrow()
    const bob = await device('bob')
    await bob.sync.sharedSpaceJoin(links[0].url!)
    const eve = await device('eve')
    await expect(eve.sync.sharedSpaceJoin(links[0].url!)).rejects.toThrow(/does not work/)
    expect(eve.mounts()).toEqual({})
  })

  it('reads the link again when the space got a new key meanwhile', async () => {
    const ada = await device('ada')
    const doc = await shared(ada)
    const url = await linkOf(ada)
    const bob = await device('bob')
    const { keys } = server.docs.get(doc)!
    const newKey = { id: 'ffffffffffffffff', wrapped: new Map<string, string>() }
    keys.push(newKey)
    let tries = 0
    server.beforeJoin = () => {
      if (++tries === 2) keys.pop()
    }
    expect(await bob.sync.sharedSpaceJoin(url)).toEqual({ doc, path: 'Algebra' })
    expect(tries).toBe(2)
  })

  it('finishes joining after the connection was lost on the way', async () => {
    const ada = await device('ada')
    const doc = await shared(ada)
    const url = await linkOf(ada)
    const bob = await device('bob')
    server.fail = (line) => (line.endsWith('/join') ? 'after' : null)
    await expect(bob.sync.sharedSpaceJoin(url)).rejects.toThrow(/reached/)
    expect(bob.mounts()).toEqual({})
    server.fail = () => null
    await bob.sync.stop()
    const restarted = await device('bob', { secrets: bob.secrets })
    await restarted.sync.now()
    expect(restarted.mounts()).toEqual({ [doc]: 'Algebra' })

    const eve = await device('eve')
    server.fail = (line) => (line.endsWith('/join') ? 'before' : null)
    await expect(eve.sync.sharedSpaceJoin(url)).rejects.toThrow(/reached/)
    server.fail = () => null
    await eve.sync.now()
    expect(eve.mounts()).toEqual({})
  })

  it('finishes joining though a sync ran before the space could be put in place', async () => {
    const ada = await device('ada')
    const doc = await shared(ada)
    const url = await linkOf(ada)
    const bob = await device('bob')
    server.fail = (line) => (line.endsWith('/join') ? 'after' : null)
    await expect(bob.sync.sharedSpaceJoin(url)).rejects.toThrow(/reached/)
    server.fail = (line) => (line === 'GET /docs' ? 'before' : null)
    const { spaces } = bob.sync as unknown as { spaces: { beforeSync(): Promise<void>; afterSync(): Promise<void> } }
    await spaces.beforeSync()
    await spaces.afterSync()
    server.fail = () => null
    await bob.sync.now()
    expect(bob.mounts()).toEqual({ [doc]: 'Algebra' })
  })

  it('adds an account whose key was compared, which joins when it accepts', async () => {
    const ada = await device('ada')
    const doc = await shared(ada)
    const bob = await device('bob')
    const person = await ada.sync.sharePerson('bob')
    await expect(ada.sync.sharedSpaceAdd('Algebra', 'bob', 'read', 'ANOTHER-CODE')).rejects.toThrow(/another key/)
    await expect(ada.sync.sharedSpaceAdd('Algebra', 'ada', 'read', person.fingerprint)).rejects.toThrow(/That is you/)
    expect((await ada.sync.sharedSpaceAdd('Algebra', 'bob', 'read', person.fingerprint)).members).toMatchObject([{ name: 'ada' }, { name: 'bob', role: 'read', state: 'invited', verified: false }])
    expect((await ada.sync.sharedSpaceVerify('Algebra', 'bob', true, person.fingerprint)).members[1]).toMatchObject({ verified: true, keyChanged: false })
    expect(await bob.sync.serverInvitations()).toMatchObject([{ doc, owner: 'ada', deckName: 'Algebra' }])
    expect(await bob.sync.acceptServerInvitation('ada', doc)).toEqual([])
    expect(bob.mounts()).toEqual({ [doc]: 'Algebra' })
    expect((await ada.sync.sharedSpaceAdd('Algebra', 'bob', 'write', person.fingerprint)).members[1]).toMatchObject({ role: 'write', state: 'member' })
  })

  it('removes a member with a new key, after which the links are gone', async () => {
    const ada = await device('ada')
    const doc = await shared(ada)
    const url = await linkOf(ada)
    const bob = await device('bob')
    await bob.sync.sharedSpaceJoin(url)
    const eve = await device('eve')
    await eve.sync.sharedSpaceJoin(url)
    const zoe = await device('zoe')
    await zoe.sync.sharedSpaceJoin(url)
    const zoes = server.docs.get(doc)!.members.get('zoe')!
    server.docs.get(doc)!.members.delete('zoe')
    let joined = false
    server.fail = (line) => {
      if (line === `DELETE /docs/${doc}/members/bob` && !joined) {
        joined = true
        server.docs.get(doc)!.members.set('zoe', zoes)
      }
      return null
    }
    const info = await ada.sync.sharedSpaceRemove('Algebra', 'bob')
    expect(info).toMatchObject({ links: [], canLink: true, pendingRemovals: [], members: [{ name: 'ada' }, { name: 'eve' }, { name: 'zoe' }] })
    const { keys } = server.docs.get(doc)!
    expect(keys).toHaveLength(2)
    expect([...keys[1].wrapped.keys()].sort()).toEqual(['ada', 'eve', 'zoe'])
    await expect(bob.sync.sharedSpaceOpenLink(url)).rejects.toThrow(/does not work/)
    await expect(zoe.sync.sharedSpaceJoin(url)).rejects.toThrow(/does not work/)
    await expect(ada.sync.sharedSpaceRemove('Algebra', 'ada')).rejects.toThrow(/Leave the space/)
  })

  it('makes no link while a removal is unfinished, and finishes it with the next sync', async () => {
    const ada = await device('ada')
    const doc = await shared(ada)
    const bob = await device('bob')
    await bob.sync.sharedSpaceJoin(await linkOf(ada))
    let keys = 0
    server.fail = (line) => (line.startsWith(`PUT /docs/${doc}/keys/`) && ++keys < 3 ? 'before' : null)
    await expect(ada.sync.sharedSpaceRemove('Algebra', 'bob')).rejects.toThrow(/reached/)
    expect(server.has(doc, 'bob')).toBe(false)
    server.fail = (line) => (line.startsWith(`PUT /docs/${doc}/keys/`) ? 'before' : null)
    expect(await ada.sync.sharedSpaceInfo('Algebra')).toMatchObject({ canLink: false, pendingRemovals: ['bob'], links: [] })
    await expect(ada.sync.sharedSpaceCreateLink('Algebra', ANY_LINK)).rejects.toThrow(/not finished/)
    server.fail = () => null
    await ada.sync.now()
    expect(await ada.sync.sharedSpaceInfo('Algebra')).toMatchObject({ canLink: true, pendingRemovals: [] })
  })

  it('finishes a removal that stopped when the member is removed again, or another one', async () => {
    const ada = await device('ada')
    const doc = await shared(ada)
    const url = await linkOf(ada)
    await (await device('bob')).sync.sharedSpaceJoin(url)
    await (await device('eve')).sync.sharedSpaceJoin(url)
    server.fail = (line) => (line === `DELETE /docs/${doc}/members/bob` ? 'before' : null)
    await expect(ada.sync.sharedSpaceRemove('Algebra', 'bob')).rejects.toThrow(/reached/)
    expect(await ada.sync.sharedSpaceInfo('Algebra')).toMatchObject({ pendingRemovals: ['bob'] })
    server.fail = () => null
    expect(await ada.sync.sharedSpaceRemove('Algebra', 'eve')).toMatchObject({ pendingRemovals: [], members: [{ name: 'ada' }] })
    expect(await ada.sync.sharedSpaceRemove('Algebra', 'eve')).toMatchObject({ pendingRemovals: [], canLink: true })
  })

  it('takes a space of its own that a late change made for a removed member as the end of the shared one', async () => {
    const ada = await device('ada')
    const doc = await shared(ada)
    const url = await linkOf(ada)
    const bob = await device('bob')
    await bob.sync.sharedSpaceJoin(url)
    server.docs.get(doc)!.members.delete('bob')
    const real = server.docs.get(doc)!
    server.docs.delete(doc)
    server.create(doc, 'bob')
    await bob.sync.now()
    expect(bob.mounts()).toEqual({})
    expect(bob.sync.sharedSpaces()).toEqual([])
    expect(server.docs.get(doc)!.updates).toEqual([])
    server.docs.set(doc, real)
  })

  it('ends a space that it was removed from before the first download', async () => {
    const ada = await device('ada')
    const doc = await shared(ada)
    const url = await linkOf(ada)
    const bob = await device('bob')
    server.fail = (line) => {
      if (line === 'GET /docs' && server.has(doc, 'bob')) server.docs.get(doc)!.members.delete('bob')
      return null
    }
    await expect(bob.sync.sharedSpaceJoin(url)).rejects.toThrow(/taken away/)
    expect(bob.mounts()).toEqual({})
  })

  it('joins no space whose id its account has a document of', async () => {
    const ada = await device('ada')
    const doc = await shared(ada)
    const url = await linkOf(ada)
    const bob = await device('bob')
    let joins = 0
    server.fail = (line) => {
      if (line.endsWith('/join')) joins++
      return null
    }
    server.ownCopies.add(`bob ${doc}`)
    await expect(bob.sync.sharedSpaceJoin(url)).rejects.toThrow(/document of its own/)
    expect(joins).toBe(1)
    expect(bob.mounts()).toEqual({})
    for (let i = 0; i < 2; i++) await bob.sync.now()
    expect(bob.mounts()).toEqual({})
    expect(bob.sync.sharedSpaces()).toEqual([])
    expect(existsSync(join(bob.notes, 'Algebra'))).toBe(false)
  })

  it('takes a document of its own for no joined space after the connection was lost while joining', async () => {
    const ada = await device('ada')
    const doc = await shared(ada)
    const url = await linkOf(ada)
    const bob = await device('bob')
    server.ownCopies.add(`bob ${doc}`)
    server.fail = (line) => (line.endsWith('/join') ? 'before' : null)
    await expect(bob.sync.sharedSpaceJoin(url)).rejects.toThrow(/reached/)
    server.fail = () => null
    await bob.sync.now()
    expect(bob.mounts()).toEqual({})
    expect(existsSync(join(bob.notes, 'Algebra'))).toBe(false)
  })

  it('starts no sync when the state of a space is only read', async () => {
    const ada = await device('ada')
    const doc = await shared(ada)
    server.docs.get(doc)!.members.clear()
    server.requests.length = 0
    expect(await ada.sync.sharedSpaceInfo('Algebra')).toMatchObject({ shared: true, reason: { kind: 'error' } })
    expect(server.requests.filter(({ line }) => line === 'GET /docs')).toEqual([])
    await ada.sync.sharedSpaceInfo('Algebra', true)
    expect(server.requests.filter(({ line }) => line === 'GET /docs')).not.toEqual([])
  })

  it('makes shared spaces ordinary ones when the server is disconnected and a cloud folder stays', async () => {
    const ada = await device('ada', { ownFolders: true })
    writeFileSync(join(ada.notes, 'Diary.md'), 'mine')
    space(ada, 'Algebra')
    writeFileSync(join(ada.notes, 'Algebra', 'Groups.md'), '# Groups')
    await ada.sync.now()
    const doc = await shared(ada)
    await ada.sync.connect({ target: { kind: 'folder', path: join(dir, 'cloud') }, password: 'a cloud password' })
    expect(ada.mounts()).toEqual({ [doc]: 'Algebra' })
    const status = await ada.sync.disconnect('server')
    expect(status.cloud.target).not.toBeNull()
    expect(ada.mounts()).toEqual({})
    expect(ada.sync.sharedSpaces()).toEqual([])
    expect(readFileSync(join(ada.notes, 'Algebra', 'Groups.md'), 'utf8')).toBe('# Groups')
    expect((await ada.sync.now()).cloud.error).toBeNull()
    expect(ada.mounts()).toEqual({})

    const other = await device('ada', { connected: false, name: 'other', ownFolders: true })
    await other.sync.connect({ target: { kind: 'folder', path: join(dir, 'cloud') }, password: 'a cloud password' })
    expect(readFileSync(join(other.notes, 'Algebra', 'Groups.md'), 'utf8')).toBe('# Groups')
    expect(other.mounts()).toEqual({})
  })

  it('gets back a space that the disconnected server still has, as its owner and as a member', async () => {
    const ada = await device('ada')
    const doc = await shared(ada)
    const bob = await device('bob')
    await bob.sync.sharedSpaceJoin(await linkOf(ada))
    expect(await ada.sync.sharedSpacesLost()).toEqual([])
    for (const one of [ada, bob]) {
      const path = one.mounts()[doc]
      await (one.sync as unknown as { spaces: { endHere(): Promise<void> } }).spaces.endHere()
      expect(one.mounts()).toEqual({})
      expect(await one.sync.sharedSpacesLost()).toEqual([{ doc, name: path, owner: 'ada' }])
      const back = await one.sync.sharedSpaceTakeBack(doc)
      expect(back.doc).toBe(doc)
      expect(one.mounts()).toEqual({ [doc]: back.path })
      expect(await one.sync.sharedSpacesLost()).toEqual([])
    }
    expect(ada.sync.sharedSpaces()).toMatchObject([{ doc, role: 'owner' }])
    expect(bob.sync.sharedSpaces()).toMatchObject([{ doc, role: 'write', owner: 'ada' }])
    expect((await ada.sync.sharedSpaceInfo(ada.mounts()[doc])).canLink).toBe(true)
    await bob.sync.sharedSpaceLeave(bob.mounts()[doc])
    expect(await bob.sync.sharedSpacesLost()).toEqual([])
    await expect(bob.sync.sharedSpaceTakeBack(doc)).rejects.toThrow(/no longer a member/)
  })

  it('knows a deck that is shared on its own', async () => {
    const ada = await device('ada')
    const deck = ada.service.createDeck('Rings', null)
    const alone = ada.service.createDeck('Fields', null)
    await ada.sync.now()
    server.docs.get(docOf(ada, deck.id))!.members.set('bob', { role: 'read', state: 'member', deckName: '' })
    expect(await ada.sync.deckSharedAlone(deck.id)).toBe(true)
    expect(await ada.sync.deckSharedAlone(alone.id)).toBe(false)
    server.docs.get(docOf(ada, alone.id))!.members.set('bob', { role: 'read', state: 'member', deckName: '' })
    expect(await ada.sync.deckSharedAlone(alone.id)).toBe(true)
  })

  it('gives no key to a member the server made up, and shows them as unconfirmed until the words were compared', async () => {
    const ada = await device('ada')
    const doc = await shared(ada)
    const url = await linkOf(ada)
    await (await device('bob')).sync.sharedSpaceJoin(url)
    await (await device('eve')).sync.sharedSpaceJoin(url)
    await device('mallory')
    const bobs = server.docs.get(doc)!.members.get('bob')!.proof
    server.docs.get(doc)!.members.set('mallory', { role: 'write', state: 'member', deckName: '', proof: bobs })
    const holders = (): string[] => server.docs.get(doc)!.keys.flatMap((key) => [...key.wrapped.keys()]).filter((name) => name === 'mallory')
    await ada.sync.now()
    expect((await ada.sync.sharedSpaceInfo('Algebra')).members.map(({ name, unconfirmed }) => [name, unconfirmed ?? false])).toEqual([['ada', false], ['bob', false], ['eve', false], ['mallory', true]])
    expect(holders()).toEqual([])

    await ada.sync.sharedSpaceRemove('Algebra', 'bob')
    const { keys } = server.docs.get(doc)!
    expect([...keys.at(-1)!.wrapped.keys()].sort()).toEqual(['ada', 'eve'])
    server.docs.get(doc)!.members.set('bob', { role: 'write', state: 'member', deckName: '', proof: bobs })
    await ada.sync.now()
    const { members } = await ada.sync.sharedSpaceInfo('Algebra')
    expect(members.filter((member) => member.unconfirmed).map(({ name }) => name).sort()).toEqual(['bob', 'mallory'])
    expect([...keys.at(-1)!.wrapped.keys()].sort()).toEqual(['ada', 'eve'])

    const mallory = members.find(({ name }) => name === 'mallory')!
    const { members: after } = await ada.sync.sharedSpaceVerify('Algebra', 'mallory', true, mallory.fingerprint)
    expect(after.find(({ name }) => name === 'mallory')).toMatchObject({ verified: true })
    expect(after.filter((member) => member.unconfirmed).map(({ name }) => name)).toEqual(['bob'])
    expect([...keys.at(-1)!.wrapped.keys()].sort()).toEqual(['ada', 'eve', 'mallory'])
  })

  it('knows on every device of the owner who came through a link or was added, also after a new key', async () => {
    const ada = await device('ada')
    const doc = await shared(ada)
    await (await device('bob')).sync.sharedSpaceJoin(await linkOf(ada))
    await device('eve')
    await device('zoe')
    for (const name of ['eve', 'zoe']) await ada.sync.sharedSpaceAdd('Algebra', name, 'read', (await ada.sync.sharePerson(name)).fingerprint)
    await ada.sync.sharedSpaceRemove('Algebra', 'zoe')
    const second = await device('ada', { name: 'second', vault: ada.vault })
    second.service.setSetting(SHARED_SPACES_SETTING, { [doc]: 'Algebra' })
    expect((await second.sync.sharedSpaceInfo('Algebra')).members.map(({ name, unconfirmed }) => [name, unconfirmed ?? false])).toEqual([['ada', false], ['bob', false], ['eve', false]])
  })

  it('shows who joined on a server without proofs as unconfirmed, and keeps the ones it added', async () => {
    server.features = server.features.filter((feature) => feature !== MEMBER_PROOF_FEATURE)
    const ada = await device('ada')
    const doc = await shared(ada)
    await (await device('bob')).sync.sharedSpaceJoin(await linkOf(ada))
    await device('eve')
    await device('zoe')
    for (const name of ['eve', 'zoe']) await ada.sync.sharedSpaceAdd('Algebra', name, 'read', (await ada.sync.sharePerson(name)).fingerprint)
    const info = await ada.sync.sharedSpaceInfo('Algebra')
    expect(info.members.filter((member) => member.unconfirmed).map(({ name }) => name)).toEqual(['bob'])
    await ada.sync.sharedSpaceVerify('Algebra', 'bob', true, info.members[1].fingerprint)
    await ada.sync.sharedSpaceRemove('Algebra', 'zoe')
    expect([...server.docs.get(doc)!.keys.at(-1)!.wrapped.keys()].sort()).toEqual(['ada', 'bob', 'eve'])
    expect(server.requests.some(({ line }) => line.endsWith('/proof'))).toBe(false)
  })

  it('writes with no key the server put in, neither for itself nor in a space', async () => {
    const ada = await device('ada')
    const doc = await shared(ada)
    const bob = await device('bob')
    await bob.sync.sharedSpaceJoin(await linkOf(ada))
    const deck = ada.service.createDeck('Rings', null)
    await ada.sync.now()
    const deckDoc = docOf(ada, deck.id)
    const own = ['user/ada', deckDoc].map((id) => [id, newestFirst(id)[0]])
    for (const [id] of own) await inject(id, 'ada')
    ada.service.addCard({ deckId: deck.id, front: 'secret', back: 'x', tags: '' })
    ada.service.setSetting('deckFolders', { [deck.id]: 'Mine' })
    const before = own.map(([id]) => server.docs.get(id)!.updates.length)
    expect((await ada.sync.now()).server.error).toBeNull()
    expect(own.map(([id]) => server.docs.get(id)!.updates.length > before.shift()!)).toEqual([true, true])
    expect(own.map(([id]) => [id, sealedWith(id)])).toEqual(own)

    const [spaceKey] = newestFirst(doc)
    await inject(doc, 'bob')
    const { transport, codec } = sideOf(bob)
    await transport.push(doc, new Uint8Array([1]))
    expect(sealedWith(doc)).toBe(spaceKey)
    expect((await codec.rawKeys(doc)).map(({ id }) => id)).toEqual([spaceKey])
  })

  it('writes into a shared deck with the owner’s new key, and not with one the server put in', async () => {
    const ada = await device('ada')
    const deck = ada.service.createDeck('Rings', null)
    ada.service.addCard({ deckId: deck.id, front: 'a ring', back: 'x', tags: '' })
    const bob = await device('bob')
    await device('eve')
    for (const name of ['bob', 'eve']) await ada.sync.share(deck.id, name, 'write', (await ada.sync.sharePerson(name)).fingerprint)
    const doc = docOf(ada, deck.id)
    const add = async (front: string): Promise<void> => {
      bob.service.addCard({ deckId: bob.store.listDecks().find((one) => one.name === 'Rings')!.id, front, back: 'x', tags: '' })
      expect((await bob.sync.now()).server.error).toBeNull()
    }
    await bob.sync.now()
    const [first] = newestFirst(doc)
    await add('one')
    expect(sealedWith(doc)).toBe(first)
    await ada.sync.unshare(deck.id, 'eve')
    const [second] = newestFirst(doc)
    expect(second).not.toBe(first)
    await add('two')
    expect(sealedWith(doc)).toBe(second)
    await inject(doc, 'bob')
    await add('three')
    expect(sealedWith(doc)).toBe(second)
    await ada.sync.now()
    expect(ada.service.searchCards('', null, 100).map((card) => card.front).sort()).toEqual(['a ring', 'one', 'three', 'two'])
  })

  it('goes on with a deck that was taken over before BrainSpace asked who made its keys', async () => {
    const ada = await device('ada')
    const deck = ada.service.createDeck('Rings', null)
    await ada.sync.now()
    const doc = docOf(ada, deck.id)
    const [{ id, raw }] = await sideOf(ada).codec.rawKeys(doc)
    const { publicKey } = JSON.parse(server.vaults.get('ada')!) as { publicKey: string }
    const { wrapped } = server.docs.get(doc)!.keys[0]
    wrapped.set('ada', Buffer.from(await wrapForUser(publicKey, doc, id, raw)).toString('base64'))
    await ada.sync.stop()
    const stored = ada.service.settings()[SYNC_SETTING] as { server: object }
    ada.service.setSetting(SYNC_SETTING, { ...stored, server: { ...stored.server, keys: undefined, adopting: undefined } })

    const updated = await device('ada', { secrets: ada.secrets })
    updated.service.addCard({ deckId: deck.id, front: 'a ring', back: 'x', tags: '' })
    const before = server.docs.get(doc)!.updates.length
    expect((await updated.sync.now()).server.error).toBeNull()
    expect(server.docs.get(doc)!.updates.length).toBeGreaterThan(before)
    expect(sealedWith(doc)).toBe(id)
    expect(Buffer.from(wrapped.get('ada')!, 'base64').subarray(0, 4).toString()).toBe('BSK1')
  })

  it('takes the new key from the owner on every device of a member, also of one who was invited', async () => {
    const ada = await device('ada')
    const doc = await shared(ada)
    const bob = await device('bob')
    await bob.sync.sharedSpaceJoin(await linkOf(ada))
    const eve = await device('eve')
    await device('zoe')
    for (const name of ['eve', 'zoe']) await ada.sync.sharedSpaceAdd('Algebra', name, 'write', (await ada.sync.sharePerson(name)).fingerprint)
    await eve.sync.acceptServerInvitation('ada', doc)
    const second = await device('bob', { name: 'second', vault: bob.vault })
    second.service.setSetting(SHARED_SPACES_SETTING, { [doc]: 'Algebra' })
    await second.sync.now()
    await ada.sync.sharedSpaceRemove('Algebra', 'zoe')
    const [newest] = newestFirst(doc)
    expect(newestFirst(doc)).toHaveLength(2)
    for (const member of [ada, bob, eve, second]) {
      expect((await member.sync.now()).server.error).toBeNull()
      const { codec } = sideOf(member)
      await codec.reload(doc)
      expect((await codec.rawKeys(doc))[0].id).toBe(newest)
    }
  })

  it('changes what a member may do', async () => {
    const ada = await device('ada')
    await shared(ada)
    const bob = await device('bob')
    await bob.sync.sharedSpaceJoin(await linkOf(ada))
    expect(await ada.sync.sharedSpaceSetRole('Algebra', 'bob', 'read')).toMatchObject({ members: [{ name: 'ada' }, { name: 'bob', role: 'read' }], links: [] })
    await expect(ada.sync.sharedSpaceSetRole('Algebra', 'ada', 'read')).rejects.toThrow(/not a member/)
    await expect(ada.sync.sharedSpaceSetRole('Algebra', 'eve', 'read')).rejects.toThrow(/not a member/)
    await expect(bob.sync.sharedSpaceSetRole('Algebra', 'bob', 'write')).rejects.toThrow(/Only the owner/)
  })

  it('follows a space that is moved, but not into another shared one', async () => {
    const ada = await device('ada')
    const doc = await shared(ada)
    ada.service.checkFolderMove('Algebra', 'Uni')
    ada.service.relocateDeckFolders('Algebra', 'Uni/Algebra')
    expect(ada.mounts()).toEqual({ [doc]: 'Uni/Algebra' })
    ada.service.relocateDeckFolders('Uni', 'School')
    expect(ada.mounts()).toEqual({ [doc]: 'School/Algebra' })
    ada.service.setSetting(SHARED_SPACES_SETTING, { ...ada.mounts(), 's-00000000-2222': 'Physics' })
    expect(() => ada.service.checkFolderMove('School', 'Physics/Sheets')).toThrow(/inside another/)
    ada.service.checkFolderMove('Notes', 'Physics')
  })

  it('leaves a space, and ends it for everyone when its owner leaves', async () => {
    const ada = await device('ada')
    const doc = await shared(ada)
    const url = await linkOf(ada)
    const bob = await device('bob')
    const eve = await device('eve')
    await bob.sync.sharedSpaceJoin(url)
    await eve.sync.sharedSpaceJoin(url)
    server.offline = true
    await expect(bob.sync.sharedSpaceLeave('Algebra')).rejects.toThrow(/reached/)
    expect(bob.mounts()).toEqual({ [doc]: 'Algebra' })
    server.offline = false
    await bob.sync.sharedSpaceLeave('Algebra')
    expect(server.has(doc, 'bob')).toBe(false)
    expect(bob.mounts()).toEqual({})
    expect(bob.sync.sharedSpaces()).toEqual([])
    expect(bob.told.at(-1)).toEqual([])
    await expect(bob.sync.sharedSpaceLeave('Algebra')).rejects.toThrow(/not shared/)
    await ada.sync.sharedSpaceLeave('Algebra')
    expect([...server.docs.get(doc)!.members.keys()]).toEqual(['ada'])
    expect(server.links.size).toBe(0)
    expect(ada.mounts()).toEqual({})
    await expect(bob.sync.sharedSpaceOpenLink(url)).rejects.toThrow(/does not work/)
  })

  it('tells that one is here, not too often, and forgets it after a while', async () => {
    const ada = await device('ada')
    const doc = await shared(ada)
    const here = (): boolean => ada.sync.sharedSpaces()[0].members[0].here
    await ada.sync.sharedSpaceHere('Algebra/Notes')
    await ada.sync.sharedSpaceHere('Algebra')
    expect(server.presence).toEqual([{ user: 'ada', doc }])
    expect(here()).toBe(true)
    expect(ada.told.at(-1)![0].members[0].here).toBe(true)
    now += HERE_FOR_MS / 2
    await ada.sync.sharedSpaceHere('Algebra')
    expect(server.presence).toHaveLength(2)
    now += HERE_FOR_MS
    expect(here()).toBe(false)
    server.offline = true
    await ada.sync.sharedSpaceHere('Algebra')
    await ada.sync.sharedSpaceHere('Nothing')
    expect(here()).toBe(false)
  })

  it('ends spaces from an earlier connection that the server now does not have for this account', async () => {
    const ada = await device('ada', { connected: false })
    ada.service.setSetting(SHARED_SPACES_SETTING, { 's-00000000-1111': 'Old', 's-00000000-2222': 'Still mine' })
    server.create('s-00000000-2222', 'ada')
    const client = new ServerClient({ url: server.url, tokens: { access: 'ada', refresh: 'x' }, onTokens: () => {}, fetch: server.fetch })
    await createVault(serverVault(client), 'a sync password', COST, { keyPair: true })
    Object.assign(ada.sync, { signedIn: { url: server.url, user: 'ada', tokens: { access: 'ada', refresh: 'x' } } })
    await ada.sync.connect({ target: { kind: 'server', url: server.url, user: 'ada' }, password: 'a sync password' })
    expect(ada.mounts()).toEqual({ 's-00000000-2222': 'Still mine' })
    expect(ada.sync.sharedSpaces()).toMatchObject([{ path: 'Still mine', role: 'owner' }])
  })

  it('refuses what a server or a link says when it is not a shared space', async () => {
    const ada = await device('ada')
    const doc = await shared(ada)
    const url = await linkOf(ada)
    const bob = await device('bob')
    const [link] = server.links.values()
    const { data } = link
    link.data = 'A'.repeat(200_000)
    await expect(bob.sync.sharedSpaceJoin(url)).rejects.toThrow(/not a shared space/)
    link.data = Buffer.from(Buffer.from(data, 'base64').map((byte, i) => (i === 30 ? byte ^ 1 : byte))).toString('base64')
    await expect(bob.sync.sharedSpaceJoin(url)).rejects.toThrow(/cannot be opened/)
    link.data = data
    server.docs.set('user', server.docs.get(doc)!)
    link.doc = 'user'
    await expect(bob.sync.sharedSpaceJoin(url)).rejects.toThrow(/not a shared space/)
    expect(bob.mounts()).toEqual({})
  })
})
