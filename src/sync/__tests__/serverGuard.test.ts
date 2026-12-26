import { beforeEach, describe, expect, it } from 'vitest'
import { createVault, EncryptedCodec, readKeyPair } from '../crypto'
import { NoLongerMember, ServerClient, serverKeys, ServerTransport, serverVault, share, type SpaceGuard } from '../server'
import { FakeSpaceServer } from './fakeSpaceServer'

const DOC = 's-11111111-2222-4333-8444-555555555555'
const data = new TextEncoder().encode('a change')
let server: FakeSpaceServer

async function member(user: string, guard: Partial<SpaceGuard>): Promise<{ client: ServerClient; codec: EncryptedCodec; transport: ServerTransport }> {
  const client = new ServerClient({ url: server.url, tokens: { access: user, refresh: user }, onTokens: () => {}, fetch: server.fetch })
  const store = serverVault(client)
  const vault = await createVault(store, 'a sync password', { memory: 64, iterations: 1, parallelism: 1 }, { keyPair: true })
  const full: SpaceGuard = { user, ownerOf: () => null, mayCreate: () => false, ...guard }
  const codec = new EncryptedCodec(serverKeys(client, user, (doc) => full.mayCreate(doc)), vault, await readKeyPair(store, vault))
  return { client, codec, transport: new ServerTransport(client, codec, full) }
}

async function joined(): Promise<Awaited<ReturnType<typeof member>>> {
  const ada = await member('ada', { mayCreate: () => true })
  await ada.transport.listDocs()
  await ada.transport.push(DOC, data)
  await ada.transport.push(DOC, data)
  const bob = await member('bob', { ownerOf: () => 'ada' })
  await share(ada.client, ada.codec, DOC, 'bob', 'write')
  await bob.transport.listDocs()
  expect((await bob.transport.pull(DOC, null)).updates).toHaveLength(2)
  return bob
}

describe('writing to a space of someone else', () => {
  beforeEach(() => {
    server = new FakeSpaceServer()
  })

  it('goes on while one is a member, and stops when the server does not list it', async () => {
    const bob = await joined()
    await bob.transport.push(DOC, data)
    server.docs.get(DOC)!.members.delete('bob')
    await bob.transport.listDocs()
    expect(bob.transport.canWrite(DOC)).toBe(false)
    expect(bob.transport.endedSpaces([DOC])).toEqual([DOC])
    await expect(bob.transport.push(DOC, data)).rejects.toThrow(NoLongerMember)
    await expect(bob.transport.putMedia(DOC, 'hash', data)).rejects.toThrow(NoLongerMember)
    expect(server.docs.get(DOC)!.updates).toHaveLength(3)
  })

  it('notices when a change made a new document because one was just removed', async () => {
    const bob = await joined()
    const { keys } = server.docs.get(DOC)!
    server.docs.delete(DOC)
    server.create(DOC, 'bob')
    server.docs.get(DOC)!.keys.push(...keys)
    await expect(bob.transport.push(DOC, data)).rejects.toThrow(NoLongerMember)
    expect(bob.transport.canWrite(DOC)).toBe(false)
    expect(await bob.transport.listDocs()).not.toContain(DOC)
    expect(await bob.transport.pull(DOC, '2')).toMatchObject({ gone: true, updates: [] })
  })

  it('makes no document for a space it does not know', async () => {
    const eve = await member('eve', {})
    await eve.transport.listDocs()
    expect(eve.transport.canWrite(DOC)).toBe(false)
    expect(eve.transport.canWrite('d-11111111')).toBe(true)
    await expect(eve.transport.push(DOC, data)).rejects.toThrow(NoLongerMember)
    expect(server.docs.has(DOC)).toBe(false)
  })
})
