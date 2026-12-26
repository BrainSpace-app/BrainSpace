import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Permission } from '../../shared/plugins'
import { MAX_ANSWER_BYTES, MAX_BODY_BYTES, MAX_OPEN_REQUESTS, PART_BYTES, PluginFetches, publicLookup, sendOverHttps, type Send } from '../pluginFetch'

type Answer = (request: IncomingMessage, response: ServerResponse) => void

let server: Server
let answer: Answer
let sent: string[]
let fetches: PluginFetches

const sendLocally: Send = (url, { method, headers, body, signal }) =>
  new Promise((resolve, reject) => {
    sent.push(url.href)
    const { port } = server.address() as AddressInfo
    request({ host: '127.0.0.1', port, path: url.pathname + url.search, method, headers: { ...headers, host: url.hostname }, signal })
      .on('error', reject)
      .on('response', resolve)
      .end(body ?? undefined)
  })

const allowing = (...permissions: Permission[]): PluginFetches => new PluginFetches(permissions, sendLocally)
const closedByClient = (response: ServerResponse): Promise<void> => new Promise((done) => response.on('close', () => done()))

const readAll = async (id: number): Promise<string> => {
  let bytes = ''
  for (let part = await fetches.read(id); part !== null; part = await fetches.read(id)) bytes += part
  return bytes
}

beforeEach(async () => {
  sent = []
  answer = (_request, response) => response.end('fine')
  server = createServer((incoming, response) => answer(incoming, response))
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  fetches = allowing('net:api.example.com', 'net:files.example.com')
})
afterEach(async () => {
  vi.useRealTimers()
  fetches.stop()
  server.closeAllConnections()
  await new Promise((done) => server.close(done))
})

describe('which addresses a request may go to', () => {
  it('reaches a listed host', async () => {
    answer = (incoming, response) => {
      response.writeHead(201, { 'content-type': 'text/plain', 'set-cookie': ['a=1', 'b=2'] })
      response.end(`${incoming.method} ${incoming.headers.host} ${incoming.url} ${incoming.headers['accept-encoding']}`)
    }
    const { id, status, headers } = await fetches.open({ url: 'https://API.example.com:443/v1?key=1#part' })
    expect(status).toBe(201)
    expect(headers).toMatchObject({ 'content-type': 'text/plain', 'set-cookie': 'a=1, b=2' })
    expect(await readAll(id)).toBe('GET api.example.com /v1?key=1 identity')
  })

  it.each([
    ['a host that is not listed', 'https://evil.example.com/?secret=1', 'needs the permission “net:evil.example.com”'],
    ['a parent of a listed host', 'https://example.com/', 'needs the permission “net:example.com”'],
    ['a listed host with a dot at the end', 'https://api.example.com./?secret=1', 'only to named hosts on the internet'],
    ['plain HTTP', 'http://api.example.com/?secret=1', 'only over https'],
    ['another scheme', 'file:///etc/passwd', 'only over https'],
    ['another port', 'https://api.example.com:8443/?secret=1', 'only on the standard port'],
    ['a name and password', 'https://me:secret@api.example.com/', 'name or password'],
    ['an IPv4 address', 'https://127.0.0.1/?secret=1', 'only to named hosts on the internet'],
    ['an IPv4 address as a number', 'https://2130706433/?secret=1', 'only to named hosts on the internet'],
    ['an IPv6 address', 'https://[::1]/?secret=1', 'only to named hosts on the internet'],
    ['localhost', 'https://localhost/?secret=1', 'only to named hosts on the internet'],
    ['no address', 'secret', 'needs the url']
  ])('refuses %s, sends nothing and keeps the address out of the error', async (_what, url, message) => {
    const failed = await fetches.open({ url }).catch((e: Error) => e)
    expect((failed as Error).message).toContain(message)
    expect((failed as Error).message).not.toContain('secret')
    expect(sent).toEqual([])
  })

  it('refuses every host without a permission for one', async () => {
    fetches = allowing('cards.read', 'network')
    await expect(fetches.open({ url: 'https://api.example.com/' })).rejects.toThrow('needs the permission “net:api.example.com” in plugin.json (api 2)')
    expect(sent).toEqual([])
  })

  it('refuses a name that leads to this computer or the local network', async () => {
    await expect(sendOverHttps(new URL('https://localhost/'), { method: 'GET', headers: {}, body: null, signal: AbortSignal.timeout(5000) })).rejects.toThrow('this computer or the local network')
    fetches = new PluginFetches(['net:api.example.com'], () => sendOverHttps(new URL('https://localhost/'), { method: 'GET', headers: {}, body: null, signal: AbortSignal.timeout(5000) }))
    await expect(fetches.open({ url: 'https://api.example.com/' })).rejects.toThrow('api.example.com leads to this computer or the local network')
  })

  it.each(['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.16.0.1', '169.254.169.254', '::1', 'fd00::1', 'fe80::1', 'fe80::1%eth0', '::ffff:127.0.0.1', '::ffff:7f00:1'])(
    'does not connect when one of the addresses of a name is %s',
    (address) => {
      const callback = vi.fn()
      publicLookup((_name, _options, done) => done(null, [{ address: '93.184.215.14', family: 4 }, { address, family: address.includes(':') ? 6 : 4 }]))('api.example.com', { all: true }, callback)
      expect(callback).toHaveBeenCalledOnce()
      expect(callback.mock.calls[0][0]).toBeInstanceOf(Error)
    }
  )

  it('hands on the public addresses it checked', () => {
    const addresses = [{ address: '93.184.215.14', family: 4 }, { address: '2606:2800:21f::1', family: 6 }]
    const lookup = publicLookup((_name, _options, done) => done(null, addresses))
    const callback = vi.fn()
    lookup('api.example.com', { all: true }, callback)
    lookup('api.example.com', {}, callback)
    expect(callback.mock.calls).toEqual([[null, addresses], [null, '93.184.215.14', 4]])
  })
})

