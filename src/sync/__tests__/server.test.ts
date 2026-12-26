import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { Store } from '../../main/db'
import { Service } from '../../main/service'
import { createVault, EncryptedCodec, fingerprintWords, readKeyPair, readVerified, recoveryKey, signWithKeyPair, unlockVault, verifiedMessage, verifySignature, writeVerified, type VaultStore } from '../crypto'
import { SyncEngine, unwrapUpdate } from '../engine'
import { acceptInvitation, account, blockUser, blockedUsers, changeAccountPassword, declineInvitation, endSession, identities, invitations, lookUp, members, offerOwnership, ServerClient, serverInfo, serverKeys, ServerTransport, serverUrl, serverVault, sessions, share, SignedOutError, SOCKET_FEATURE, startSignIn, unblockUser, unshare, WriteLimited, type Tokens } from '../server'
import { sha256, type SyncMedia } from '../transport'
import { available, fillInSignIn, startTestServer, type TestServer } from './serverHarness'

const COST = { memory: 64, iterations: 1, parallelism: 1 }
const REDIRECT = 'http://127.0.0.1:1/callback'

let server: TestServer
let url: string
let dir: string
let now: number
let closers: (() => void)[]

/** Signs in as the app does, filling in the server's own form; the device names itself `test <name>`. */
async function signIn(name: string, password: string, device = `test ${name}`): Promise<Tokens> {
  const flow = await startSignIn(url, REDIRECT, fetch, device)
  const back = await fillInSignIn(flow.page, name, password)
  expect(back.searchParams.get('state')).toBe(flow.state)
  return flow.finish(back.searchParams.get('code')!)
}

const listSessions = async (client: ServerClient) => (await sessions(client)) ?? []

interface Device {
  user: string
  store: Store
  service: Service
  engine: SyncEngine
  media: Map<string, Uint8Array>
  client: ServerClient
  codec: EncryptedCodec
  transport: ServerTransport
  vault: Uint8Array
  vaultStore: VaultStore
  sync(): Promise<boolean>
}

/** A device of `user`; the first device of a user sets the sync password, the others open the vault with it. */
async function device(id: string, user: string, password = `password of ${user}`, secret = `sync secret of ${user}`, request: typeof fetch = fetch): Promise<Device> {
  const store = new Store(join(dir, `${id}.db`))
  closers.push(() => store.close())
  const service = new Service(store, () => now)
  const images = new Map<string, Uint8Array>()
  const media: SyncMedia = { has: (n) => images.has(n), read: (n) => images.get(n) ?? null, write: (n, d) => void images.set(n, d) }
  const engine = new SyncEngine({ store, device: id, user, clock: () => now, media })
  const client = new ServerClient({ url, tokens: await signIn(user, password), fetch: request, onTokens: () => {} })
  const vaultStore = serverVault(client)
  const vault = (await vaultStore.read()) ? await unlockVault(vaultStore, secret) : await createVault(vaultStore, secret, COST, { keyPair: true })
  const codec = new EncryptedCodec(serverKeys(client, user), vault, await readKeyPair(vaultStore, vault))
  const transport = new ServerTransport(client, codec, null, request === fetch ? [] : (await serverInfo(url)).features)
  return { user, store, service, engine, media: images, client, codec, transport, vault, vaultStore, sync: async () => (await engine.sync(transport)).changed }
}

const settle = async (...devices: Device[]): Promise<void> => {
  for (let round = 0; round < 3; round++) for (const d of devices) await d.sync()
}
/** The cards' fronts, of all decks or of one. */
const fronts = (d: Device, deck?: string): string[] =>
  d.service.searchCards('', deck ? deckId(d, deck) : null, 1000).map((c) => c.front).sort()
const names = (d: Device): string[] => d.service.decks().map((deck) => deck.path)
const deckId = (d: Device, path: string): number => d.service.decks().find((deck) => deck.path === path)!.id
const cardId = (d: Device, front: string): number => d.service.searchCards(front, null, 10).find((c) => c.front === front)!.id

/** Watches a transport's events until the test ends; `open` settles once the stream is connected. */
function listen(transport: ServerTransport): { open: Promise<void>; next(kind: string): Promise<string> } {
  const waiting: { kind: string; resolve: (data: string) => void }[] = []
  let opened = (): void => {}
  const open = new Promise<void>((resolve) => (opened = resolve))
  const stop = transport.watch((kind, data) => {
    if (kind === 'open') opened()
    for (const w of waiting.filter((w) => w.kind === kind)) {
      waiting.splice(waiting.indexOf(w), 1)
      w.resolve(data ?? '')
    }
  })
  closers.push(stop)
  return { open, next: (kind) => new Promise((resolve) => waiting.push({ kind, resolve })) }
}

/** The raw event stream of a user, connected when this resolves; `close` ends it and gives what arrived. */
async function rawEvents(client: ServerClient): Promise<{ until(text: string): Promise<void>; close(): Promise<string> }> {
  const stop = new AbortController()
  closers.push(() => stop.abort())
  const ticket = (await client.json<{ ticket: string }>('POST', '/events/ticket'))!.ticket
  const response = await client.call('GET', `/events?ticket=${encodeURIComponent(ticket)}`, { signal: stop.signal, noAuth: true })
  if (!response.ok) throw new Error(`The event stream answered ${response.status} instead of streaming.`)
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let text = ''
  const waiting: { text: string; resolve: () => void }[] = []
  const reading = (async () => {
    try {
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
        text += decoder.decode(chunk.value as Uint8Array, { stream: true })
        for (const w of waiting.filter((w) => text.includes(w.text))) w.resolve()
      }
    } catch {
      // aborted
    }
  })()
  return {
    until: (wanted) => (text.includes(wanted) ? Promise.resolve() : new Promise((resolve) => waiting.push({ text: wanted, resolve }))),
    close: async () => {
      // what the server sent right after the member's stream got it has arrived here too by now
      await new Promise((resolve) => setTimeout(resolve, 300))
      stop.abort()
      await reading
      return text
    }
  }
}

