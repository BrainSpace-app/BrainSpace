import { createHash } from 'node:crypto'
import { DELETE_SPACE_FEATURE, MEMBER_PROOF_FEATURE, REQUIRED_FEATURES, SHARED_SPACES_FEATURES } from '../server'

type Role = 'owner' | 'write' | 'read'

interface FakeLink {
  id: string
  doc: string
  role: 'read' | 'write'
  proofHash: string
  data: string
  createdAt: string
  expiresAt: string | null
  usesLeft: number | null
}

interface FakeDoc {
  owner: string
  members: Map<string, { role: Role; state: 'member' | 'invited'; deckName: string; proof?: string }>
  keys: { id: string; wrapped: Map<string, string> }[]
  updates: { seq: number; data: Uint8Array }[]
  media: Map<string, Uint8Array>
}

const text = (body: RequestInit['body']): string => (typeof body === 'string' ? body : new TextDecoder().decode(body as Uint8Array))
const bytes = (body: RequestInit['body']): Uint8Array => (typeof body === 'string' ? new TextEncoder().encode(body) : new Uint8Array(body as Uint8Array))
const placeOf = (id: string, user: string): string => (id === 'user' ? `user/${user}` : id)

function framed(updates: FakeDoc['updates']): Response {
  const out = new Uint8Array(updates.reduce((size, { data }) => size + 12 + data.length, 0))
  const view = new DataView(out.buffer)
  let at = 0
  for (const { seq, data } of updates) {
    view.setBigUint64(at, BigInt(seq))
    view.setUint32(at + 8, data.length)
    out.set(data, at + 12)
    at += 12 + data.length
  }
  return new Response(out)
}

const reply = (status: number, body?: unknown): Response => new Response(body === undefined ? null : JSON.stringify(body), { status })

export class FakeSpaceServer {
  readonly url = 'https://sync.example.org'
  readonly docs = new Map<string, FakeDoc>()
  readonly links = new Map<string, FakeLink>()
  readonly vaults = new Map<string, string>()
  readonly requests: { user: string; line: string }[] = []
  readonly presence: { user: string; doc: string }[] = []
  features = [...REQUIRED_FEATURES, ...SHARED_SPACES_FEATURES, MEMBER_PROOF_FEATURE, DELETE_SPACE_FEATURE]
  readonly ownCopies = new Set<string>()
  offline = false
  fail: (line: string) => 'before' | 'after' | null = () => null
  beforeJoin: () => void = () => {}

  has(doc: string, name: string): boolean {
    return this.docs.get(doc)?.members.get(name)?.state === 'member'
  }

  create(doc: string, owner: string): void {
    if (!this.docs.has(doc)) this.docs.set(doc, { owner, members: new Map([[owner, { role: 'owner', state: 'member', deckName: '' }]]), keys: [], updates: [], media: new Map() })
  }

  readonly fetch = (async (input: string, init?: RequestInit) => {
    const url = new URL(input)
    const method = init?.method ?? 'GET'
    const user = new Headers(init?.headers).get('Authorization')?.replace('Bearer ', '') ?? ''
    const line = `${method} ${url.pathname.replace('/api/v1', '')}`
    this.requests.push({ user, line })
    if (this.offline) throw new Error('offline')
    if (url.origin !== this.url) throw new Error(`a request to ${url.origin}`)
    const failure = this.fail(line)
    if (failure === 'before') throw new Error('connection lost')
    const response = this.answer(method, url.pathname.replace('/api/v1', '').split('/').slice(1).map(decodeURIComponent), user, init ?? {}, url.searchParams)
    if (failure === 'after') throw new Error('connection lost')
    return Promise.resolve(response)
  }) as typeof fetch

  private answer(method: string, path: string[], user: string, init: RequestInit, query: URLSearchParams): Response {
    if (path[0] === 'info') return reply(200, { name: 'brainspace-sync', api: 1, features: this.features, auth: { local: true } })
    if (path[0] === 'keys') return this.vault(method, user, init)
    if (path[0] === 'users') return this.key(path[1])
    if (path[0] === 'links') return this.link(method, path, user, init)
    if (path[0] === 'invitations') return this.invitation(path, user)
    if (path[0] === 'docs') return path.length === 1 ? this.list(user) : this.doc(method, path, user, init, query)
    return reply(404, {})
  }

