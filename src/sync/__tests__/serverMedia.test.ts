import { describe, expect, it } from 'vitest'
import { EncryptedCodec, type KeyStore } from '../crypto'
import { ServerClient, ServerTransport, type Tokens } from '../server'

const tokens: Tokens = { access: 'a', refresh: 'r' }
const noKeys: KeyStore = { list: () => Promise.resolve([]), read: () => Promise.resolve(null), write: () => Promise.resolve() }
const transportOf = (request: typeof fetch): ServerTransport =>
  new ServerTransport(new ServerClient({ url: 'https://sync.example.org', tokens, fetch: request, onTokens: () => {} }), new EncryptedCodec(noKeys, crypto.getRandomValues(new Uint8Array(32))))

/** A fetch that answers every request with `status` and records what was asked. */
const answering = (status: number): { fetch: typeof fetch; calls: { method: string; url: string }[] } => {
  const calls: { method: string; url: string }[] = []
  const ask = (url: string, init: RequestInit = {}): Promise<Response> => {
    calls.push({ method: init.method ?? 'GET', url })
    return Promise.resolve(new Response(null, { status }))
  }
  return { fetch: ask as unknown as typeof fetch, calls }
}

describe("a sync server's media deletion (feature media-delete)", () => {
  it('deletes an image of a document, and counts one that is not there as deleted', async () => {
    for (const status of [204, 404]) {
      const { fetch, calls } = answering(status)
      await transportOf(fetch).deleteMedia('d-abc', '0123abcd')
      expect(calls).toEqual([{ method: 'DELETE', url: 'https://sync.example.org/api/v1/docs/d-abc/media/0123abcd' }])
    }
  })

  it('fails for a non-owner (403) and on other errors', async () => {
    for (const status of [403, 500]) {
      const { fetch, calls } = answering(status)
      await expect(transportOf(fetch).deleteMedia('d-abc', '0123abcd')).rejects.toThrow(`The sync server answered ${status}`)
      expect(calls).toEqual([{ method: 'DELETE', url: 'https://sync.example.org/api/v1/docs/d-abc/media/0123abcd' }])
    }
  })
})
