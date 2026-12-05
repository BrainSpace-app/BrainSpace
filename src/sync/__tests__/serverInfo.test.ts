import { describe, expect, it } from 'vitest'
import { serverInfo, startSignIn } from '../server'

const answering = (info: unknown): typeof fetch => (() => Promise.resolve(new Response(JSON.stringify(info), { status: 200 }))) as unknown as typeof fetch

describe("a sync server's info", () => {
  it('takes a server with the same API, and its features', async () => {
    const info = await serverInfo('https://sync.example.org', answering({ name: 'brainspace-sync', api: 1, features: ['share', 'events', 'media-delete', 7], auth: { local: true } }))
    expect(info).toMatchObject({ url: 'https://sync.example.org', local: true, features: ['share', 'events', 'media-delete'] })
  })

  it('refuses a server with another API, and takes one without features as having none', async () => {
    await expect(serverInfo('https://sync.example.org', answering({ name: 'brainspace-sync', api: 2 }))).rejects.toThrow(/newer than this BrainSpace/)
    await expect(serverInfo('https://sync.example.org', answering({ name: 'brainspace-sync', api: 0 }))).rejects.toThrow(/older than this BrainSpace/)
    expect((await serverInfo('https://sync.example.org', answering({ name: 'brainspace-sync', api: 1 }))).features).toEqual([])
  })

  it('refuses a server that names no API version as a number', async () => {
    await expect(serverInfo('https://sync.example.org', answering({ name: 'brainspace-sync', api: 'unknown' }))).rejects.toThrow(/does not say which API/)
    await expect(serverInfo('https://sync.example.org', answering({ name: 'brainspace-sync' }))).rejects.toThrow(/does not say which API/)
  })

  it('names each provider, and one the server cannot reach as unavailable (feature oidc-available)', async () => {
    const info = await serverInfo('https://sync.example.org', answering({
      name: 'brainspace-sync',
      api: 1,
      auth: { oidc: [{ id: 'company', name: 'Company', available: false }, { name: 'Other' }] }
    }))
    expect(info.providers).toEqual([
      { id: 'company', name: 'Company', available: false },
      { id: 'Other', name: 'Other', available: true }
    ])
  })
})

describe('starting a sign-in', () => {
  it('sends the login hint of the account to sign in again (feature login-hint)', async () => {
    const flow = await startSignIn('https://sync.example.org', 'http://127.0.0.1:1/callback', fetch, 'Laptop of Ada', 'ada@example.org')
    expect(new URL(flow.page).searchParams.get('login_hint')).toBe('ada@example.org')
    const plain = await startSignIn('https://sync.example.org', 'http://127.0.0.1:1/callback')
    expect(new URL(plain.page).searchParams.get('login_hint')).toBeNull()
  })
})