  private vault(method: string, user: string, init: RequestInit): Response {
    if (method === 'PUT') {
      this.vaults.set(user, text(init.body))
      return reply(204)
    }
    const stored = this.vaults.get(user)
    return stored ? new Response(stored) : reply(404, {})
  }

  private key(name: string): Response {
    const stored = this.vaults.get(name.toLowerCase())
    return stored ? reply(200, { name: name.toLowerCase(), publicKey: (JSON.parse(stored) as { publicKey: string }).publicKey, keyVersion: 1 }) : reply(404, {})
  }

  private list(user: string): Response {
    const own = [...this.ownCopies].filter((copy) => copy.startsWith(`${user} `)).map((copy) => ({ id: copy.split(' ')[1], role: 'owner', owner: user, seq: 1 }))
    return reply(200, own.concat([...this.docs].flatMap(([id, doc]) => (this.has(id, user) ? [{ id: id.replace(/\/.*/, ''), role: doc.members.get(user)!.role, owner: doc.owner, seq: 0 }] : []))))
  }

  private doc(method: string, [, given, part, name, what]: string[], user: string, init: RequestInit, query: URLSearchParams): Response {
    const id = placeOf(given, user)
    if ((part === 'keys' && method === 'PUT') || (part === 'updates' && method === 'POST')) this.create(id, user)
    const doc = this.docs.get(id)
    if (!doc || !this.has(id, user)) return reply(404, {})
    if (method !== 'GET' && ['updates', 'media', 'snapshot'].includes(part) && name !== 'query' && doc.members.get(user)!.role === 'read') return reply(403, {})
    if (part === 'updates') {
      if (method === 'GET') return framed(doc.updates.filter(({ seq }) => seq > Number(query.get('after'))))
      const seq = (doc.updates.at(-1)?.seq ?? 0) + 1
      doc.updates.push({ seq, data: bytes(init.body) })
      return reply(200, { seq })
    }
    if (part === 'snapshot') {
      const upto = Number(query.get('upto'))
      doc.updates = [{ seq: upto, data: bytes(init.body) }, ...doc.updates.filter(({ seq }) => seq > upto)]
      return reply(204)
    }
    if (part === 'presence') {
      this.presence.push({ user, doc: id })
      return reply(204)
    }
    if (part === 'media') {
      if (name === 'query') return reply(200, (JSON.parse(text(init.body)) as string[]).filter((media) => doc.media.has(media)))
      if (method === 'PUT') doc.media.set(name, bytes(init.body))
      if (method === 'DELETE') doc.media.delete(name)
      if (method !== 'GET') return reply(204)
      const media = doc.media.get(name)
      return media ? new Response(new Uint8Array(media)) : reply(404, {})
    }
    const owner = doc.owner === user
    if (!part && method === 'DELETE') {
      if (!owner) return reply(403, {})
      this.docs.delete(id)
      return reply(204)
    }
    if (part === 'keys') {
      if (method === 'GET') return reply(200, [...doc.keys].reverse().flatMap((key) => (key.wrapped.has(user) ? [{ id: key.id, wrapped: key.wrapped.get(user) }] : [])))
      const key = doc.keys.find((known) => known.id === name) ?? { id: name, wrapped: new Map<string, string>() }
      if (!doc.keys.includes(key)) doc.keys.push(key)
      for (const [member, wrapped] of Object.entries(JSON.parse(text(init.body)) as Record<string, string>)) key.wrapped.set(member, wrapped)
      return reply(204)
    }
    if (part === 'members') {
      if (method === 'GET') return reply(200, [...doc.members].filter(([, m]) => owner || m.state === 'member').map(([member, { role, state, proof }]) => ({ name: member, role, state, ...(owner && proof ? { proof } : {}) })))
      if (!owner && !(method === 'DELETE' && name === user)) return reply(403, {})
      if (method === 'DELETE') {
        if (!doc.members.delete(name)) return reply(404, {})
        for (const [link, { doc: of }] of this.links) if (of === id && name !== user) this.links.delete(link)
        return reply(204)
      }
      if (what === 'proof') {
        doc.members.get(name)!.proof = (JSON.parse(text(init.body)) as { proof: string }).proof
        return reply(204)
      }
      const body = JSON.parse(text(init.body)) as { role: Role; keys: { id: string; wrapped: string }[]; deckName?: string }
      const before = doc.members.get(name)
      if (before?.role === 'write' && body.role === 'read') for (const [link, { doc: of, role }] of this.links) if (of === id && role === 'write') this.links.delete(link)
      doc.members.set(name, { role: body.role, state: before?.state ?? (query.get('invite') ? 'invited' : 'member'), deckName: body.deckName ?? '' })
      for (const { id: key, wrapped } of body.keys) doc.keys.find((known) => known.id === key)?.wrapped.set(name, wrapped)
      return before?.state === 'member' ? reply(204) : reply(202, { state: 'invited' })
    }
    if (part !== 'links') return reply(404, {})
    if (!owner) return reply(403, {})
    if (method === 'GET') return reply(200, [...this.links.values()].filter((link) => link.doc === id).map(({ id: link, role, createdAt, expiresAt, usesLeft }) => ({ id: link, role, createdAt, expiresAt, usesLeft })))
    if (method === 'DELETE') return reply(this.links.delete(name) ? 204 : 404)
    const { uses, ...body } = JSON.parse(text(init.body)) as Omit<FakeLink, 'id' | 'doc' | 'createdAt' | 'usesLeft'> & { uses: number | null }
    this.links.set(name, { ...body, id: name, doc: id, createdAt: '2026-03-10T11:00:00Z', usesLeft: uses })
    return reply(201)
  }

