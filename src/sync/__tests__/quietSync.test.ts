import { createDecoder, hasContent, readTailAsUint8Array, readVarString, readVarUint } from 'lib0/decoding'
import { createEncoder, toUint8Array, writeUint8Array, writeVarString, writeVarUint } from 'lib0/encoding'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EncryptedCodec } from '../crypto'
import { ServerClient, ServerTransport } from '../server'

const SPACE = 's-11111111-2222-4333-8444-555555555555'
const OTHER = 's-21111111-2222-4333-8444-555555555555'
const DECK = 'd-11111111-2222-4333-8444-555555555555'
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
const texts = (updates: readonly Uint8Array[]): string[] => updates.map((update) => new TextDecoder().decode(update))

class FakeSocket extends EventTarget {
  static all: FakeSocket[] = []
  static refuses = false
  binaryType = 'blob'
  readyState = 0
  sent: Uint8Array[] = []

  constructor(readonly url: string) {
    super()
    FakeSocket.all.push(this)
    queueMicrotask(() => (FakeSocket.refuses ? this.dispatchEvent(new Event('error')) : this.open()))
  }

  private open(): void {
    this.readyState = 1
    this.dispatchEvent(new Event('open'))
  }

  send(message: Uint8Array): void {
    this.sent.push(message)
  }

  close(): void {
    this.readyState = 3
  }

  drop(): void {
    this.readyState = 3
    this.dispatchEvent(Object.assign(new Event('close'), { code: 1006, reason: '' }))
  }

  tell(kind: number, names: string[] = [], seq: number | null = null, rest: Uint8Array = new Uint8Array()): void {
    const message = createEncoder()
    writeVarUint(message, kind)
    for (const name of names) writeVarString(message, name)
    if (seq !== null) writeVarUint(message, seq)
    writeUint8Array(message, rest)
    this.dispatchEvent(new MessageEvent('message', { data: toUint8Array(message).slice().buffer }))
  }

  hello = (): void => this.tell(0, ['socket-1'])
  alive = (): void => this.tell(0)
  watching = (): void => this.tell(6, [], this.lists().at(-1)!)
  update = (doc: string, seq: number, text: string): void => this.tell(1, [doc], seq, bytes(text))

  private asked(): { list: number; docs: string[] }[] {
    return this.sent.flatMap((message) => {
      const from = createDecoder(message)
      if (readVarUint(from) !== 1) return []
      const list = readVarUint(from)
      const docs: string[] = []
      while (hasContent(from)) docs.push(readVarString(from))
      return [{ list, docs }]
    })
  }

  watches = (): string[][] => this.asked().map(({ docs }) => docs)
  lists = (): number[] => this.asked().map(({ list }) => list)
}

let docs: Map<string, string[]>
let role: string
let tellsNumbers: boolean
let sockets: (string | null)[]
let requests: string[]
let reloads: string[]
let whileReading: (() => void) | null
let events: string[]
let stops: (() => void)[]

const framed = (updates: string[], after: number): Uint8Array<ArrayBuffer> => {
  const parts = updates.slice(after).map((text, i) => {
    const data = bytes(text)
    const part = new Uint8Array(12 + data.length)
    const view = new DataView(part.buffer)
    view.setBigUint64(0, BigInt(after + i + 1))
    view.setUint32(8, data.length)
    part.set(data, 12)
    return part
  })
  return Uint8Array.from(parts.flatMap((part) => [...part]))
}

const answer = (method: string, path: string, body?: unknown): Response => {
  if (path === '/events/ticket') return Response.json({ ticket: 'once' })
  if (path === '/docs') return Response.json([...docs.keys()].map((id) => ({ id, role, owner: 'ada', ...(tellsNumbers ? { seq: docs.get(id)!.length } : {}) })))
  const [, , id, what] = path.split(/[/?]/)
  const updates = docs.get(id)
  if (method === 'POST' && what === 'updates') {
    docs.set(id, [...(updates ?? []), new TextDecoder().decode(body as Uint8Array)])
    return Response.json({ seq: docs.get(id)!.length })
  }
  if (what === 'presence') return new Response(null, { status: 204 })
  if (!updates) return new Response(null, { status: 404 })
  const read = new Response(framed(updates, Number(path.split('after=')[1])), { headers: { 'X-Update-Count': String(updates.length) } })
  whileReading?.()
  whileReading = null
  return read
}

