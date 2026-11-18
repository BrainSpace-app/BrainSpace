import { describe, expect, it } from 'vitest'
import { serverInfo } from '../server'

const answering = (info: unknown): typeof fetch => (() => Promise.resolve(new Response(JSON.stringify(info), { status: 200 }))) as unknown as typeof fetch

describe("a sync server's info", () => {
  it('takes a server with the same API, and its features', async () => {
    const info = await serverInfo('https://sync.example.org', answering({ name: 'brainspace-sync', api: 1, features: ['share', 'events', 7], auth: { local: true } }))
    expect(info).toMatchObject({ url: 'https://sync.example.org', local: true, features: ['share', 'events'] })
  })

  it('refuses a server with another API, and takes one without features as having none', async () => {
    await expect(serverInfo('https://sync.example.org', answering({ name: 'brainspace-sync', api: 2 }))).rejects.toThrow(/newer than this BrainSpace/)
    await expect(serverInfo('https://sync.example.org', answering({ name: 'brainspace-sync', api: 0 }))).rejects.toThrow(/older than this BrainSpace/)
    expect((await serverInfo('https://sync.example.org', answering({ name: 'brainspace-sync', api: 1 }))).features).toEqual([])
  })
})