  private link(method: string, [, id, what]: string[], user: string, init: RequestInit): Response {
    const link = this.links.get(id)
    if (what === 'join') this.beforeJoin()
    const body = method === 'POST' ? (JSON.parse(text(init.body)) as { proof: string; keys: { id: string; wrapped: string }[]; memberProof?: string }) : null
    const proof = body?.proof ?? new Headers(init.headers).get('X-Link-Proof') ?? ''
    if (!link || link.usesLeft === 0 || createHash('sha256').update(proof).digest('hex') !== link.proofHash) return reply(404, { error: 'not found' })
    const doc = this.docs.get(link.doc)!
    if (!body) return reply(200, { doc: link.doc, owner: doc.owner, role: link.role, expiresAt: link.expiresAt, data: link.data, member: this.has(link.doc, user) })
    if (this.ownCopies.has(`${user} ${link.doc}`)) return reply(409, {})
    if (!body.keys.some((key) => key.id === doc.keys.at(-1)!.id)) return reply(409, {})
    if (!this.has(link.doc, user)) {
      doc.members.set(user, { role: link.role, state: 'member', deckName: '', ...(this.features.includes(MEMBER_PROOF_FEATURE) ? { proof: body.memberProof } : {}) })
      if (link.usesLeft !== null) link.usesLeft--
    }
    for (const { id: key, wrapped } of body.keys) doc.keys.find((known) => known.id === key)?.wrapped.set(user, wrapped)
    return reply(200, { doc: link.doc, owner: doc.owner, role: link.role })
  }

  private invitation([, owner, id, what]: string[], user: string): Response {
    if (what === 'accept') {
      const invited = this.docs.get(id)?.members.get(user)
      if (!invited || this.docs.get(id)!.owner !== owner) return reply(404, {})
      invited.state = 'member'
      return reply(204)
    }
    return reply(200, [...this.docs].flatMap(([doc, { owner: from, members }]) => {
      const mine = members.get(user)
      return mine?.state === 'invited' ? [{ doc, owner: from, role: mine.role, invitedAt: 1, deckName: mine.deckName }] : []
    }))
  }
}