const fetch = ((url: string, init: RequestInit = {}) => {
  const path = url.replace(/^.*\/api\/v1/, '')
  if (path.startsWith('/events?')) {
    requests.push('events')
    return Promise.resolve(new Response(new ReadableStream()))
  }
  if (path !== '/events/ticket') requests.push(`${init.method} ${path.replace(SPACE, 'space').replace(OTHER, 'other').replace(DECK, 'deck')}`)
  if (init.method === 'POST' && path.endsWith('/updates')) sockets.push(new Headers(init.headers).get('X-Socket'))
  return Promise.resolve(answer(init.method ?? 'GET', path, init.body))
}) as unknown as typeof globalThis.fetch

const codec = {
  open: (_doc: string, _kind: string, data: Uint8Array) => Promise.resolve(data),
  seal: (_doc: string, _kind: string, data: Uint8Array) => Promise.resolve(data),
  reload: (doc: string) => Promise.resolve(void reloads.push(doc)),
  forget: () => {}
} as unknown as EncryptedCodec

const taken = (): string[] => requests.splice(0)
const soon = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0)

async function connected(follow: string[] | null = [SPACE]): Promise<{ transport: ServerTransport; socket: FakeSocket }> {
  const client = new ServerClient({ url: 'https://sync.example.org', tokens: { access: 'a', refresh: 'r' }, fetch, onTokens: () => {} })
  const transport = new ServerTransport(client, codec, null, ['socket'])
  transport.follow(follow)
  stops.push(transport.watch((kind, data) => events.push(data ? `${kind} ${data}` : kind)))
  await soon()
  const socket = FakeSocket.all.at(-1)!
  expect(transport.isLive).toBe(false)
  socket.hello()
  if (follow?.length) socket.watching()
  expect(transport.isLive).toBe(true)
  await transport.listDocs()
  if (follow === null) socket.watching()
  return { transport, socket }
}