describe.skipIf(!available)('BrainSpace\'s sync server', () => {
  beforeAll(async () => {
    server = await startTestServer(['ada', 'bob', 'eve', 'zoe'])
    url = server.url
  }, 180_000)
  afterAll(async () => {
    await server?.stop()
  })
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'brainspace-server-devices-'))
    now = new Date(2026, 2, 10, 12).getTime()
    closers = []
  })
  afterEach(() => {
    for (const close of closers) close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('tells how one signs in, and refuses addresses that are not a sync server', async () => {
    expect(await serverInfo(url)).toEqual({ url, local: true, registration: false, registrationMode: 'closed', providers: [], features: expect.arrayContaining(['share']) as string[] })
    await expect(serverInfo('http://127.0.0.1:1')).rejects.toThrow(/cannot be reached/)
    expect(serverUrl('sync.example.org/')).toBe('https://sync.example.org')
    expect(() => serverUrl('http://sync.example.org')).toThrow(/https/)
    await expect(signIn('ada', 'wrong')).rejects.toThrow()
  })

  it('syncs a user\'s devices, and the server holds nothing readable', async () => {
    const a = await device('a1', 'ada')
    const deck = a.service.createDeck('Tagebuch')
    const image = new TextEncoder().encode('PRETEND-THIS-IS-A-SECRET-PNG')
    a.media.set('secret.png', image)
    a.service.addCard({ deckId: deck.id, front: 'Geheimnis <img src="secret.png">', back: 'niemandem sagen', tags: 'vertraulich' })
    now += 60_000
    a.service.answer(cardId(a, 'Geheimnis <img src="secret.png">'), 3)
    await a.sync()

    const b = await device('a2', 'ada')
    expect(await b.sync()).toBe(true)
    expect(names(b)).toContain('Tagebuch')
    expect(fronts(b)).toEqual(['Geheimnis <img src="secret.png">'])
    expect(b.media.get('secret.png')).toEqual(image)
    expect(b.service.searchCards('Geheimnis', null, 1)[0].reps).toBe(1)

    b.service.addCard({ deckId: deckId(b, 'Tagebuch'), front: 'zurück', back: 'x', tags: '' })
    await settle(b, a)
    expect(fronts(a)).toEqual(['Geheimnis <img src="secret.png">', 'zurück'])
    expect(await account(a.client)).toMatchObject({ name: 'ada' })
    expect((await account(a.client)).usedBytes).toBeGreaterThan(0)

    // everything the server keeps: its database and the image files
    const files = (folder: string): Buffer[] => readdirSync(folder, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(folder, e.name)) : [readFileSync(join(folder, e.name))]))
    const stored = files(server.data)
    expect(stored.length).toBeGreaterThan(1)
    for (const data of stored) for (const secret of ['Geheimnis', 'niemandem', 'Tagebuch', 'vertraulich', 'secret.png', 'PRETEND-THIS', 'sync secret']) expect(data.includes(secret), secret).toBe(false)

    // another user has none of it
    const stranger = await device('e1', 'eve')
    await stranger.sync()
    expect(fronts(stranger)).toEqual([])
  })

  it('opens the vault with the sync password or the recovery key only, and renews its tokens', async () => {
    const a = await device('b1', 'bob')
    const store = serverVault(a.client)
    const vault = await unlockVault(store, 'sync secret of bob')
    expect(await unlockVault(serverVault(a.client), recoveryKey(vault))).toEqual(vault)
    await expect(unlockVault(serverVault(a.client), 'the password of the account')).rejects.toThrow(/Wrong sync password/)
    expect((await readKeyPair(store, vault))?.publicKey).toBe((await lookUp(a.client, 'bob')).publicKey)

    // an access token that has run out is renewed with the refresh token
    const tokens = await signIn('bob', 'password of bob')
    // the sign-in named the device, and a renewal renames it again
    const before = await listSessions(new ServerClient({ url, tokens, onTokens: () => {} }))
    expect(before.find((s) => s.current)?.name).toBe('test bob')
    const renewed: Tokens[] = []
    const client = new ServerClient({ url, tokens: { access: 'run-out', refresh: tokens.refresh }, deviceName: 'renamed device', onTokens: (t) => renewed.push(t) })
    expect((await account(client)).name).toBe('bob')
    expect(renewed).toHaveLength(1)
    expect((await listSessions(client)).find((s) => s.current)?.name).toBe('renamed device')
    // another client of this app with the old tokens takes the renewed ones instead of spending the refresh token again
    const kept: Tokens[] = []
    const retry = new ServerClient({ url, tokens: { access: 'run-out', refresh: tokens.refresh }, onTokens: (t) => kept.push(t) })
    expect((await account(retry)).name).toBe('bob')
    expect(kept).toEqual(renewed)
    expect((await account(new ServerClient({ url, tokens: renewed[0], onTokens: () => {} }))).name).toBe('bob')
    // on the server, the same refresh token works once more, for an answer that got lost; any further use is someone
    // with a copy, and the sign-in ends
    const reuse = (): Promise<number> =>
      fetch(`${url}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: 'brainspace', grant_type: 'refresh_token', refresh_token: tokens.refresh }).toString() }).then((r) => r.status)
    expect(await reuse()).toBe(200)
    expect(await reuse()).toBe(400)
    await expect(account(new ServerClient({ url, tokens: renewed[0], onTokens: () => {} }))).rejects.toBeInstanceOf(SignedOutError)
  })

  it('shares a deck: read only, then for writing, and ends it with a new key', async () => {
    const ada = await device('s-ada', 'ada')
    const bob = await device('s-bob', 'bob')
    const eve = await device('s-eve', 'eve')
    await settle(ada, bob, eve)
    const deck = ada.service.createDeck('Shared biology')
    ada.media.set('cell.png', new Uint8Array([1, 2, 3]))
    ada.service.addCard({ deckId: deck.id, front: 'DNA <img src="cell.png">', back: 'genome', tags: '' })
    now += 60_000
    ada.service.answer(cardId(ada, 'DNA <img src="cell.png">'), 4)
    await ada.sync()
    const doc = ada.engine.deckDoc(deck.id)!
    expect(ada.engine.deckDoc(deckId(ada, 'Default'))).not.toBe(doc)

    // nothing yet
    await bob.sync()
    expect(names(bob)).not.toContain('Shared biology')
    await expect(share(ada.client, ada.codec, doc, 'nobody', 'read')).rejects.toThrow(/no user "nobody"/)
    expect((await lookUp(ada.client, 'bob')).fingerprint).toMatch(/^([0-9A-F]{4}-){7}[0-9A-F]{4}$/)

    // read only: bob gets the deck and its image, with his own progress; what he changes stays with him
    await share(ada.client, ada.codec, doc, 'bob', 'read')
    expect(await members(ada.client, doc)).toEqual([{ name: 'ada', role: 'owner', state: 'member' }, { name: 'bob', role: 'read', state: 'member' }])
    expect(await bob.sync()).toBe(true)
    expect(names(bob)).toContain('Shared biology')
    expect(bob.media.get('cell.png')).toEqual(new Uint8Array([1, 2, 3]))
    expect(bob.service.searchCards('DNA', null, 1)[0]).toMatchObject({ kind: 'new', reps: 0 })
    expect(bob.transport.role(doc)).toBe('read')
    now += 60_000
    bob.service.answer(cardId(bob, 'DNA <img src="cell.png">'), 1)
    bob.service.addCard({ deckId: deckId(bob, 'Shared biology'), front: 'only at bob', back: 'x', tags: '' })
    await settle(bob, ada)
    expect(fronts(ada, 'Shared biology')).toEqual(['DNA <img src="cell.png">'])
    expect(ada.service.searchCards('DNA', null, 1)[0]).toMatchObject({ kind: 'review', reps: 1 })
    expect(bob.service.searchCards('DNA', null, 1)[0]).toMatchObject({ kind: 'learning', reps: 1 })
    // eve, who it is not shared with, has nothing
    await eve.sync()
    expect(names(eve)).not.toContain('Shared biology')

    // for writing: bob's cards reach ada, and ada's reach bob
    await share(ada.client, ada.codec, doc, 'bob', 'write')
    await bob.sync()
    bob.service.addCard({ deckId: deckId(bob, 'Shared biology'), front: 'from bob', back: 'y', tags: '' })
    ada.service.addCard({ deckId: deck.id, front: 'from ada', back: 'z', tags: '' })
    await settle(bob, ada)
    // with it comes what bob had changed while he could only read
    expect(fronts(ada, 'Shared biology')).toEqual(['DNA <img src="cell.png">', 'from ada', 'from bob', 'only at bob'])
    expect(fronts(bob, 'Shared biology')).toContain('from ada')

    // ended: bob keeps what he has and gets nothing new, and cannot open what is written from now on
    await unshare(ada.client, ada.codec, 'ada', doc, 'bob')
    expect(await members(ada.client, doc)).toEqual([{ name: 'ada', role: 'owner', state: 'member' }])
    ada.service.addCard({ deckId: deck.id, front: 'after bob left', back: 'secret', tags: '' })
    await ada.sync()
    await ada.transport.snapshot(doc, ada.engine.state(doc)!)
    const before = fronts(bob, 'Shared biology')
    await bob.sync()
    expect(fronts(bob, 'Shared biology')).toEqual(before)
    expect(fronts(bob, 'Shared biology')).not.toContain('after bob left')
    // the deck got a new key id for the members that stay
    expect(((await ada.client.json<{ id: string }[]>('GET', `/docs/${doc}/keys`)) ?? []).length).toBe(2)
    // every stored ciphertext from now on — updates and the snapshot that replaces them — is sealed with the new key:
    // bob, with the old one, cannot open any of them
    const raw = await ada.client.call('GET', `/docs/${doc}/updates?after=0`)
    const blob = new Uint8Array(await raw.arrayBuffer())
    for (let at = 0; at < blob.length; ) {
      const size = new DataView(blob.buffer).getUint32(at + 8)
      expect(await bob.codec.open(doc, 'update', blob.subarray(at + 12, at + 12 + size))).toBeNull()
      at += 12 + size
    }
    // what bob has is his own copy now, also on his other devices
    await bob.sync()
    const bobs = await device('s-bob-2', 'bob')
    await bobs.sync()
    expect(fronts(bobs, 'Shared biology')).toEqual(before)
    expect(bobs.media.get('cell.png')).toEqual(new Uint8Array([1, 2, 3]))
    expect(await members(bob.client, doc)).toEqual([{ name: 'bob', role: 'owner', state: 'member' }])
    // a new device of ada still reads everything, under the new key
    const again = await device('s-ada-2', 'ada')
    await again.sync()
    expect(fronts(again, 'Shared biology')).toEqual(fronts(ada, 'Shared biology'))
  })

  it('lists how the account signs in, and changes its password (the other sign-ins end)', async () => {
    const changer = await signIn('ada', 'password of ada', 'the changer')
    const other = await signIn('ada', 'password of ada', 'the other device')
    const client = new ServerClient({ url, tokens: changer, onTokens: () => {} })
    expect(await identities(client)).toEqual({ password: true, identities: [] })
    await expect(changeAccountPassword(client, 'wrong current password', 'a new long password')).rejects.toThrow(/current password is wrong/)
    await changeAccountPassword(client, 'password of ada', 'a new long password')
    // the other sign-in of the account ended; the one that changed the password stays
    await expect(account(new ServerClient({ url, tokens: { access: 'run-out', refresh: other.refresh }, onTokens: () => {} }))).rejects.toBeInstanceOf(SignedOutError)
    expect((await account(new ServerClient({ url, tokens: { access: 'run-out', refresh: changer.refresh }, onTokens: () => {} }))).name).toBe('ada')
    // the new password signs in
    const again = await signIn('ada', 'a new long password', 'after the change')
    expect((await account(new ServerClient({ url, tokens: again, onTokens: () => {} }))).name).toBe('ada')
    await changeAccountPassword(new ServerClient({ url, tokens: again, onTokens: () => {} }), 'a new long password', 'password of ada')
  })

  it('lists the account’s sign-ins and ends one of them', async () => {
    const first = await signIn('eve', 'password of eve', 'first of this test')
    await signIn('eve', 'password of eve', 'second of this test')
    const client = new ServerClient({ url, tokens: await signIn('eve', 'password of eve', 'third of this test'), onTokens: () => {} })
    const list = await listSessions(client)
    expect(list.find((s) => s.current)?.name).toBe('third of this test')
    const other = list.find((s) => s.name === 'first of this test')!
    expect(other.current).toBe(false)
    await endSession(client, other.id)
    expect((await listSessions(client)).some((s) => s.id === other.id)).toBe(false)
    // the ended sign-in's tokens no longer work
    await expect(account(new ServerClient({ url, tokens: first, onTokens: () => {} }))).rejects.toBeInstanceOf(SignedOutError)
  })

  it('invites another user: they get nothing until they accept, then the deck; they can decline or be blocked', async () => {
    const ada = await device('i-ada', 'ada')
    const bob = await device('i-bob', 'bob')
    await settle(ada, bob)
    const deck = ada.service.createDeck('Invited')
    ada.service.addCard({ deckId: deck.id, front: 'secret card', back: 'x', tags: '' })
    await ada.sync()
    const doc = ada.engine.deckDoc(deck.id)!

    // shared as an invitation, with the deck's name wrapped for bob: bob is invited, but gets neither updates nor keys
    await share(ada.client, ada.codec, doc, 'bob', 'write', undefined, true, 'Invited')
    expect(await members(ada.client, doc)).toEqual([
      { name: 'ada', role: 'owner', state: 'member' },
      { name: 'bob', role: 'write', state: 'invited' }
    ])
    const invite = await invitations(bob.client)
    expect(invite.length).toBe(1)
    expect(invite[0].doc).toBe(doc)
    expect(invite[0].owner).toBe('ada')
    expect(invite[0].role).toBe('write')
    expect(typeof invite[0].invitedAt).toBe('number')
    // the invitation carries the deck's name, wrapped for bob's key: only his codec opens it
    expect(invite[0].deckName).not.toBe('')
    expect(await bob.codec.openName(doc, Uint8Array.from(Buffer.from(invite[0].deckName, 'base64')))).toBe('Invited')
    await bob.sync()
    expect(names(bob)).not.toContain('Invited')
    const raw = await ada.client.call('GET', `/docs/${doc}/updates?after=0`)
    expect(raw.status).toBe(200)
    const blob = new Uint8Array(await raw.arrayBuffer())
    // bob cannot open the update: he has no key for the document
    expect(await bob.codec.open(doc, 'update', blob.subarray(12, 12 + new DataView(blob.buffer).getUint32(8)))).toBeNull()

    // accepting gives him the deck at the next sync
    await acceptInvitation(bob.client, 'ada', doc)
    expect(await invitations(bob.client)).toEqual([])
    await bob.sync()
    expect(fronts(bob, 'Invited')).toEqual(['secret card'])
    expect(await members(ada.client, doc)).toContainEqual({ name: 'bob', role: 'write', state: 'member' })

    // a declined invitation gives nothing either
    const second = ada.service.createDeck('Declined')
    ada.service.addCard({ deckId: second.id, front: 'no', back: 'x', tags: '' })
    await ada.sync()
    const doc2 = ada.engine.deckDoc(second.id)!
    await share(ada.client, ada.codec, doc2, 'bob', 'read', undefined, true)
    await declineInvitation(bob.client, 'ada', doc2)
    await bob.sync()
    expect(names(bob)).not.toContain('Declined')

    // the one who is blocked gets the same answer as for an unknown name when they look up or invite the blocker,
    // and their open invitations to the blocker are removed
    const eve = await device('i-eve', 'eve')
    const eves = eve.service.createDeck('Eves own')
    await eve.sync()
    const docEve = eve.engine.deckDoc(eves.id)!
    await share(eve.client, eve.codec, docEve, 'bob', 'read', undefined, true)
    expect((await invitations(bob.client)).map((i) => i.owner)).toEqual(['eve'])
    await blockUser(bob.client, 'eve')
    expect(await blockedUsers(bob.client)).toEqual(['eve'])
    expect(await invitations(bob.client)).toEqual([])
    await expect(lookUp(eve.client, 'bob')).rejects.toThrow(/no user "bob"/)
    await expect(share(eve.client, eve.codec, docEve, 'bob', 'read', undefined, true)).rejects.toThrow(/no user "bob"/)
    await unblockUser(bob.client, 'eve')
    expect(await blockedUsers(bob.client)).toEqual([])
    expect((await lookUp(eve.client, 'bob')).name).toBe('bob')
  })

  it('marks a member as verified: the key as words, the record signed with the owner’s key and kept encrypted in the vault', async () => {
    const ada = await device('v-ada', 'ada')
    const bob = await device('v-bob', 'bob')
    await settle(ada, bob)
    const deck = ada.service.createDeck('Verified')
    await ada.sync()
    const doc = ada.engine.deckDoc(deck.id)!
    await share(ada.client, ada.codec, doc, 'bob', 'write')

    // a key as words: stable, eleven of them, different per key
    const bobUser = await lookUp(ada.client, 'bob')
    const pair = (await readKeyPair(ada.vaultStore, ada.vault))!
    const words = await fingerprintWords(bobUser.publicKey)
    expect(words.split(' ')).toHaveLength(11)
    expect(await fingerprintWords(bobUser.publicKey)).toBe(words)
    expect(await fingerprintWords(pair.publicKey)).not.toBe(words)

    // the owner marks bob as verified: the record is signed with the owner's key, stored encrypted in the vault
    expect(bobUser.keyVersion).toBe(1)
    const message = verifiedMessage('bob', bobUser.publicKey, bobUser.keyVersion ?? 0)
    const signature = await signWithKeyPair(ada.vaultStore, ada.vault, message)
    expect(await verifySignature(pair.publicKey, message, signature)).toBe(true)
    expect(await verifySignature(pair.publicKey, `${message}x`, signature)).toBe(false)
    const record = { publicKey: bobUser.publicKey, keyVersion: bobUser.keyVersion ?? 0, signature }
    await writeVerified(ada.vaultStore, ada.vault, (records) => ({ ...records, bob: record }))
    expect(await readVerified(ada.vaultStore, ada.vault)).toEqual({ bob: record })

    // the server holds the record only encrypted, and another device of the owner reads it
    const raw = await ada.client.call('GET', '/keys')
    const body = new TextDecoder().decode(new Uint8Array(await raw.arrayBuffer()))
    expect(body).not.toContain('bob')
    expect(body).not.toContain(bobUser.publicKey)
    const ada2 = await device('v-ada2', 'ada')
    expect(await readVerified(ada2.vaultStore, ada2.vault)).toEqual({ bob: record })

    // another key or key version is not covered by the signature any more, so the app can tell the change
    const other = await lookUp(ada.client, 'ada')
    expect(await verifySignature(pair.publicKey, verifiedMessage('bob', other.publicKey, 2), signature)).toBe(false)
  })

  it('notes the author inside the encrypted update, records a card’s versions, and still reads updates without one', async () => {
    const ada = await device('h-ada', 'ada')
    const bob = await device('h-bob', 'bob')
    await settle(ada, bob)
    const deck = ada.service.createDeck('Authors')
    ada.service.addCard({ deckId: deck.id, front: 'one', back: '1', tags: '' })
    await ada.sync()
    const doc = ada.engine.deckDoc(deck.id)!
    await share(ada.client, ada.codec, doc, 'bob', 'write')
    await bob.sync()

    // bob edits the card: the update carries him as its author, and the version is recorded on both devices
    const bobCard = cardId(bob, 'one')
    now += 60_000
    bob.service.updateCard(bobCard, { deckId: deckId(bob, 'Authors'), front: 'one, edited by bob', back: '1', tags: 'bob' })
    await settle(bob, ada)
    expect(fronts(ada, 'Authors')).toEqual(['one, edited by bob'])
    const cardUid = bob.store.cardUid(bobCard)!
    const versionsAda = ada.engine.versionsOf(cardUid)
    expect(versionsAda.at(-1)).toMatchObject({ by: 'bob@h-bob', front: 'one, edited by bob', back: '1', tags: 'bob' })
    expect(versionsAda.at(-1)!.at).toBe(now)
    expect(bob.engine.versionsOf(cardUid).at(-1)).toMatchObject({ by: 'bob@h-bob', front: 'one, edited by bob' })
    // the author is inside the encrypted blob: the stored update opens to an envelope, not a plain Yjs update
    const raw = await ada.client.call('GET', `/docs/${doc}/updates?after=0`)
    const blob = new Uint8Array(await raw.arrayBuffer())
    const authors: { u: string; d: string }[] = []
    for (let at = 0; at < blob.length; ) {
      const size = new DataView(blob.buffer).getUint32(at + 8)
      const opened = await ada.codec.open(doc, 'update', blob.subarray(at + 12, at + 12 + size))
      expect(new TextDecoder().decode(opened!.subarray(0, 4))).toBe('BSU1')
      authors.push(JSON.parse(new TextDecoder().decode(opened!.subarray(4))) as { u: string; d: string })
      at += 12 + size
    }
    expect(authors).toContainEqual({ u: 'bob', d: 'h-bob', t: now, x: expect.any(String) as string })

    // an update from before authors were noted (a plain Yjs update, no envelope) is still read
    const old = new Y.Doc()
    old.getMap('cards').set('legacy-uid', new Y.Map([['front', 'from before'], ['back', '0'], ['tags', ''], ['deck', ''], ['variants', null], ['createdAt', now]]))
    await bob.transport.push(doc, Y.encodeStateAsUpdate(old))
    await ada.sync()
    expect(ada.engine.versionsOf('legacy-uid').at(-1)).toMatchObject({ front: 'from before', back: '0' })
  })

  it('checks an image’s hash after decrypting: forged bytes are discarded, the own copy goes under a new id', async () => {
    const ada = await device('g-ada', 'ada')
    const bob = await device('g-bob', 'bob')
    await settle(ada, bob)
    const deck = ada.service.createDeck('Forged')
    const image = new Uint8Array([1, 2, 3, 4])
    ada.media.set('pic.png', image)
    ada.service.addCard({ deckId: deck.id, front: 'pic <img src="pic.png">', back: 'x', tags: '' })
    const doc = ada.engine.deckDoc(deck.id)!
    const hash = await sha256(image)
    // shared before anything was synced: bob gets the document's key and may write
    await share(ada.client, ada.codec, doc, 'bob', 'write')
    // bob stores other bytes under the image's id before the real image arrives (the server cannot check an id against the bytes)
    const [id] = await bob.codec.mediaIds(doc, hash)
    const forged = await bob.codec.seal(doc, 'media', new Uint8Array([9, 9, 9]))
    await bob.client.call('PUT', `/docs/${doc}/media/${id}`, { body: forged })
    await ada.sync()
    // the server keeps what is under an id, so the real image did not get in under it; a device that fetches checks the
    // hash after decrypting and discards the forged bytes
    const eve = await device('g-eve', 'eve')
    await share(ada.client, ada.codec, doc, 'eve', 'read')
    await eve.sync()
    expect(await eve.transport.getMedia(doc, hash)).toBeNull()
    expect(eve.transport.corrupt(doc, hash)).toBe(true)
    expect(eve.media.get('pic.png')).toBeUndefined()

    // ada, which has the image, saw the forged bytes too, and uploads it under a new id (a new document key gives one)
    expect(await ada.transport.getMedia(doc, hash)).toBeNull()
    // with the forged id as the only one, an upload cannot repair it: the image stays marked
    await ada.transport.putMedia(doc, hash, image)
    expect(ada.transport.corrupt(doc, hash)).toBe(true)
    await unshare(ada.client, ada.codec, 'ada', doc, 'bob')
    const ids = await ada.codec.mediaIds(doc, hash)
    expect(ids).toHaveLength(2)
    // the new key's id is first: the forged one is not used again
    expect(ids[0]).not.toBe(id)
    // a change goes out under the new key, so the others learn it, and the image with it under the new id
    ada.service.addCard({ deckId: deck.id, front: 'after the rotation', back: 'x', tags: '' })
    await ada.sync()
    await eve.sync()
    await eve.sync()
    expect(eve.media.get('pic.png')).toEqual(image)
  })

  it('tells a listening device at once that something changed', async () => {
    const a = await device('w1', 'eve')
    const b = await device('w2', 'eve')
    await settle(a, b)
    const events = listen(b.transport)
    await events.open
    const arrived = events.next('doc')
    a.service.addCard({ deckId: a.service.decks()[0].id, front: 'live', back: 'x', tags: '' })
    await a.sync()
    await arrived
    await b.sync()
    expect(fronts(b)).toContain('live')
  })

  it('keeps learning progress out of shared decks: it goes only to the user’s own document', async () => {
    const ada = await device('l-ada', 'ada')
    const bob = await device('l-bob', 'bob')
    const eve = await device('l-eve', 'eve')
    await settle(ada, bob, eve)
    const deck = ada.service.createDeck('Progress')
    ada.service.addCard({ deckId: deck.id, front: 'q', back: 'a', tags: '' })
    now += 60_000
    ada.service.answer(cardId(ada, 'q'), 3)
    await ada.sync()
    const doc = ada.engine.deckDoc(deck.id)!
    await share(ada.client, ada.codec, doc, 'bob', 'write')
    await bob.sync()
    now += 60_000
    bob.service.answer(cardId(bob, 'q'), 4)
    await settle(bob, ada)
    // each keeps their own progress
    expect(ada.service.searchCards('q', null, 1)[0].reps).toBe(1)
    expect(bob.service.searchCards('q', null, 1)[0].reps).toBe(1)

    // what the server stores for the deck decrypts to decks, cards and their versions — no progress, no reviews
    const raw = await ada.client.call('GET', `/docs/${doc}/updates?after=0`)
    const blob = new Uint8Array(await raw.arrayBuffer())
    const there = new Y.Doc()
    for (let at = 0; at < blob.length; ) {
      const size = new DataView(blob.buffer).getUint32(at + 8)
      const opened = await bob.codec.open(doc, 'update', blob.subarray(at + 12, at + 12 + size))
      if (opened) Y.applyUpdate(there, unwrapUpdate(opened).update)
      at += 12 + size
    }
    expect(there.getMap('decks').size).toBeGreaterThan(0)
    expect(there.getMap('cards').size).toBeGreaterThan(0)
    expect(there.getMap('progress').size).toBe(0)
    expect(there.getMap('reviews').size).toBe(0)

    // the progress lives in the user's own document, which the server keeps per user; a non-member sees neither
    const bobsDocs = ((await bob.client.json<{ id: string }[]>('GET', '/docs')) ?? []).map((d) => d.id)
    expect(bobsDocs).toContain('user')
    expect(bobsDocs).toContain(doc)
    expect(((await eve.client.json<{ id: string }[]>('GET', '/docs')) ?? []).map((d) => d.id)).not.toContain(doc)
    expect((await members(ada.client, doc)).map((m) => m.name).sort()).toEqual(['ada', 'bob'])
  })

  it('respects the write limit (429 with Retry-After), sets a broken update aside by its number, and lets the owner delete it', async () => {
    // a server that lets a member write twice a minute into a deck of another user
    const limited = await startTestServer(['ada', 'bob'], { MEMBER_WRITES_PER_MINUTE: '2' })
    const outer = url
    url = limited.url
    try {
      const ada = await device('w-ada', 'ada')
      const bob = await device('w-bob', 'bob')
      await settle(ada, bob)
      const deck = ada.service.createDeck('Limited')
      ada.service.addCard({ deckId: deck.id, front: 'q', back: 'a', tags: '' })
      await ada.sync()
      const doc = ada.engine.deckDoc(deck.id)!
      await share(ada.client, ada.codec, doc, 'bob', 'write')
      await bob.sync()
      const seqsOf = async (): Promise<number[]> => {
        const raw = await ada.client.call('GET', `/docs/${doc}/updates?after=0`)
        const data = new Uint8Array(await raw.arrayBuffer())
        const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
        const out: number[] = []
        for (let at = 0; at + 12 <= data.length; ) {
          out.push(Number(view.getBigUint64(at)))
          at += 12 + view.getUint32(at + 8)
        }
        return out
      }

      // bob's third write within the minute is refused, with the seconds to wait
      const change = (n: number): Uint8Array => {
        const d = new Y.Doc()
        d.getMap('n').set('x', n)
        return Y.encodeStateAsUpdate(d)
      }
      await bob.transport.push(doc, change(1))
      await bob.transport.push(doc, change(2))
      const refused = await bob.transport.push(doc, change(3)).catch((e: unknown) => e)
      expect(refused).toBeInstanceOf(WriteLimited)
      expect((refused as WriteLimited).retryAfter).toBeGreaterThan(0)

      // the engine waits the limit out instead of failing the sync: the change stays pending, not lost
      const before = await seqsOf()
      bob.service.addCard({ deckId: deckId(bob, 'Limited'), front: 'while limited', back: 'x', tags: '' })
      await expect(bob.sync()).resolves.toBeDefined()
      expect(await seqsOf()).toEqual(before)

      // a broken update (well encrypted, no Yjs update inside) is set aside where it fails, named by its number
      await ada.client.call('POST', `/docs/${doc}/updates`, { body: await bob.codec.seal(doc, 'update', new Uint8Array([1, 2, 3])) })
      const broken = (await seqsOf()).at(-1)!
      await bob.sync()
      expect(bob.engine.skipped().some((line) => line.includes(`#${broken}`))).toBe(true)

      // a member may not delete it, and it stays; the owner deletes it by its number, and the server no longer hands it out
      await expect(bob.transport.deleteUpdate(doc, broken)).rejects.toThrow()
      expect(await seqsOf()).toContain(broken)
      await ada.transport.deleteUpdate(doc, broken)
      expect(await seqsOf()).not.toContain(broken)
    } finally {
      url = outer
      await limited.stop()
    }
  })

  it('sends X-Seq with a snapshot: accepted when it covers what was read, refused (409) when it would replace unread updates', async () => {
    const ada = await device('x-ada', 'ada')
    const bob = await device('x-bob', 'bob')
    await settle(ada, bob)
    const deck = ada.service.createDeck('Snap')
    ada.service.addCard({ deckId: deck.id, front: 'x', back: 'y', tags: '' })
    await ada.sync()
    const doc = ada.engine.deckDoc(deck.id)!
    await share(ada.client, ada.codec, doc, 'bob', 'write')
    await bob.sync()
    bob.service.addCard({ deckId: deckId(bob, 'Snap'), front: 'from bob', back: 'z', tags: '' })
    await bob.sync()
    await ada.sync()
    const seqsOf = async (): Promise<number[]> => {
      const raw = await ada.client.call('GET', `/docs/${doc}/updates?after=0`)
      const data = new Uint8Array(await raw.arrayBuffer())
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
      const out: number[] = []
      for (let at = 0; at + 12 <= data.length; ) {
        out.push(Number(view.getBigUint64(at)))
        at += 12 + view.getUint32(at + 8)
      }
      return out
    }
    const last = (await seqsOf()).at(-1)!

    // the snapshot with X-Seq = the last update read is accepted, and replaces the updates by one
    await ada.transport.snapshot(doc, ada.engine.state(doc)!)
    expect(await seqsOf()).toEqual([last])

    // one that would replace an update the app has not read is refused
    const response = await ada.client.call('PUT', `/docs/${doc}/snapshot?upto=${last}`, {
      body: await ada.codec.seal(doc, 'update', ada.engine.state(doc)!),
      headers: { 'X-Seq': '1' }
    })
    expect(response.status).toBe(409)
  })

  it('offers the deck to a member: they accept as owner under invitations, and the old owner becomes a member with write', async () => {
    const ada = await device('o-ada', 'ada')
    const bob = await device('o-bob', 'bob')
    const eve = await device('o-eve', 'eve')
    const zoe = await device('o-zoe', 'zoe')
    await settle(ada, bob, eve, zoe)
    const deck = ada.service.createDeck('Handover')
    ada.service.addCard({ deckId: deck.id, front: 'q', back: 'a', tags: '' })
    await ada.sync()
    const doc = ada.engine.deckDoc(deck.id)!
    await share(ada.client, ada.codec, doc, 'bob', 'write')
    await share(ada.client, ada.codec, doc, 'eve', 'read')
    await bob.sync()

    // only a member who can edit can take over; a user without sync cannot
    await expect(offerOwnership(ada.client, doc, 'eve')).rejects.toThrow(/must be a member who can edit/)
    await expect(offerOwnership(ada.client, doc, 'zoe')).rejects.toThrow(/no user "zoe"/)

    await offerOwnership(ada.client, doc, 'bob', 'Handover')
    const invites = await invitations(bob.client)
    expect(invites.length).toBe(1)
    expect(invites[0].doc).toBe(doc)
    expect(invites[0].owner).toBe('ada')
    expect(invites[0].role).toBe('owner')
    // the offer names the deck, wrapped for bob
    expect(await bob.codec.openName(doc, Uint8Array.from(Buffer.from(invites[0].deckName, 'base64')))).toBe('Handover')
    // until bob accepts, ada is still the owner
    expect((await members(ada.client, doc)).find((m) => m.name === 'ada')?.role).toBe('owner')

    await acceptInvitation(bob.client, 'ada', doc)
    await bob.sync()
    const list = await members(ada.client, doc)
    expect(list.find((m) => m.name === 'bob')?.role).toBe('owner')
    expect(list.find((m) => m.name === 'ada')?.role).toBe('write')
    // the new owner can share the deck further
    await share(bob.client, bob.codec, doc, 'zoe', 'read', undefined, true)
    expect((await invitations(zoe.client)).map((i) => i.owner)).toContain('bob')
  })

  it('passes presence between the members of a deck, encrypted with the deck’s key', async () => {
    const ada = await device('p-ada', 'ada')
    const bob = await device('p-bob', 'bob')
    const eve = await device('p-eve', 'eve')
    await settle(ada, bob, eve)
    const deck = ada.service.createDeck('Presence')
    ada.service.addCard({ deckId: deck.id, front: 'card', back: 'x', tags: '' })
    await ada.sync()
    const doc = ada.engine.deckDoc(deck.id)!
    await share(ada.client, ada.codec, doc, 'bob', 'write')
    await bob.sync()
    const cardUid = bob.store.cardUid(cardId(bob, 'card'))!

    // bob tells the deck that he is editing the card; ada's listening device gets it opened with the deck's key
    const events = listen(ada.transport)
    await events.open
    // the sender and the document are the server's, whatever the member puts inside
    const arrived = events.next('presence')
    await bob.transport.sendPresence(doc, new TextEncoder().encode(JSON.stringify({ card: cardUid, from: 'eve', doc: 'd-other' })))
    const event = JSON.parse(await arrived) as { doc: string; from: string; card: string }
    expect(event).toEqual({ doc, from: 'bob', card: cardUid })

    // eve, not a member, gets nothing, not even the ciphertext: the server passes presence only to the document's
    // other members. Both raw streams are connected before bob sends
    const member = await rawEvents(ada.client)
    const outsider = await rawEvents(eve.client)
    await bob.transport.sendPresence(doc, new TextEncoder().encode(JSON.stringify({ card: cardUid })))
    await member.until('event: presence')
    expect(await outsider.close()).not.toContain('event: presence')
    await member.close()
  })

  it('removes a member only when every remaining member gets the new key, and other members write with it from then on', async () => {
    const ada = await device('k-ada', 'ada')
    const bob = await device('k-bob', 'bob')
    const eve = await device('k-eve', 'eve')
    await settle(ada, bob, eve)
    const deck = ada.service.createDeck('Rotated')
    ada.service.addCard({ deckId: deck.id, front: 'first', back: 'x', tags: '' })
    await ada.sync()
    const doc = ada.engine.deckDoc(deck.id)!
    await share(ada.client, ada.codec, doc, 'bob', 'write')
    await share(ada.client, ada.codec, doc, 'eve', 'write')
    await settle(bob, eve)
    const keyIds = async (): Promise<string[]> => ((await ada.client.json<{ id: string }[]>('GET', `/docs/${doc}/keys`)) ?? []).map((k) => k.id)
    const before = await keyIds()

    // a key check that fails for eve stops the removal of bob before anything changed
    await expect(unshare(ada.client, ada.codec, 'ada', doc, 'bob', { mayHave: ({ name }) => (name === 'eve' ? Promise.reject(new Error('not eve')) : Promise.resolve(true)), storing: () => {} })).rejects.toThrow('not eve')
    expect((await members(ada.client, doc)).map((m) => m.name)).toEqual(['ada', 'bob', 'eve'])
    expect(await keyIds()).toEqual(before)

    await unshare(ada.client, ada.codec, 'ada', doc, 'bob')
    expect((await keyIds()).length).toBe(before.length + 1)
    // eve's device, which stayed connected with the old key in memory, writes with the new one
    eve.service.addCard({ deckId: deckId(eve, 'Rotated'), front: 'from eve after bob left', back: 'secret', tags: '' })
    await eve.sync()
    const raw = new Uint8Array(await (await eve.client.call('GET', `/docs/${doc}/updates?after=0`)).arrayBuffer())
    const view = new DataView(raw.buffer)
    let last = new Uint8Array(0)
    for (let at = 0; at < raw.length; at += 12 + view.getUint32(at + 8)) last = raw.subarray(at + 12, at + 12 + view.getUint32(at + 8))
    expect(await eve.codec.open(doc, 'update', last)).not.toBeNull()
    expect(await bob.codec.open(doc, 'update', last)).toBeNull()
    await ada.sync()
    expect(fronts(ada, 'Rotated')).toContain('from eve after bob left')
  })
  it('syncs members over the socket without asking for anything that did not change', async (context) => {
    if (!(await serverInfo(url)).features.includes(SOCKET_FEATURE)) return context.skip()
    const asked: Record<string, string[]> = { ada: [], bob: [], eve: [] }
    const quiet = async (user: string): Promise<Device> =>
      device(`quiet-${user}`, user, undefined, undefined, ((address: string, init?: RequestInit) => {
        asked[user].push(`${init?.method} ${new URL(address).pathname.replace(/.*\//, '')}`)
        return fetch(address, init)
      }) as typeof fetch)
    const [ada, bob, eve] = [await quiet('ada'), await quiet('bob'), await quiet('eve')]
    const deck = ada.service.createDeck('Quiet')
    ada.service.addCard({ deckId: deck.id, front: 'first', back: 'x', tags: '' })
    await ada.sync()
    const doc = ada.engine.deckDoc(deck.id)!
    for (const { user } of [bob, eve]) await share(ada.client, ada.codec, doc, user, 'write')
    const events = { ada: listen(ada.transport), bob: listen(bob.transport), eve: listen(eve.transport) }
    await Promise.all(Object.values(events).map(({ open }) => open))
    await settle(ada, bob, eve)
    await settle(ada, bob, eve)

    for (const front of ['pushed', 'pushed again']) {
      for (const list of Object.values(asked)) list.length = 0
      const arrived = events.bob.next('doc')
      ada.service.addCard({ deckId: deck.id, front, back: 'x', tags: '' })
      await ada.sync()
      expect(await arrived).toBe(doc)
      await bob.sync()
      await ada.sync()
      expect(fronts(bob, 'Quiet')).toContain(front)
      expect(asked.bob).toEqual([])
    }
    expect(new Set(asked.ada)).toEqual(new Set(['POST updates']))

    const changed = [events.bob.next('changed'), events.ada.next('changed')]
    await unshare(ada.client, ada.codec, 'ada', doc, 'eve')
    await Promise.all(changed)
    await new Promise((resolve) => setTimeout(resolve, 200))
    bob.service.addCard({ deckId: deckId(bob, 'Quiet'), front: 'without eve', back: 'x', tags: '' })
    await bob.sync()
    const response = await bob.client.call('GET', `/docs/${doc}/updates?after=0`)
    const data = new Uint8Array(await response.arrayBuffer())
    let last = 0
    for (let next = 0; next < data.length; next += 12 + new DataView(data.buffer).getUint32(next + 8)) last = next
    expect(await eve.codec.open(doc, 'update', data.subarray(last + 12))).toBeNull()
    await settle(ada)
    expect(fronts(ada, 'Quiet')).toContain('without eve')
  })
})