describe('redirects', () => {
  const redirecting = (status: number, location: string): Answer => (incoming, response) => {
    if (incoming.url === '/start') return response.writeHead(status, { location }).end('moved')
    let body = ''
    incoming.on('data', (chunk) => (body += chunk)).on('end', () => response.end(JSON.stringify({ method: incoming.method, body, headers: incoming.headers })))
  }
  const start = { url: 'https://api.example.com/start', method: 'post', body: 'hello', headers: { Authorization: 'Bearer secret', Cookie: 'c=1', 'Content-Type': 'text/plain', 'X-Own': 'yes' } }
  const landed = async () => JSON.parse(await readAll((await fetches.open(start)).id)) as { method: string; body: string; headers: Record<string, string> }

  it('follows one to a listed host without the sign-in of the first', async () => {
    answer = redirecting(307, 'https://files.example.com/end')
    const { method, body, headers } = await landed()
    expect({ method, body }).toEqual({ method: 'POST', body: 'hello' })
    expect(headers).toMatchObject({ host: 'files.example.com', 'x-own': 'yes', 'content-type': 'text/plain' })
    expect(headers).not.toHaveProperty('authorization')
    expect(headers).not.toHaveProperty('cookie')
  })

  it('keeps the sign-in on the same host', async () => {
    answer = redirecting(308, '/end')
    expect(await landed()).toMatchObject({ method: 'POST', body: 'hello', headers: { authorization: 'Bearer secret', cookie: 'c=1' } })
  })

  it.each([301, 302, 303])('turns a POST into a GET without a body after a %i', async (status) => {
    answer = redirecting(status, '/end')
    const { method, body, headers } = await landed()
    expect({ method, body }).toEqual({ method: 'GET', body: '' })
    expect(headers).not.toHaveProperty('content-type')
    expect(headers).not.toHaveProperty('content-length')
  })

  it.each([
    ['https://evil.example.com/?secret=1', 'redirects to evil.example.com'],
    ['http://api.example.com/?secret=1', 'only over https'],
    ['https://127.0.0.1/?secret=1', 'only to named hosts'],
    ['https://api.example.com:8443/?secret=1', 'standard port'],
    ['https://me:secret@api.example.com/', 'name or password']
  ])('does not follow one to %s', async (location, message) => {
    answer = redirecting(302, location)
    const failed = (await fetches.open(start).catch((e: Error) => e)) as Error
    expect(failed.message).toContain(message)
    expect(failed.message).not.toContain('secret')
    expect(sent).toEqual(['https://api.example.com/start'])
  })

  it('gives up on one that never ends', async () => {
    answer = (_incoming, response) => response.writeHead(302, { location: '/start' }).end()
    await expect(fetches.open(start)).rejects.toThrow('redirects too often')
    expect(sent).toHaveLength(6)
  })
})

