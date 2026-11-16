import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { Store } from '../../main/db'
import { Service } from '../../main/service'
import { createVault, EncryptedCodec, readKeyPair, recoveryKey, unlockVault } from '../crypto'
import { SyncEngine } from '../engine'
import { account, ServerClient, serverInfo, serverKeys, ServerTransport, serverUrl, serverVault, SignedOutError, startSignIn, type Tokens } from '../server'
import type { SyncMedia } from '../transport'
import { available, fillInSignIn, startTestServer, type TestServer } from './serverHarness'

const ITERATIONS = 1000
const REDIRECT = 'http://127.0.0.1:1/callback'

let server: TestServer
let url: string
let dir: string
let now: number
let closers: (() => void)[]

/** Signs in as the app does, filling in the server's own form. */
async function signIn(name: string, password: string): Promise<Tokens> {
  const flow = await startSignIn(url, REDIRECT)
  const back = await fillInSignIn(flow.page, name, password)
  expect(back.searchParams.get('state')).toBe(flow.state)
  return flow.finish(back.searchParams.get('code')!)
}

interface Device {
  user: string
  service: Service
  engine: SyncEngine
  media: Map<string, Uint8Array>
  client: ServerClient
  codec: EncryptedCodec
  transport: ServerTransport
  sync(): Promise<boolean>
}

/** A device of `user`; the first device of a user sets the sync password, the others open the vault with it. */
async function device(id: string, user: string, password = `password of ${user}`, secret = `sync secret of ${user}`): Promise<Device> {
  const store = new Store(join(dir, `${id}.db`))
  closers.push(() => store.close())
  const service = new Service(store, () => now)
  const images = new Map<string, Uint8Array>()
  const media: SyncMedia = { has: (n) => images.has(n), read: (n) => images.get(n) ?? null, write: (n, d) => void images.set(n, d) }
  const engine = new SyncEngine({ store, device: id, clock: () => now, media })
  const client = new ServerClient({ url, tokens: await signIn(user, password), onTokens: () => {} })
  const vaultStore = serverVault(client)
  const vault = (await vaultStore.read()) ? await unlockVault(vaultStore, secret) : await createVault(vaultStore, secret, ITERATIONS, { keyPair: true })
  const codec = new EncryptedCodec(serverKeys(client, user), vault, await readKeyPair(vaultStore, vault))
  const transport = new ServerTransport(client, codec)
  return { user, service, engine, media: images, client, codec, transport, sync: async () => (await engine.sync(transport)).changed }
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

describe.skipIf(!available)('BrainSpace\'s sync server', () => {
  beforeAll(async () => {
    server = await startTestServer(['ada', 'bob', 'eve'])
    url = server.url
  }, 180_000)
  afterAll(() => server?.stop())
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
    expect(await serverInfo(url)).toEqual({ url, local: true, registration: false, providers: [] })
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
    expect((await readKeyPair(store, vault))?.publicKey).toBeTruthy()

    // an access token that has run out is renewed with the refresh token, once
    const tokens = await signIn('bob', 'password of bob')
    const renewed: Tokens[] = []
    const client = new ServerClient({ url, tokens: { access: 'run-out', refresh: tokens.refresh }, onTokens: (t) => renewed.push(t) })
    expect((await account(client)).name).toBe('bob')
    expect(renewed).toHaveLength(1)
    const gone = new ServerClient({ url, tokens: { access: 'run-out', refresh: tokens.refresh }, onTokens: () => {} })
    await expect(account(gone)).rejects.toBeInstanceOf(SignedOutError)
  })

  it('tells a listening device at once that something changed', async () => {
    const a = await device('w1', 'eve')
    const b = await device('w2', 'eve')
    await settle(a, b)
    let stop = (): void => {}
    const changed = new Promise<void>((resolve) => {
      stop = b.transport.watch(resolve)
    })
    await new Promise((resolve) => setTimeout(resolve, 200))
    a.service.addCard({ deckId: a.service.decks()[0].id, front: 'live', back: 'x', tags: '' })
    await a.sync()
    await changed
    stop()
    await b.sync()
    expect(fronts(b)).toContain('live')
  })
})
