import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createVault, EncryptedCodec, readKeyPair } from '../crypto'
import { createLink, docLinks, joinLink, LinkGone, LinkOutdated, members, readLink, revokeLink, ServerClient, serverInfo, serverKeys, ServerTransport, serverVault, SHARED_SPACES_FEATURES, startSignIn, unshare } from '../server'
import { linkKeys, newLinkId, newLinkSecret, openLink, sealLink } from '../spaceLinks'
import { available, fillInSignIn, startTestServer, type TestServer } from './serverHarness'

let server: TestServer
let able = false

async function account(user: string): Promise<{ user: string; client: ServerClient; codec: EncryptedCodec; transport: ServerTransport }> {
  const flow = await startSignIn(server.url, 'http://127.0.0.1:1/callback')
  const back = await fillInSignIn(flow.page, user, `password of ${user}`)
  const client = new ServerClient({ url: server.url, tokens: await flow.finish(back.searchParams.get('code')!), onTokens: () => {} })
  const store = serverVault(client)
  const vault = await createVault(store, `sync password of ${user}`, { memory: 64, iterations: 1, parallelism: 1 }, { keyPair: true })
  const codec = new EncryptedCodec(serverKeys(client, user), vault, await readKeyPair(store, vault))
  return { user, client, codec, transport: new ServerTransport(client, codec) }
}

describe.skipIf(!available)('links on BrainSpace\'s server', () => {
  beforeAll(async () => {
    server = await startTestServer(['ada', 'bob', 'eve'])
    const { features } = await serverInfo(server.url)
    able = SHARED_SPACES_FEATURES.every((feature) => features.includes(feature))
  }, 180_000)
  afterAll(async () => {
    await server?.stop()
  })

  it('let someone join and read, until a member is removed', async ({ skip }) => {
    skip(!able, 'this server has no share links yet')
    const [ada, bob, eve] = [await account('ada'), await account('bob'), await account('eve')]
    const doc = `s-${crypto.randomUUID()}`
    const text = new TextEncoder().encode('a note')
    await ada.transport.listDocs()
    await ada.transport.push(doc, text)

    const link = { id: newLinkId(), secret: newLinkSecret() }
    const { key, proof, proofHash } = await linkKeys(link)
    const data = await sealLink(key, doc, link.id, { name: 'Algebra', keys: await ada.codec.rawKeys(doc) })
    const expiresAt = new Date(Date.now() + 86_400_000).toISOString()
    expect(await createLink(ada.client, doc, { id: link.id, role: 'read', proofHash, data, expiresAt, uses: 1 })).toBe(true)
    expect(await createLink(ada.client, doc, { id: link.id, role: 'read', proofHash, data, expiresAt, uses: 1 })).toBe(false)
    expect(await docLinks(ada.client, doc)).toEqual([{ id: link.id, role: 'read', createdAt: expect.any(Number) as number, expiresAt: Date.parse(expiresAt), usesLeft: 1 }])

    await expect(readLink(bob.client, link.id, 'wrong')).rejects.toThrow(LinkGone)
    await expect(readLink(bob.client, newLinkId(), proof)).rejects.toThrow(LinkGone)
    const opened = await readLink(bob.client, link.id, proof)
    expect(opened).toMatchObject({ doc, owner: 'ada', role: 'read', member: false })
    const content = (await openLink(key, doc, link.id, opened.data))!
    await expect(joinLink(bob.client, link.id, proof, await bob.codec.wrapKeys(doc, [{ id: 'ffffffffffffffff', raw: new Uint8Array(32) }]))).rejects.toThrow(LinkOutdated)
    await joinLink(bob.client, link.id, proof, await bob.codec.wrapKeys(doc, content.keys))
    expect((await bob.transport.pull(doc, null)).updates).toEqual([text])
    expect(await members(ada.client, doc)).toMatchObject([{ name: 'ada', role: 'owner' }, { name: 'bob', role: 'read' }])
    expect((await readLink(bob.client, link.id, proof)).member).toBe(true)
    await expect(readLink(eve.client, link.id, proof)).rejects.toThrow(LinkGone)

    await unshare(ada.client, ada.codec, 'ada', doc, 'bob')
    expect(await docLinks(ada.client, doc)).toEqual([])
    await expect(readLink(bob.client, link.id, proof)).rejects.toThrow(LinkGone)
    await revokeLink(ada.client, doc, link.id)
  })
})