describe('the request', () => {
  it('sends the bytes of the body and gives the bytes of the answer', async () => {
    const received: Buffer[] = []
    answer = (incoming, response) => void incoming.on('data', (chunk: Buffer) => received.push(chunk)).on('end', () => response.end(Buffer.concat(received)))
    const bytes = String.fromCharCode(...Array.from({ length: 256 }, (_, i) => i))
    const { id } = await fetches.open({ url: 'https://api.example.com/', method: 'PUT', body: bytes })
    expect(await readAll(id)).toBe(bytes)
    expect([...Buffer.concat(received)]).toEqual(Array.from({ length: 256 }, (_, i) => i))
  })

  it.each([
    ['a body that is not bytes', { method: 'POST', body: 'secret 👋' }, 'one character from 0 to 255 for each byte'],
    ['a body that is too large', { method: 'POST', body: 'x'.repeat(MAX_BODY_BYTES + 1) }, 'at most 5 MB'],
    ['a body with GET', { body: 'secret' }, 'cannot have a body'],
    ['a method of its own', { method: 'CONNECT' }, 'method'],
    ['the header host', { headers: { Host: 'secret.example.com' } }, 'may not set the header “host”'],
    ['a broken header', { headers: { 'x-key': 'secret\r\nhost: b' } }, 'header “x-key”'],
    ['a header that is not text', { headers: { 'x-key': 1 } }, 'header “x-key”']
  ])('refuses %s', async (_what, change, message) => {
    const failed = (await fetches.open({ url: 'https://api.example.com/', ...change }).catch((e: Error) => e)) as Error
    expect(failed.message).toContain(message)
    expect(failed.message).not.toContain('secret')
    expect(sent).toEqual([])
  })

  it('says only which host could not be reached', async () => {
    answer = (_incoming, response) => response.destroy()
    const failed = (await fetches.open({ url: 'https://api.example.com/?secret=1' }).catch((e: Error) => e)) as Error
    expect(failed.message).toBe('Could not get an answer from api.example.com (ECONNRESET)')
  })
})

