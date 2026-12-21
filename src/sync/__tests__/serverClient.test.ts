import { describe, expect, it, vi } from 'vitest'
import type { EncryptedCodec } from '../crypto'
import { retryAfter, ServerClient, ServerTransport, type Tokens } from '../server'

const limited = (value: string | null): Response => new Response(null, { status: 429, headers: value === null ? {} : { 'Retry-After': value } })

describe('Retry-After', () => {
  it('takes seconds, or an HTTP date, and else waits a minute', () => {
    const now = Date.parse('2026-12-03T12:00:00Z')
    expect(retryAfter(limited('30'), now)).toBe(30)
    expect(retryAfter(limited('Thu, 03 Dec 2026 12:02:00 GMT'), now)).toBe(120)
    expect(retryAfter(limited('Thu, 03 Dec 2026 11:00:00 GMT'), now)).toBe(0)
    expect(retryAfter(limited('soon'), now)).toBe(60)
    expect(retryAfter(limited(null), now)).toBe(60)
  })
})

/** A server whose access tokens run out until renewed; each refresh token works once, as on the real server. */
function renewingServer() {
  let generation = 0
  const spent = new Set<string>()
  const requests: RequestInit[] = []
  const fetch = ((url: string, init: RequestInit = {}) => {
    requests.push(init)
    if (url.endsWith('/token')) {
      const refresh = new URLSearchParams(init.body as string).get('refresh_token')!
      if (spent.has(refresh) || refresh !== `r${generation}`) return Promise.resolve(new Response(null, { status: 400 }))
      spent.add(refresh)
      generation++
      return new Promise<Response>((resolve) => setTimeout(() => resolve(Response.json({ access_token: `a${generation}`, refresh_token: `r${generation}` })), 10))
    }
    const auth = (init.headers as Record<string, string>).Authorization
    return Promise.resolve(auth === `Bearer a${generation}` ? Response.json({ ok: true }) : new Response(null, { status: 401 }))
  }) as unknown as typeof globalThis.fetch
  return { fetch, requests, spent }
}

describe('a server client', () => {
  it('renews a sign-in once when several clients hold the same tokens', async () => {
    const server = renewingServer()
    const kept: Tokens[] = []
    const client = (): ServerClient => new ServerClient({ url: 'https://renew.example.org', tokens: { access: 'old', refresh: 'r0' }, fetch: server.fetch, onTokens: (t) => kept.push(t) })
    const [first, second] = [client(), client()]
    await Promise.all([first.json('GET', '/me'), second.json('GET', '/me')])
    expect([...server.spent]).toEqual(['r0'])
    // a client made later from the old tokens takes the newer ones instead of spending the old refresh token again
    await client().json('GET', '/me')
    expect([...server.spent]).toEqual(['r0'])
    expect(kept.at(-1)).toEqual({ access: 'a1', refresh: 'r1' })
  })

  it('follows no redirect with the tokens', async () => {
    const server = renewingServer()
    await new ServerClient({ url: 'https://redirect.example.org', tokens: { access: 'old', refresh: 'r0' }, fetch: server.fetch, onTokens: () => {} }).json('GET', '/me')
    expect(server.requests.length).toBe(3)
    expect(server.requests.every((r) => r.redirect === 'error')).toBe(true)
  })
})

describe('the event stream', () => {
  it('opens a new stream when the server stops sending, even its pings', async () => {
    vi.useFakeTimers()
    try {
      let streams = 0
      const fetch = ((url: string, init: RequestInit = {}) => {
        if (url.endsWith('/events/ticket')) return Promise.resolve(Response.json({ ticket: 't' }))
        streams++
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(': ping\n\n'))
            init.signal?.addEventListener('abort', () => controller.error(new Error('aborted')))
          }
        })
        return Promise.resolve(new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }))
      }) as unknown as typeof globalThis.fetch
      const client = new ServerClient({ url: 'https://events.example.org', tokens: { access: 'a', refresh: 'r' }, fetch, onTokens: () => {} })
      const events: string[] = []
      const stop = new ServerTransport(client, {} as EncryptedCodec).watch((kind) => events.push(kind))
      await vi.advanceTimersByTimeAsync(59_000)
      expect(streams).toBe(1)
      await vi.advanceTimersByTimeAsync(3_000)
      expect(streams).toBe(2)
      expect(events).toEqual(['open', 'open'])
      stop()
    } finally {
      vi.useRealTimers()
    }
  })
})