describe('a sync over the socket', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('WebSocket', FakeSocket)
    FakeSocket.all = []
    FakeSocket.refuses = false
    docs = new Map([[DECK, ['one']], [SPACE, ['one', 'two']], [OTHER, ['one']]])
    role = 'write'
    tellsNumbers = false
    sockets = []
    requests = []
    reloads = []
    events = []
    stops = []
    whileReading = null
  })
  afterEach(() => {
    for (const stop of stops) stop()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('reads each document once, and then takes updates from the pushes without a request', async () => {
    const { transport, socket } = await connected()
    expect(socket.url).toBe('wss://sync.example.org/api/v1/socket?ticket=once')
    expect(socket.watches()).toEqual([[SPACE]])
    expect((await transport.pull(SPACE, null)).cursor).toBe('2')
    await transport.pull(DECK, '1')
    expect(taken()).toEqual(['GET /docs', 'GET /docs/space/updates?after=0', 'GET /docs/deck/updates?after=1'])

    await transport.listDocs()
    expect(await transport.pull(SPACE, '2')).toEqual({ updates: [], cursor: '2', sources: [] })
    socket.update(SPACE, 3, 'three')
    socket.update(SPACE, 4, 'four')
    const pulled = await transport.pull(SPACE, '2')
    expect(texts(pulled.updates)).toEqual(['three', 'four'])
    expect(pulled).toMatchObject({ cursor: '4', sources: ['#3', '#4'] })
    expect(taken()).toEqual([])
    expect(events).toEqual(['open', `doc ${SPACE}`, `doc ${SPACE}`])
  })

  it('keeps a pushed update until the cursor has passed it', async () => {
    const { transport, socket } = await connected()
    await transport.pull(SPACE, null)
    socket.update(SPACE, 3, 'three')
    expect(texts((await transport.pull(SPACE, '2')).updates)).toEqual(['three'])
    expect(texts((await transport.pull(SPACE, '2')).updates)).toEqual(['three'])
    expect((await transport.pull(SPACE, '3')).updates).toEqual([])
    expect(taken().filter((request) => request.includes('space'))).toHaveLength(1)
  })

  it('keeps an update that arrives while the document is being read', async () => {
    const { transport, socket } = await connected()
    whileReading = () => socket.update(SPACE, 3, 'three')
    expect((await transport.pull(SPACE, null)).cursor).toBe('2')
    taken()
    expect(texts((await transport.pull(SPACE, '2')).updates)).toEqual(['three'])
    expect(taken()).toEqual([])
  })

  it('asks the server for a gap, for a large update, and never takes one twice', async () => {
    const { transport, socket } = await connected()
    await transport.pull(SPACE, null)
    taken()
    docs.get(SPACE)!.push('three', 'four')
    socket.update(SPACE, 4, 'four')
    expect(texts((await transport.pull(SPACE, '2')).updates)).toEqual(['three', 'four'])
    expect(taken()).toEqual(['GET /docs/space/updates?after=2'])
    events = []
    socket.update(SPACE, 3, 'three')
    expect(events).toEqual([])
    expect((await transport.pull(SPACE, '4')).updates).toEqual([])
    expect(taken()).toEqual([])

    docs.get(SPACE)!.push('large')
    socket.update(SPACE, 5, '')
    expect(texts((await transport.pull(SPACE, '4')).updates)).toEqual(['large'])
    expect(taken()).toEqual(['GET /docs/space/updates?after=4'])
  })

  it('reads everything again after it was told that messages were dropped, and ignores late ones', async () => {
    const { transport, socket } = await connected()
    await transport.pull(SPACE, null)
    docs.get(SPACE)!.push('three')
    socket.tell(5)
    expect(events.at(-1)).toBe('behind')
    taken()
    await transport.listDocs()
    expect(texts((await transport.pull(SPACE, '2')).updates)).toEqual(['three'])
    expect(taken()).toEqual(['GET /docs', 'GET /docs/space/updates?after=2'])
    socket.update(SPACE, 3, 'three')
    expect(events.at(-1)).toBe('behind')
    expect((await transport.pull(SPACE, '3')).updates).toEqual([])
  })

  it('gives up holding very many updates and reads them from the server', async () => {
    const { transport, socket } = await connected()
    await transport.pull(SPACE, null)
    for (let seq = 3; seq < 103; seq++) {
      docs.get(SPACE)!.push(`${seq}`)
      socket.update(SPACE, seq, `${seq}`)
    }
    taken()
    expect((await transport.pull(SPACE, '2')).updates).toHaveLength(100)
    expect(taken()).toEqual(['GET /docs/space/updates?after=2'])
  })

  it('waits until the server follows a space before it reads it', async () => {
    const { transport, socket } = await connected([])
    transport.follow([SPACE])
    const pulled = transport.pull(SPACE, '2')
    await soon()
    expect(taken()).toEqual(['GET /docs'])
    socket.watching()
    await pulled
    expect(taken()).toEqual(['GET /docs/space/updates?after=2'])
  })

  it('takes only the answer with the number of its list, not a ping, for the answer', async () => {
    const { transport, socket } = await connected([])
    transport.follow([SPACE])
    let isRead = false
    const pulled = transport.pull(SPACE, '2').then(() => (isRead = true))
    socket.alive()
    socket.tell(6, [], socket.lists().at(-1)! + 1)
    await soon()
    expect([isRead, events]).toEqual([false, ['open']])
    socket.watching()
    await pulled
    expect(isRead).toBe(true)
  })

  it('reads a space again when it read it before the server followed it', async () => {
    const { transport, socket } = await connected([])
    transport.follow([SPACE])
    const pulled = transport.pull(SPACE, '2')
    await vi.advanceTimersByTimeAsync(1_000)
    await pulled
    docs.get(SPACE)!.push('three')
    events = []
    socket.watching()
    expect(events).toEqual([`doc ${SPACE}`])
    expect(texts((await transport.pull(SPACE, '2')).updates)).toEqual(['three'])
  })

  it('reads a space nobody has open once, and again when it is opened', async () => {
    const { transport, socket } = await connected([SPACE])
    await transport.pull(OTHER, '1')
    await transport.pull(OTHER, '1')
    expect(taken().filter((request) => request.includes('other'))).toHaveLength(1)
    docs.get(OTHER)!.push('two')
    transport.follow([OTHER])
    socket.watching()
    expect(socket.watches().at(-1)).toEqual([OTHER])
    expect(texts((await transport.pull(OTHER, '1')).updates)).toEqual(['two'])
  })

  it('still reads a closed space whose update had arrived, and one it is no longer a member of', async () => {
    const { transport, socket } = await connected()
    await transport.pull(SPACE, null)
    docs.get(SPACE)!.push('three')
    socket.update(SPACE, 3, 'three')
    transport.follow([])
    expect(texts((await transport.pull(SPACE, '2')).updates)).toEqual(['three'])
    docs.delete(SPACE)
    socket.tell(2, [SPACE])
    await transport.listDocs()
    expect((await transport.pull(SPACE, '3')).gone).toBe(true)
  })

  it('follows every space while the window never told which are open', async () => {
    const { transport, socket } = await connected(null)
    expect(socket.watches()).toEqual([[SPACE, OTHER].sort()])
    await transport.pull(OTHER, '1')
    socket.update(OTHER, 2, 'two')
    taken()
    expect(texts((await transport.pull(OTHER, '1')).updates)).toEqual(['two'])
    expect(taken()).toEqual([])
  })

  it('does not take its own updates back', async () => {
    const { transport, socket } = await connected()
    await transport.pull(SPACE, null)
    taken()
    expect(await transport.push(SPACE, bytes('mine'))).toBe(3)
    expect(await transport.pull(SPACE, '2')).toEqual({ updates: [], cursor: '3', sources: [] })
    docs.get(SPACE)!.push('theirs')
    expect(await transport.push(SPACE, bytes('mine too'))).toBe(5)
    socket.update(SPACE, 4, 'theirs')
    const pulled = await transport.pull(SPACE, '3')
    expect(texts(pulled.updates)).toEqual(['theirs'])
    expect(pulled.cursor).toBe('5')
    expect(taken()).toEqual(['POST /docs/space/updates', 'POST /docs/space/updates'])
  })

  it('names its socket with an upload, and none while the socket is closed', async () => {
    const { transport, socket } = await connected()
    await transport.push(SPACE, bytes('a'))
    socket.drop()
    await transport.push(SPACE, bytes('b'))
    expect(sockets).toEqual(['socket-1', null])
  })

  it('does not read a document whose number in the list it has, and still sees what comes later', async () => {
    tellsNumbers = true
    const { transport, socket } = await connected()
    await transport.pull(DECK, '1')
    await transport.pull(OTHER, '1')
    expect(taken()).toEqual(['GET /docs'])
    socket.update(DECK, 2, 'two')
    expect(texts((await transport.pull(DECK, '1')).updates)).toEqual(['two'])
    expect(taken()).toEqual([])
  })

  it('reads a document that changed between the list and the first read', async () => {
    tellsNumbers = true
    const { transport, socket } = await connected()
    docs.get(DECK)!.push('two')
    socket.update(DECK, 2, 'two')
    expect(texts((await transport.pull(DECK, '1')).updates)).toEqual(['two'])
  })

  it('reads an open space once the server follows it, whatever the list says', async () => {
    tellsNumbers = true
    const { transport } = await connected()
    docs.get(SPACE)!.push('three')
    expect(texts((await transport.pull(SPACE, '2')).updates)).toEqual(['three'])
  })

  it('reads a closed space with every sync while there is no socket', async () => {
    const { transport, socket } = await connected([])
    await transport.pull(OTHER, '1')
    docs.get(OTHER)!.push('two')
    expect((await transport.pull(OTHER, '1')).updates).toEqual([])
    socket.drop()
    await transport.listDocs()
    expect(texts((await transport.pull(OTHER, '1')).updates)).toEqual(['two'])
  })

  it('counts pushed and own updates, so that a snapshot still replaces many of them', async () => {
    role = 'owner'
    const { transport, socket } = await connected()
    await transport.pull(DECK, null)
    for (let seq = 2; seq < 100; seq++) {
      if (seq % 2) socket.update(DECK, seq, 'x')
      else await transport.push(DECK, bytes('x'))
      if (seq % 2) docs.get(DECK)!.push('x')
      await transport.pull(DECK, String(seq - 1))
    }
    expect(transport.wantsSnapshot(DECK)).toBe(false)
    await transport.push(DECK, bytes('x'))
    expect(transport.wantsSnapshot(DECK)).toBe(true)
  })

  it('reads the keys once, and again before the first write after members or keys changed', async () => {
    const { transport, socket } = await connected()
    await transport.push(SPACE, bytes('a'))
    await transport.listDocs()
    await transport.push(SPACE, bytes('b'))
    expect(reloads).toEqual([SPACE])
    socket.tell(2, [SPACE])
    await transport.push(SPACE, bytes('c'))
    expect(reloads).toEqual([SPACE, SPACE])
    expect(events.at(-1)).toBe(`changed ${SPACE}`)
  })

  it('reads the keys once more when they changed while it was reading them', async () => {
    const { transport, socket } = await connected()
    let isFirst = true
    const reload = vi.spyOn(codec, 'reload').mockImplementation((doc) => {
      reloads.push(doc)
      if (isFirst) socket.tell(2, [SPACE])
      isFirst = false
      return Promise.resolve()
    })
    await transport.push(SPACE, bytes('a'))
    expect(reloads).toEqual([SPACE, SPACE])
    reload.mockRestore()
  })

  it('sends presence over the socket, and with a request while it is closed', async () => {
    const { transport, socket } = await connected()
    taken()
    await transport.sendPresence(SPACE, bytes('here'))
    const from = createDecoder(socket.sent.at(-1)!)
    expect([readVarUint(from), readVarString(from), texts([readTailAsUint8Array(from)])[0]]).toEqual([2, SPACE, 'here'])
    expect(taken()).toEqual([])
    socket.drop()
    expect(transport.isLive).toBe(false)
    await transport.sendPresence(SPACE, bytes('here'))
    expect(taken()).toEqual(['POST /docs/space/presence'])
    socket.tell(3, [SPACE, 'bob'], null, bytes('{"here":true}'))
  })

  it('tells the presence of others', async () => {
    const { socket } = await connected()
    socket.tell(3, [SPACE, 'bob'], null, bytes('{"here":true,"on":"n1"}'))
    await soon()
    expect(events.at(-1)).toBe(`presence ${JSON.stringify({ doc: SPACE, from: 'bob', card: null, here: true, on: 'n1' })}`)
  })

  it('connects again when the server says nothing for a minute, and then trusts nothing from before', async () => {
    const { transport, socket } = await connected()
    await transport.pull(SPACE, null)
    await vi.advanceTimersByTimeAsync(59_000)
    expect(FakeSocket.all).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(FakeSocket.all).toHaveLength(2)
    expect(transport.isLive).toBe(false)
    const next = FakeSocket.all[1]
    next.hello()
    expect(next.watches()).toEqual([[SPACE]])
    next.watching()
    docs.get(SPACE)!.push('three')
    taken()
    await transport.listDocs()
    expect(texts((await transport.pull(SPACE, '2')).updates)).toEqual(['three'])
    expect(taken()).toEqual(['GET /docs', 'GET /docs/space/updates?after=2'])
    expect(socket.readyState).toBe(3)
  })

  it('uses the event stream when a proxy lets no socket through', async () => {
    FakeSocket.refuses = true
    const client = new ServerClient({ url: 'https://sync.example.org', tokens: { access: 'a', refresh: 'r' }, fetch, onTokens: () => {} })
    const transport = new ServerTransport(client, codec, null, ['socket'])
    stops.push(transport.watch((kind) => events.push(kind)))
    await vi.advanceTimersByTimeAsync(30_000)
    expect(FakeSocket.all).toHaveLength(3)
    expect(taken()).toEqual(['events'])
    expect(events).toEqual(['open'])
    expect(transport.isLive).toBe(false)
  })

  it('refreshes everything when asked to', async () => {
    const { transport } = await connected([])
    await transport.pull(SPACE, '2')
    transport.refresh()
    taken()
    await transport.listDocs()
    await transport.pull(SPACE, '2')
    expect(taken()).toEqual(['GET /docs', 'GET /docs/space/updates?after=2'])
  })
})