describe('reading and ending', () => {
  it('gives each part while the server is still sending, also half a character', async () => {
    let next: (() => void) | undefined
    answer = (_incoming, response) => {
      const [first, second] = [Buffer.from('Grü').subarray(0, 3), Buffer.from('Grü').subarray(3)]
      response.write(first)
      next = () => response.end(second)
    }
    const { id } = await fetches.open({ url: 'https://api.example.com/' })
    const first = await fetches.read(id)
    expect(first).toBe('Gr\u00c3')
    next!()
    expect(decodeURIComponent(escape(first! + (await readAll(id))))).toBe('Grü')
    await expect(fetches.read(id)).rejects.toThrow('not open')
  })

  it('cuts the answer into parts of limited size', async () => {
    answer = (_incoming, response) => response.end('x'.repeat(PART_BYTES * 3 + 5))
    const { id } = await fetches.open({ url: 'https://api.example.com/' })
    let length = 0
    for (let part = await fetches.read(id); part !== null; part = await fetches.read(id)) {
      expect(part.length).toBeLessThanOrEqual(PART_BYTES)
      length += part.length
    }
    expect(length).toBe(PART_BYTES * 3 + 5)
  })

  it('gives nothing more after a cancel, and closes the connection', async () => {
    let closed: Promise<void> | undefined
    answer = (_incoming, response) => {
      closed = closedByClient(response)
      response.write('one')
    }
    const { id } = await fetches.open({ url: 'https://api.example.com/' })
    expect(await fetches.read(id)).toBe('one')
    const waiting = expect(fetches.read(id)).rejects.toThrow('was cancelled')
    await expect(fetches.read(id)).rejects.toThrow('already waiting')
    fetches.cancel(id)
    await waiting
    await closed
    await expect(fetches.read(id)).rejects.toThrow('not open')
    expect(() => fetches.cancel(id)).not.toThrow()
  })

  it('ends all requests when the plug-in stops, also one without an answer yet', async () => {
    const closed: Promise<void>[] = []
    answer = (incoming, response) => {
      closed.push(closedByClient(response))
      if (incoming.url === '/streams') response.write('one')
    }
    const { id } = await fetches.open({ url: 'https://api.example.com/streams' })
    const unanswered = expect(fetches.open({ url: 'https://api.example.com/hangs' })).rejects.toThrow('has stopped')
    await vi.waitFor(() => expect(closed).toHaveLength(2))
    fetches.stop()
    await unanswered
    await Promise.all(closed)
    await expect(fetches.read(id)).rejects.toThrow('not open')
  })

  it('fails when the connection breaks in the middle, also while nobody reads', async () => {
    let end: (() => void) | undefined
    answer = (_incoming, response) => {
      response.write('one')
      end = () => response.destroy()
    }
    const { id } = await fetches.open({ url: 'https://api.example.com/' })
    expect(await fetches.read(id)).toBe('one')
    end!()
    await new Promise((done) => setTimeout(done, 50))
    await expect(fetches.read(id)).rejects.toThrow('Could not get an answer from api.example.com')
  })
})

describe('the limits', () => {
  it('has a limited number of requests open at a time', async () => {
    const open = await Promise.all(Array.from({ length: MAX_OPEN_REQUESTS }, () => fetches.open({ url: 'https://api.example.com/' })))
    await expect(fetches.open({ url: 'https://api.example.com/' })).rejects.toThrow(`at most ${MAX_OPEN_REQUESTS} requests`)
    fetches.cancel(open[0].id)
    expect(await readAll((await fetches.open({ url: 'https://api.example.com/' })).id)).toBe('fine')
  })

  it('ends an answer that is too large', async () => {
    let closed: Promise<void> | undefined
    answer = (_incoming, response) => {
      closed = closedByClient(response)
      const block = Buffer.alloc(1024 * 1024)
      const more = (): void => {
        while (!response.destroyed && response.write(block));
        if (!response.destroyed) response.once('drain', more)
      }
      more()
    }
    const { id } = await fetches.open({ url: 'https://api.example.com/' })
    let length = 0
    await expect(
      (async () => {
        for (;;) length += (await fetches.read(id))!.length
      })()
    ).rejects.toThrow('larger than 50 MB')
    expect(length).toBeLessThanOrEqual(MAX_ANSWER_BYTES)
    await closed
  })

  const passing = async (ms: number): Promise<void> => {
    await vi.advanceTimersByTimeAsync(ms)
  }

  it('waits for the first answer and for each part for two minutes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let arrived = 0
    answer = (incoming, response) => {
      arrived++
      if (incoming.url === '/streams') response.write('one')
    }
    const unanswered = expect(fetches.open({ url: 'https://api.example.com/hangs' })).rejects.toThrow('api.example.com sent nothing for 120 seconds')
    await vi.waitFor(() => expect(arrived).toBe(1))
    await passing(120_000)
    await unanswered

    const { id } = await fetches.open({ url: 'https://api.example.com/streams' })
    expect(await fetches.read(id)).toBe('one')
    const silent = expect(fetches.read(id)).rejects.toThrow('api.example.com sent nothing for 120 seconds')
    await passing(120_000)
    await silent
  })

  it('ends a request the plug-in does not read for a minute', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let closed: Promise<void> | undefined
    answer = (_incoming, response) => {
      closed = closedByClient(response)
      response.write('one')
    }
    const { id } = await fetches.open({ url: 'https://api.example.com/' })
    await passing(59_000)
    expect(await fetches.read(id)).toBe('one')
    await passing(60_000)
    await closed
    await expect(fetches.read(id)).rejects.toThrow('not open')
  })
})
