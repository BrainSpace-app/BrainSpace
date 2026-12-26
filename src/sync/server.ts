import { hexToBytes } from '@noble/hashes/utils.js'
import { fromBase64, toBase64 } from '../shared/base64'
import { serverUrl } from './address'
import { EncryptedCodec, fingerprint, wrapNameForUser, type KeyStore, type VaultStore } from './crypto'
import type { BlobKind } from './files'
import { ServerSocket } from './serverSocket'
import { fromBase64 as decodeLinkData, isSharedDoc, LINK_DATA_LIMIT } from './spaceLinks'
import type { Pulled, SyncTransport } from './transport'
import { sha256 } from './transport'

// BrainSpace's own sync server (github.com/BrainSpace-app/BrainSpace-Server) as a sync target, with fetch only. The
// server stores what the apps encrypt: it never sees a card, an image or a key in the clear. Its API is described in
// that repository's openapi.yaml.

export { serverUrl }

/** The server API this app speaks; a server with another one cannot be used. Abilities added later are features. */
export const SERVER_API = 1

/**
 * The abilities this app needs from a sync server. A server without one of them is too old: connecting refuses it
 * and says so.
 */
export const REQUIRED_FEATURES = [
  'share',
  'events',
  'snapshot-owner',
  'events-ticket',
  'sessions',
  'logout-all',
  'login-hint',
  'oidc-available',
  'identities',
  'account',
  'registration-mode',
  'collab',
  'presence',
  'write-limits',
  'transfer-ownership',
  'invitation-name'
]

export const SHARED_SPACES_FEATURES = ['shared-spaces', 'share-links']
export const MEMBER_PROOF_FEATURE = 'member-proof'
export const DELETE_SPACE_FEATURE = 'doc-delete'

/** The required abilities the server does not list. */
export const missingFeatures = (features: readonly string[]): string[] => REQUIRED_FEATURES.filter((f) => !features.includes(f))

/** The error for a server that lacks required abilities, or null when it has them all. */
export function tooOld(features: readonly string[]): Error | null {
  const missing = missingFeatures(features)
  return missing.length ? new Error(`This sync server is too old for this BrainSpace (it lacks ${missing.join(', ')}). Ask whoever runs it to update it.`) : null
}

export interface Tokens {
  access: string
  refresh: string
}

/** What a server says about itself before anyone signs in. */
export interface ServerInfo {
  /** The address as it is used from now on. */
  url: string
  local: boolean
  registration: boolean
  /** Who may create an account with a password: `open`, `invite`, `approval` or `closed`; null without the feature `registration-mode`. */
  registrationMode: string | null
  /** The OpenID Connect providers users can sign in with. */
  providers: Provider[]
  /** What the server can do beyond its API version, e.g. `share`. */
  features: string[]
}

/** An OpenID Connect provider one can sign in with. */
export interface Provider {
  id: string
  name: string
  /** False while the server could not reach the provider; without the feature `oidc-available` every provider counts as available. */
  available: boolean
}

/** Thrown when the server no longer accepts this device's sign-in: the user has to sign in again. */
export class ServerRefused extends Error {}

export class SignedOutError extends ServerRefused {
  constructor() {
    super('This device is signed out of the sync server. Sign in again to keep syncing.')
  }
}

/** How long to wait after a 429: `Retry-After` in seconds or as an HTTP date, else 60 seconds. */
export function retryAfter(response: Response, now = Date.now()): number {
  const value = response.headers.get('Retry-After')?.trim() ?? ''
  if (/^\d+$/.test(value)) return Number(value)
  const at = Date.parse(value)
  return Number.isNaN(at) ? 60 : Math.max(0, Math.ceil((at - now) / 1000))
}

const unreachable = (e: unknown): Error => new Error(`The sync server cannot be reached: ${e instanceof Error ? e.message : String(e)}`, { cause: e })

/** Asks a server what it is and how one signs in. */
export async function serverInfo(address: string, request: typeof fetch = fetch): Promise<ServerInfo> {
  const url = serverUrl(address)
  let response: Response
  try {
    response = await request(`${url}/api/v1/info`)
  } catch (e) {
    throw unreachable(e)
  }
  type Info = {
    name?: string
    api?: unknown
    features?: unknown
    auth?: { local?: boolean; registration?: boolean; registrationMode?: string; oidc?: { id?: string; name?: string; available?: boolean }[] }
  }
  const info = response.ok ? ((await response.json().catch(() => null)) as Info | null) : null
  if (info?.name !== 'brainspace-sync') throw new Error('There is no BrainSpace sync server at this address.')
  const api = typeof info.api === 'number' && Number.isInteger(info.api) ? info.api : null
  if (api === null) throw new Error('This sync server does not say which API it speaks, so BrainSpace cannot use it.')
  if (api > SERVER_API) throw new Error('This sync server is newer than this BrainSpace. Update BrainSpace to use it.')
  if (api < SERVER_API) throw new Error('This sync server is older than this BrainSpace. Ask whoever runs it to update it.')
  const features = Array.isArray(info.features) ? info.features.filter((f): f is string => typeof f === 'string') : []
  const providers = (info.auth?.oidc ?? []).map((p) => ({ id: p.id ?? p.name ?? '', name: p.name ?? p.id ?? '', available: p.available ?? true }))
  return { url, local: !!info.auth?.local, registration: !!info.auth?.registration, registrationMode: info.auth?.registrationMode ?? null, providers, features }
}

// --- signing in (authorization code with PKCE) ---

const base64url = (data: Uint8Array): string => toBase64(data).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

/** A sign-in the app starts: the page to open, and what turns the server's answer into tokens. */
export interface SignIn {
  /** The server's sign-in page, to open in a window. */
  page: string
  state: string
  /** Exchanges the code the server sent back to `redirectUri`. */
  finish(code: string): Promise<Tokens>
}

/** The client id the server knows BrainSpace apps by. */
const CLIENT_ID = 'brainspace'

export async function startSignIn(url: string, redirectUri: string, request: typeof fetch = fetch, deviceName?: string, loginHint?: string): Promise<SignIn> {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const state = base64url(crypto.getRandomValues(new Uint8Array(16)))
  const challenge = base64url(hexToBytes(await sha256(new TextEncoder().encode(verifier))))
  const query = new URLSearchParams({ response_type: 'code', client_id: CLIENT_ID, redirect_uri: redirectUri, state, code_challenge: challenge, code_challenge_method: 'S256' })
  // the account to sign in again: the page shows it, and a provider gets it when it is an email address
  if (loginHint) query.set('login_hint', loginHint)
  return {
    page: `${url}/authorize?${query.toString()}`,
    state,
    finish: (code) => tokenRequest(url, { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectUri }, request, deviceName)
  }
}

async function tokenRequest(url: string, form: Record<string, string>, request: typeof fetch, deviceName?: string): Promise<Tokens> {
  let response: Response
  try {
    response = await request(`${url}/token`, {
      method: 'POST',
      // a redirect could carry the form with the refresh token or the code elsewhere, or without TLS
      redirect: 'error',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: CLIENT_ID, ...(deviceName ? { device_name: deviceName } : {}), ...form }).toString()
    })
  } catch (e) {
    throw unreachable(e)
  }
  if (response.status === 400) throw new SignedOutError()
  if (!response.ok) throw new Error(`The sync server answered ${response.status} when signing in.`)
  const tokens = (await response.json()) as { access_token: string; refresh_token: string }
  return { access: tokens.access_token, refresh: tokens.refresh_token }
}

// --- requests ---

export interface ClientOptions {
  url: string
  tokens: Tokens
  /** Called with the new tokens whenever they were renewed, to keep them. */
  onTokens: (tokens: Tokens) => void
  /** This device's name, sent when the tokens are renewed, so the server's list of sign-ins names it. */
  deviceName?: string
  fetch?: typeof fetch
}

/**
 * Renewals by the refresh token they spend, across clients: the server takes a refresh token once and ends the
 * sign-in when it sees it again, so every client that holds it waits for the one exchange and takes its tokens.
 * Kept for a while after they are done, for a client that still holds the old token.
 */
const renewals = new Map<string, Promise<Tokens>>()
const KEPT_RENEWALS = 32

function renewOnce(key: string, exchange: () => Promise<Tokens>): Promise<Tokens> {
  const known = renewals.get(key)
  if (known) return known
  const renewal = exchange()
  renewals.set(key, renewal)
  renewal.catch(() => renewals.delete(key))
  while (renewals.size > KEPT_RENEWALS) renewals.delete(renewals.keys().next().value!)
  return renewal
}

/** Requests to the server's API as the signed-in user; renews the access token when it has run out. */
export class ServerClient {
  private tokens: Tokens
  private readonly request: typeof fetch

  constructor(private readonly options: ClientOptions) {
    this.tokens = options.tokens
    this.request = options.fetch ?? fetch
  }

  get url(): string {
    return this.options.url
  }

  /** Renews the tokens; follows the renewals other clients made of the same sign-in until it holds the newest. */
  private async renew(): Promise<void> {
    for (;;) {
      const spent = this.tokens.refresh
      const key = `${this.options.url}\n${spent}`
      const done = renewals.has(key)
      const tokens = await renewOnce(key, () => tokenRequest(this.options.url, { grant_type: 'refresh_token', refresh_token: spent }, this.request, this.options.deviceName))
      if (this.tokens.refresh === spent) {
        this.tokens = tokens
        this.options.onTokens(tokens)
      }
      if (!done || !renewals.has(`${this.options.url}\n${this.tokens.refresh}`)) return
    }
  }

  /** A request to /api/v1; the answer whatever its status, except that a sign-in that ended is an error. */
  async call(method: string, path: string, init: { body?: Uint8Array | string; headers?: Record<string, string>; signal?: AbortSignal; /** Sends no Authorization header, for the event stream's ticket. */ noAuth?: boolean } = {}): Promise<Response> {
    const send = async (): Promise<Response> => {
      try {
        return await this.request(`${this.options.url}/api/v1${path}`, {
          method,
          headers: init.noAuth ? { ...init.headers } : { Authorization: `Bearer ${this.tokens.access}`, ...init.headers },
          body: init.body as Uint8Array<ArrayBuffer> | string | undefined,
          signal: init.signal,
          redirect: 'error'
        })
      } catch (e) {
        if (init.signal?.aborted) throw e
        throw unreachable(e)
      }
    }
    let response = await send()
    if (!init.noAuth && response.status === 401) {
      await this.renew()
      response = await send()
      if (response.status === 401) throw new SignedOutError()
    }
    return response
  }

  /** The answer's JSON; any status but `ok` (and the ones named in `allow`, which give null) is an error. */
  async json<T>(method: string, path: string, body?: unknown, allow: number[] = []): Promise<T | null> {
    const response = await this.call(method, path, body === undefined ? {} : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })
    if (allow.includes(response.status)) return null
    if (!response.ok) throw await problem(response)
    return response.status === 204 ? null : ((await response.json()) as T)
  }

  async signOut(): Promise<void> {
    await this.call('POST', '/logout').catch(() => {})
  }
}

/** The server's own words for what went wrong. */
async function problem(response: Response): Promise<Error> {
  const body = (await response.json().catch(() => null)) as { error?: string } | null
  const said = body?.error ? `: ${body.error}` : ''
  if (response.status === 507) return new Error(`The storage on the sync server is full${said}.`)
  if (response.status === 413) return new Error('This is too large for the sync server (a single image or a very large change).')
  const text = `The sync server answered ${response.status}${said}.`
  return response.status < 500 ? new ServerRefused(text) : new Error(text)
}

export interface Account {
  name: string
  email: string
  usedBytes: number
  quotaBytes: number
}

export const account = async (client: ServerClient): Promise<Account> => (await client.json<Account>('GET', '/me'))!

// --- the account's sign-ins (feature `sessions`) ---

/** One sign-in of the account on the server. */
export interface Session {
  id: string
  /** The `device_name` the app sent, empty when it sent none. */
  name: string
  createdAt: string | null
  lastUsedAt: string | null
  /** When the sign-in ends however often it is renewed. */
  endsAt: string
  /** The sign-in this request comes from. */
  current: boolean
}

/** The account's sign-ins, the most recently used first. */
export const sessions = async (client: ServerClient): Promise<Session[]> => (await client.json<Session[]>('GET', '/sessions')) ?? []

/** Ends one sign-in of the account, e.g. of a lost device; its tokens stop working. */
export const endSession = async (client: ServerClient, id: string): Promise<void> => {
  await client.json('DELETE', `/sessions/${encodeURIComponent(id)}`, undefined, [404])
}

/** Ends every sign-in of the account, this one too (feature `logout-all`). */
export const logoutAll = async (client: ServerClient): Promise<void> => {
  await client.json('POST', '/logout/all')
}

// --- the account's ways to sign in (feature `identities`) ---

/** A provider identity linked to the account. */
export interface Identity {
  /** Names the identity for DELETE; it does not show the provider's subject. */
  id: string
  provider: string
  name: string
  issuer: string
}

/** How the account signs in: whether it has a password, and the linked provider identities. */
export const identities = async (client: ServerClient): Promise<{ password: boolean; identities: Identity[] }> =>
  (await client.json<{ password: boolean; identities: Identity[] }>('GET', '/account/identities')) ?? { password: false, identities: [] }

/** A link that ties an identity at `provider` to this account, to open in a browser; it works once, for 10 minutes. */
export const linkIdentity = async (client: ServerClient, provider: string): Promise<string> => ((await client.json<{ url: string }>('POST', `/account/identities/${encodeURIComponent(provider)}`)) as { url: string }).url

/** A link that unlinks the identity `id`, to open in a browser; 409 when it is the account's last way to sign in. */
export const unlinkIdentity = async (client: ServerClient, id: string): Promise<string> => {
  const response = await client.call('DELETE', `/account/identities/${encodeURIComponent(id)}`)
  if (response.status === 409) throw new Error(`That is the account's last way to sign in. Set a password or link another provider first.`)
  if (!response.ok && response.status !== 404) throw await problem(response)
  return ((await response.json()) as { url: string }).url
}

/** Changes the account's password; its other sign-ins end. */
export const changeAccountPassword = async (client: ServerClient, current: string, password: string): Promise<void> => {
  const response = await client.call('PUT', '/account/password', { body: JSON.stringify({ current, password }), headers: { 'Content-Type': 'application/json' } })
  if (response.status === 403) throw new Error('The current password is wrong.')
  if (response.status === 409) throw new Error('The account has no password yet. Set one through a link first (POST /api/v1/account/password/link).')
  if (!response.ok) throw await problem(response)
}

/** A link that sets a first password for an account without one, to open in a browser. */
export const passwordLink = async (client: ServerClient): Promise<string> => ((await client.json<{ url: string }>('POST', '/account/password/link')) as { url: string }).url

// --- the account's storage (feature `account`) ---

/** What the account's own decks hold on the server, the total and the quota. */
export interface Storage {
  usedBytes: number
  /** 0 for no limit. */
  quotaBytes: number
  decks: { id: string; bytes: number }[]
}

export const storage = async (client: ServerClient): Promise<Storage> => (await client.json<Storage>('GET', '/account/storage')) ?? { usedBytes: 0, quotaBytes: 0, decks: [] }

// --- the user's keys and the documents' keys ---

/** The user's keys on the server: replaced only by who has read the current ones, so two devices setting up at once cannot overwrite each other. */
export function serverVault(client: ServerClient): VaultStore {
  let etag: string | null = null
  return {
    async read() {
      const response = await client.call('GET', '/keys')
      if (response.status === 404) return null
      if (!response.ok) throw await problem(response)
      const data = new Uint8Array(await response.arrayBuffer())
      etag = `"${await sha256(data)}"`
      return data
    },
    async write(data) {
      const response = await client.call('PUT', '/keys', { body: data, headers: { 'Content-Type': 'application/json', ...(etag ? { 'If-Match': etag } : {}) } })
      if (response.status === 412) throw new Error('The keys on the sync server were changed by another device meanwhile. Try again.')
      if (!response.ok) throw await problem(response)
      etag = `"${await sha256(data)}"`
    }
  }
}

/** The documents' keys on the server: each member has their own wrapped copies, the newest first. */
export function serverKeys(client: ServerClient, user: string, mayMakeKey: (doc: string) => boolean = () => true): KeyStore {
  const known = new Map<string, Map<string, Uint8Array>>()
  const fetchKeys = async (doc: string): Promise<Map<string, Uint8Array>> => {
    const list = (await client.json<{ id: string; wrapped: string }[]>('GET', `/docs/${doc}/keys`, undefined, [404])) ?? []
    const keys = new Map(list.map((k) => [k.id, fromBase64(k.wrapped)]))
    known.set(doc, keys)
    return keys
  }
  return {
    list: async (doc) => [...(await fetchKeys(doc)).keys()],
    read: async (doc, id) => known.get(doc)?.get(id) ?? (await fetchKeys(doc)).get(id) ?? null,
    write: async (doc, id, wrapped) => {
      if (!mayMakeKey(doc)) throw new NoLongerMember()
      await client.json('PUT', `/docs/${doc}/keys/${id}`, { [user]: toBase64(wrapped) })
    }
  }
}

// --- the transport ---

export interface SpaceGuard {
  user: string
  ownerOf(doc: string): string | null
  mayCreate(doc: string): boolean
}

export class NoLongerMember extends Error {
  constructor() {
    super('You are no longer a member of this shared space. What you have of it stays on this device.')
    this.name = 'NoLongerMember'
  }
}

const OWNER_KNOWN_MS = 5_000

/** A document holds this many updates on the server before a device replaces them by a snapshot. */
const SNAPSHOT_AFTER = 100
const SILENT_STREAM_MS = 60_000
const MOST_WATCHED = 200
const MOST_HELD = 64
const WATCHING_WITHIN_MS = 1_000

export const SOCKET_FEATURE = 'socket'

interface Feed {
  isComplete: boolean
  head: number
  held: Map<number, Uint8Array | null>
}

type OnEvent = (kind: string, data?: string) => void

export class ServerTransport implements SyncTransport {
  readonly decidesAccess = true
  /** Updates of the last sync that could not be opened; they are tried again the next time. */
  readonly problems: string[] = []
  private readonly roles = new Map<string, string>()
  private readonly owners = new Map<string, string>()
  /** Per document: how far it was read in this session, and how many updates the server holds. */
  private readonly read = new Map<string, { seq: number; count: number }>()

  private readonly newest = new Map<string, number>()
  readonly atOnce = 6

  constructor(
    private readonly client: ServerClient,
    private readonly codec: EncryptedCodec,
    private readonly guard: SpaceGuard | null = null,
    private readonly features: readonly string[] = []
  ) {}

  private socket: ServerSocket | null = null
  private isOpen = false
  private socketId = ''
  private areRolesStale = true
  private readingRoles: Promise<void> | null = null
  private readonly feeds = new Map<string, Feed>()
  private followed: ReadonlySet<string> | null = null
  private readonly caughtUp = new Set<string>()
  private asked: readonly string[] = []
  private readonly watched = new Set<string>()
  private watching: { done: Promise<void>; settle: () => void } | null = null

  get isLive(): boolean {
    return this.isOpen
  }

  follow(spaces: readonly string[] | null): void {
    this.followed = spaces && new Set(spaces)
    this.askToWatch()
  }

  refresh(): void {
    this.caughtUp.clear()
    this.distrust()
  }

  private distrust(): void {
    this.areRolesStale = true
    this.newest.clear()
    this.feeds.clear()
    this.keysRead.clear()
  }

  private askToWatch(): void {
    if (!this.socket || !this.isOpen) return
    const docs = [...(this.followed ?? this.roles.keys())].filter(isSharedDoc).slice(0, MOST_WATCHED).sort()
    if (docs.join() === this.asked.join()) return
    const added = docs.filter((doc) => !this.asked.includes(doc))
    for (const doc of this.asked) if (!docs.includes(doc)) this.stopWatching(doc)
    this.asked = docs
    if (added.length) this.awaitWatching()
    this.socket.watch(docs, added)
  }

  private awaitWatching(): void {
    this.watching?.settle()
    let settle = (): void => {}
    const done = new Promise<void>((resolve) => (settle = resolve))
    setTimeout(settle, WATCHING_WITHIN_MS)
    this.watching = { done, settle }
  }

  private stopWatching(doc: string): void {
    this.watched.delete(doc)
    if ((this.feeds.get(doc)?.head ?? 0) > (this.read.get(doc)?.seq ?? 0)) this.caughtUp.delete(doc)
    this.feeds.delete(doc)
  }

  private startFeed(doc: string): Feed {
    const feed: Feed = { isComplete: false, head: 0, held: new Map() }
    this.feeds.set(doc, feed)
    return feed
  }

  private hold(doc: string, seq: number, update: Uint8Array | null): void {
    const feed = this.feeds.get(doc)
    if (!feed) return
    feed.head = Math.max(feed.head, seq)
    feed.held.set(seq, update)
    if (feed.held.size > MOST_HELD) this.feeds.delete(doc)
  }

  private advance(doc: string, seq: number): void {
    const read = this.read.get(doc)
    if (read?.seq !== seq - 1) return
    read.seq = seq
    read.count++
  }

  private async pullHeld(doc: string, cursor: string | null): Promise<Pulled | null> {
    const feed = this.feeds.get(doc)
    const start = Number(cursor ?? 0)
    if (!this.isOpen || !feed?.isComplete || start > feed.head || (cursor !== null && !this.roles.has(doc))) return null
    const { head, held } = feed
    for (const seq of held.keys()) if (seq <= start) held.delete(seq)
    for (let seq = start + 1; seq <= head; seq++) if (held.get(seq)?.length === 0 || !held.has(seq)) return null
    const updates: Uint8Array[] = []
    const sources: string[] = []
    let seq = start
    while (seq < head) {
      const sealed = held.get(seq + 1)
      const opened = sealed && (await this.codec.open(doc, 'update', sealed))
      if (sealed && !opened) {
        this.problems.push(`${doc} #${seq + 1}`)
        break
      }
      seq++
      if (opened) {
        updates.push(opened)
        sources.push(`#${seq}`)
      }
      this.advance(doc, seq)
    }
    return { updates, cursor: seq ? String(seq) : cursor, sources }
  }

  private noteNewest(doc: string, seq: number): void {
    this.newest.set(doc, Math.max(this.newest.get(doc) ?? 0, seq))
  }

  private takeNewest(doc: string): number | undefined {
    const newest = this.newest.get(doc)
    if (!this.isOpen) this.newest.delete(doc)
    else if (isSharedDoc(doc)) {
      this.newest.delete(doc)
      if (this.watched.has(doc)) return undefined
    }
    return newest
  }

  private isResting(doc: string, cursor: string | null): boolean {
    return this.isOpen && cursor !== null && this.followed !== null && isSharedDoc(doc) && !this.followed.has(doc) && this.caughtUp.has(doc) && this.roles.has(doc)
  }

  private readonly ended = new Set<string>()
  private listedAt = 0

  /** The documents whose keys were read again in this sync, before the first write. */
  private readonly keysRead = new Map<string, Promise<void>>()

  /** The key to write with as the target has it now: another member may have given the document a new one. */
  private async sealFresh(doc: string, kind: BlobKind, data: Uint8Array): Promise<Uint8Array> {
    let reading: Promise<void>
    do {
      reading = this.keysRead.get(doc) ?? Promise.resolve().then(() => this.codec.reload(doc))
      this.keysRead.set(doc, reading)
      try {
        await reading
      } catch (e) {
        if (this.keysRead.get(doc) === reading) this.keysRead.delete(doc)
        throw e
      }
    } while (this.keysRead.get(doc) !== reading)
    return this.codec.seal(doc, kind, data)
  }

  async listDocs(): Promise<string[]> {
    this.problems.length = 0
    if (!this.isOpen) {
      this.keysRead.clear()
      this.newest.clear()
    }
    if (!this.isOpen || this.areRolesStale) await this.readRoles()
    return [...this.roles.keys()]
  }

  private readRoles(): Promise<void> {
    this.readingRoles ??= this.takeRoles().finally(() => (this.readingRoles = null))
    return this.readingRoles
  }

  private async takeRoles(): Promise<void> {
    this.areRolesStale = false
    const docs = await this.listRoles()
    for (const { id, seq } of docs) if (seq !== undefined) this.noteNewest(id, seq)
    this.roles.clear()
    for (const doc of docs) {
      if (doc.owner) this.owners.set(doc.id, doc.owner)
      if (this.isImpostor(doc.id, doc.owner)) this.ended.add(doc.id)
      else {
        this.ended.delete(doc.id)
        this.roles.set(doc.id, doc.role)
      }
    }
    this.listedAt = performance.now()
    this.wasListed = true
    this.askToWatch()
  }

  private async listRoles(): Promise<{ id: string; role: string; owner?: string; seq?: number }[]> {
    try {
      return (await this.client.json<{ id: string; role: string; owner?: string; seq?: number }[]>('GET', '/docs')) ?? []
    } catch (e) {
      this.areRolesStale = true
      throw e
    }
  }

  private isImpostor(doc: string, owner: string | undefined): boolean {
    const expected = this.othersSpace(doc)
    return expected !== null && owner !== expected
  }

  private othersSpace(doc: string): string | null {
    if (!this.guard || !isSharedDoc(doc)) return null
    const owner = this.guard.ownerOf(doc)
    return owner === this.guard.user ? null : owner
  }

  endedSpaces(docs: readonly string[]): string[] {
    return this.wasListed ? docs.filter((doc) => this.othersSpace(doc) !== null && !this.roles.has(doc)) : []
  }

  private async stillMember(doc: string): Promise<void> {
    if (this.othersSpace(doc) === null) return
    while (this.readingRoles || !this.areRolesKnown()) await this.readRoles()
    if (!this.canWrite(doc)) throw new NoLongerMember()
  }

  private areRolesKnown(): boolean {
    return this.isOpen ? !this.areRolesStale : performance.now() - this.listedAt <= OWNER_KNOWN_MS
  }

  /** Whether the user may change the document: not one that is shared with them for reading. */
  canWrite(doc: string): boolean {
    const role = this.roles.get(doc)
    if (role === undefined && this.guard && isSharedDoc(doc)) return this.othersSpace(doc) === null && this.guard.mayCreate(doc)
    return role !== 'read'
  }

  /** Whether the documents were listed in this session, so that their roles are known. */
  get listed(): boolean {
    return this.wasListed
  }

  private wasListed = false

  /** The documents this user owns, as of the last sync. */
  ownDocs(): string[] {
    return [...this.roles].filter(([, role]) => role === 'owner').map(([doc]) => doc)
  }

  /** The documents other users shared with this one, as of the last sync. */
  othersDocs(): string[] {
    return [...this.roles].filter(([, role]) => role !== 'owner').map(([doc]) => doc)
  }

  ownerOf(doc: string): string | null {
    return this.owners.get(doc) ?? null
  }

  /** The user's role in the document as of the last sync, or null when the server does not have it for them. */
  role(doc: string): string | null {
    return this.roles.get(doc) ?? null
  }

  async pull(doc: string, cursor: string | null): Promise<Pulled> {
    if (this.ended.has(doc)) {
      this.codec.forget(doc)
      return { updates: [], cursor, gone: cursor !== null, sources: [] }
    }
    if (this.isResting(doc, cursor)) return { updates: [], cursor, sources: [] }
    if (isSharedDoc(doc)) await this.watching?.done
    const known = await this.pullHeld(doc, cursor)
    if (known) return known
    const feed = this.startFeed(doc)
    const missesNothing = this.isOpen && (!isSharedDoc(doc) || this.watched.has(doc))
    if (cursor !== null && this.takeNewest(doc) === Number(cursor)) {
      const seq = Number(cursor)
      this.read.set(doc, { seq, count: this.read.get(doc)?.count ?? 0 })
      feed.head = Math.max(feed.head, seq)
      feed.isComplete = missesNothing && !this.areRolesStale
      if (isSharedDoc(doc)) this.caughtUp.add(doc)
      return { updates: [], cursor, sources: [] }
    }
    let seq = Number(cursor ?? 0)
    const updates: Uint8Array[] = []
    const sources: string[] = []
    for (let more = true; more; ) {
      const response = await this.client.call('GET', `/docs/${doc}/updates?after=${seq}`)
      // not on the server yet; or, when it was read before, no longer shared with this user
      if (response.status === 404) {
        // its keys were the sharer's: the user's own copy gets its own
        if (cursor !== null) this.codec.forget(doc)
        else {
          this.read.set(doc, { seq: 0, count: 0 })
          feed.isComplete = missesNothing
        }
        return { updates, cursor, gone: cursor !== null, sources }
      }
      if (!response.ok) throw await problem(response)
      const data = new Uint8Array(await response.arrayBuffer())
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
      for (let at = 0; at + 12 <= data.length; ) {
        const number = Number(view.getBigUint64(at))
        const size = view.getUint32(at + 8)
        const opened = await this.codec.open(doc, 'update', data.subarray(at + 12, at + 12 + size))
        if (!opened) {
          // unreadable for now (its key may not have arrived): the later ones wait
          this.problems.push(`${doc} #${number}`)
          return { updates, cursor: seq ? String(seq) : cursor, sources }
        }
        updates.push(opened)
        sources.push(`#${number}`)
        seq = number
        at += 12 + size
      }
      more = response.headers.get('X-More') === '1' && data.length > 0
      this.read.set(doc, { seq, count: Number(response.headers.get('X-Update-Count') ?? 0) })
    }
    feed.head = Math.max(feed.head, seq)
    feed.isComplete = missesNothing
    if (isSharedDoc(doc)) this.caughtUp.add(doc)
    return { updates, cursor: seq ? String(seq) : cursor, sources }
  }

  async push(doc: string, update: Uint8Array): Promise<number | void> {
    const body = await this.sealFresh(doc, 'update', update)
    await this.stillMember(doc)
    const response = await this.client.call('POST', `/docs/${doc}/updates`, { body, headers: this.socketId ? { 'X-Socket': this.socketId } : {} }).catch((e: unknown) => {
      this.feeds.delete(doc)
      throw e
    })
    if (response.status === 429) throw new WriteLimited(retryAfter(response))
    const seq = response.ok ? await seqIn(response) : null
    const isOthers = this.othersSpace(doc) !== null
    const hasEnded = isOthers && (response.status === 404 || (seq !== null && seq <= (this.read.get(doc)?.seq ?? 0)))
    if (!response.ok && !hasEnded) throw await problem(response)
    if (hasEnded) {
      this.ended.add(doc)
      this.roles.delete(doc)
      throw new NoLongerMember()
    }
    this.roles.set(doc, this.roles.get(doc) ?? 'owner')
    if (seq === null) return
    this.noteNewest(doc, seq)
    this.hold(doc, seq, null)
    this.advance(doc, seq)
    return seq
  }

  /** Deletes one update of the document (the owner only): the server no longer hands it out. */
  async deleteUpdate(doc: string, seq: number): Promise<void> {
    const response = await this.client.call('DELETE', `/docs/${doc}/updates/${seq}`)
    if (response.status === 409) throw new Error('A snapshot stands for that update already; it cannot be deleted on its own.')
    if (!response.ok && response.status !== 404) throw await problem(response)
  }

  /** Only the owner replaces a document's updates: the server refuses a snapshot from anyone else. */
  wantsSnapshot(doc: string): boolean {
    return this.roles.get(doc) === 'owner' && (this.read.get(doc)?.count ?? 0) >= SNAPSHOT_AFTER
  }

  /**
   * `state` holds everything read from the server so far: it replaces those updates. `X-Seq` tells the server the
   * last update this app had read when it built the state; a 409 means the snapshot would replace updates not read
   * yet, so the caller reads them all first and tries again. Whether the snapshot was stored: false when the
   * document was not read this session, so the caller reads it first; true when the server holds no updates of it.
   */
  async snapshot(doc: string, state: Uint8Array): Promise<boolean> {
    const read = this.read.get(doc)
    if (!read) return false
    if (!read.seq) return true
    const response = await this.client.call('PUT', `/docs/${doc}/snapshot?upto=${read.seq}`, {
      body: await this.sealFresh(doc, 'update', state),
      headers: { 'X-Seq': String(read.seq) }
    })
    if (response.status === 409) throw new SnapshotConflict()
    if (!response.ok && response.status !== 404) throw await problem(response)
    read.count = 1
    return true
  }

  async hasMedia(doc: string, hashes: readonly string[]): Promise<boolean[]> {
    const ids = await Promise.all(hashes.map((hash) => this.codec.imageIds(doc, hash, this.canWrite(doc))))
    const there = new Set((await this.client.json<string[]>('POST', `/docs/${doc}/media/query`, ids.flat(), [404])) ?? [])
    return ids.map((list) => list.some((id) => there.has(id)))
  }

  /** Ids the server was found to hold other bytes under than the image's hash, per document. */
  private readonly corruptMedia = new Map<string, Set<string>>()
  /** The images (doc and hash) whose ids on the server were all found to hold other bytes. */
  private readonly corruptHashes = new Set<string>()

  async getMedia(doc: string, hash: string): Promise<Uint8Array | null> {
    let forged = false
    for (const id of await this.codec.imageIds(doc, hash, false)) {
      const response = await this.client.call('GET', `/docs/${doc}/media/${id}`)
      if (response.status === 404) continue
      if (!response.ok) throw await problem(response)
      const data = await this.codec.open(doc, 'media', new Uint8Array(await response.arrayBuffer()))
      // the id promises the image's hash: decrypted bytes that do not match are not the image, e.g. stored there by another member
      if (!data || (await sha256(data)) !== hash) {
        this.corruptMedia.set(doc, (this.corruptMedia.get(doc) ?? new Set()).add(id))
        forged = true
        continue
      }
      return data
    }
    if (forged) this.corruptHashes.add(`${doc}/${hash}`)
    return null
  }

  /** Whether the server's copies of this image were all found to hold other bytes than its hash. */
  corrupt(doc: string, hash: string): boolean {
    return this.corruptHashes.has(`${doc}/${hash}`)
  }

  async putMedia(doc: string, hash: string, data: Uint8Array): Promise<void> {
    const bad = this.corruptMedia.get(doc)
    // under a new id when the server already holds other bytes under the usual one: an upload under an existing id
    // changes nothing, so with no free id the image stays marked until a new document key gives one
    const id = (await this.codec.mediaIds(doc, hash)).find((candidate) => !bad?.has(candidate))
    if (!id) return
    const body = await this.sealFresh(doc, 'media', data)
    await this.stillMember(doc)
    const response = await this.client.call('PUT', `/docs/${doc}/media/${id}`, { body })
    if (response.status === 429) throw new WriteLimited(retryAfter(response))
    if (!response.ok) throw await problem(response)
    this.corruptHashes.delete(`${doc}/${hash}`)
  }

  /** Deletes one image of the document (the owner only, feature `media-delete`); 204 also when it is not there, so a retry is fine. */
  async deleteMedia(doc: string, id: string): Promise<void> {
    const response = await this.client.call('DELETE', `/docs/${doc}/media/${id}`)
    if (!response.ok && response.status !== 404) throw await problem(response)
  }

  /** Tells the document's other members this one's presence, encrypted with the document's key (feature `presence`). */
  async sendPresence(doc: string, data: Uint8Array): Promise<void> {
    const body = await this.sealFresh(doc, 'presence', data)
    if (this.socket?.sendPresence(doc, body)) return
    const response = await this.client.call('POST', `/docs/${doc}/presence`, {
      body,
      headers: { 'Content-Type': 'application/octet-stream' }
    })
    if (response.status === 429) throw new PresenceLimited(retryAfter(response))
    if (!response.ok && response.status !== 404) throw await problem(response)
  }

  watch(onEvent: OnEvent): () => void {
    if (!this.features.includes(SOCKET_FEATURE)) return this.listen(onEvent)
    let stop = this.connect(onEvent, () => (stop = this.listen(onEvent)))
    return () => stop()
  }

  private async ticket(): Promise<string> {
    return (await this.client.json<{ ticket: string }>('POST', '/events/ticket'))?.ticket ?? ''
  }

  private connect(onEvent: OnEvent, listenInstead: () => void): () => void {
    let isStopped = false
    const socket = new ServerSocket(this.client.url, () => this.ticket(), {
      opened: (id) => {
        this.isOpen = true
        this.socketId = id
        this.distrust()
        this.askToWatch()
        onEvent('open')
      },
      closed: () => this.disconnected(),
      watching: (docs) => {
        for (const doc of docs) if (this.asked.includes(doc)) this.watched.add(doc)
        this.watching?.settle()
        for (const doc of docs) if (this.feeds.delete(doc)) onEvent('doc', doc)
      },
      updated: (doc, seq, update) => {
        if (!this.roles.has(doc)) this.areRolesStale = true
        this.noteNewest(doc, seq)
        const isRead = this.feeds.get(doc)?.isComplete && seq <= (this.read.get(doc)?.seq ?? 0)
        if (isRead) return
        this.hold(doc, seq, update)
        onEvent('doc', doc)
      },
      changed: (doc) => {
        this.areRolesStale = true
        this.keysRead.delete(doc)
        this.newest.delete(doc)
        this.feeds.delete(doc)
        onEvent('changed', doc)
      },
      presence: (doc, from, data) =>
        void this.readPresence(doc, from, data).then((presence) => {
          if (presence && !isStopped) onEvent('presence', presence)
        }),
      invitations: () => onEvent('invitations'),
      behind: () => {
        this.distrust()
        onEvent('behind')
      },
      blocked: () => {
        if (isStopped) return
        stop()
        listenInstead()
      }
    })
    const stop = (): void => {
      isStopped = true
      socket.close()
      this.disconnected()
      this.socket = null
    }
    this.socket = socket
    return stop
  }

  private disconnected(): void {
    this.isOpen = false
    this.socketId = ''
    this.asked = []
    this.watched.clear()
    this.watching?.settle()
    this.distrust()
  }

  private listen(onEvent: OnEvent): () => void {
    const stop = new AbortController()
    const listen = async (): Promise<void> => {
      for (let wait = 1000; !stop.signal.aborted; wait = Math.min(wait * 2, 60_000)) {
        const connection = new AbortController()
        const close = (): void => connection.abort()
        stop.signal.addEventListener('abort', close)
        let silent = setTimeout(close, SILENT_STREAM_MS)
        try {
          // the stream opens with a one-time ticket instead of the Authorization header (feature events-ticket);
          // a new ticket for each connection, also after the stream broke
          const response = await this.client.call('GET', `/events?ticket=${encodeURIComponent(await this.ticket())}`, { signal: connection.signal, noAuth: true })
          const reader = response.ok ? response.body?.getReader() : undefined
          if (reader && !stop.signal.aborted) onEvent('open')
          const decoder = new TextDecoder()
          let buffer = ''
          for (let chunk = await reader?.read(); chunk && !chunk.done; chunk = await reader!.read()) {
            wait = 1000
            clearTimeout(silent)
            silent = setTimeout(close, SILENT_STREAM_MS)
            buffer += decoder.decode(chunk.value as Uint8Array, { stream: true })
            let at: number
            while ((at = buffer.indexOf('\n\n')) >= 0 && !stop.signal.aborted) {
              const raw = buffer.slice(0, at)
              buffer = buffer.slice(at + 2)
              const kind = /^event: (\S+)/m.exec(raw)?.[1]
              const data = /^data: (.*)$/m.exec(raw)?.[1]
              const presence = kind === 'presence' && data ? await this.presenceEvent(data) : null
              // the watcher may have been stopped while the presence was opened
              if (stop.signal.aborted) break
              if (presence) onEvent('presence', presence)
              else if (kind && kind !== 'presence') onEvent(kind, data)
            }
          }
        } catch {
          // not reachable, or signed out: the regular sync says so
        } finally {
          clearTimeout(silent)
          stop.signal.removeEventListener('abort', close)
        }
        await new Promise((resolve) => setTimeout(resolve, wait))
      }
    }
    void listen()
    return () => stop.abort()
  }

  /**
   * Opens a presence event's data (`{"doc","from","data" base64}`) with the document's key. The document and the
   * sender are the server's; of what the member sent, only `card`, `here`, `on` and `live` are taken.
   */
  private async presenceEvent(data: string): Promise<string | null> {
    try {
      const parsed = JSON.parse(data) as { doc: string; from: string; data: string }
      return await this.readPresence(parsed.doc, parsed.from, fromBase64(parsed.data))
    } catch {
      return null
    }
  }

  private async readPresence(doc: string, from: string, sealed: Uint8Array): Promise<string | null> {
    try {
      const opened = await this.codec.open(doc, 'presence', sealed)
      if (!opened) return null
      const sent = JSON.parse(new TextDecoder().decode(opened)) as { card?: unknown; here?: unknown; on?: unknown; live?: unknown }
      return JSON.stringify({ doc, from, card: typeof sent.card === 'string' ? sent.card : null, ...(sent.here === true ? { here: true, ...(typeof sent.on === 'string' ? { on: sent.on } : {}), ...(typeof sent.live === 'object' && sent.live !== null ? { live: sent.live } : {}) } : {}) })
    } catch {
      // not for a document this device has, or not readable: not ours
      return null
    }
  }
}

async function seqIn(response: Response): Promise<number | null> {
  const answer = (await response.json().catch(() => null)) as { seq?: unknown } | null
  return typeof answer?.seq === 'number' ? answer.seq : null
}

/** The server refused presence for now (429); `retryAfter` is the seconds to wait. */
export class PresenceLimited extends Error {
  constructor(readonly retryAfter: number) {
    super(`Too much presence; try again in ${retryAfter} seconds.`)
    this.name = 'PresenceLimited'
  }
}

/** The server limited this member's writes for now (429); `retryAfter` is the seconds to wait. */
export class WriteLimited extends Error {
  constructor(readonly retryAfter: number) {
    super(`Too many writes; try again in ${retryAfter} seconds.`)
    this.name = 'WriteLimited'
  }
}

/** A snapshot would replace updates the app has not read (409); read them all first, then try again. */
export class SnapshotConflict extends Error {
  constructor() {
    super('The snapshot would replace updates that were not read yet.')
    this.name = 'SnapshotConflict'
  }
}

// --- sharing ---

export interface Member {
  name: string
  role: 'owner' | 'write' | 'read'
  /** With `collab`: `invited` until they answer the invitation. */
  state?: 'member' | 'invited'
  proof?: string
}

export const members = async (client: ServerClient, doc: string): Promise<Member[]> => (await client.json<Member[]>('GET', `/docs/${doc}/members`, undefined, [404])) ?? []

/** What the server answers for a user name it will not give a key for: unknown, blocked, or no sync set up. */
const noSyncUser = (name: string): Error =>
  new Error(`There is no user "${name}" on this server, or they have not set up sync yet. Enter their user name, not their email address; to share, they need an account and to have signed in to this server once in BrainSpace (Settings › Sync server).`)

/** Another user's public key and its short code, to compare with them before sharing. */
export async function lookUp(client: ServerClient, name: string): Promise<{ name: string; publicKey: string; keyVersion: number | null; fingerprint: string }> {
  const response = await client.call('GET', `/users/${encodeURIComponent(name.trim())}/key`)
  // one 404 for an unknown name, a blocked account, one that blocked the caller and one without sync: the server does not tell them apart
  if (response.status === 404) throw noSyncUser(name.trim())
  if (!response.ok) throw await problem(response)
  const user = (await response.json()) as { name: string; publicKey: string; keyVersion?: number }
  return { name: user.name, publicKey: user.publicKey, keyVersion: user.keyVersion ?? null, fingerprint: await fingerprint(user.publicKey) }
}

/** Checks a public key the server gave for a user before anything is encrypted for it; throws when it is not trusted. */
export type KeyCheck = (name: string, publicKey: string) => Promise<void>

export interface Rekeying {
  mayHave(member: Member, publicKey: string): Promise<boolean>
  storing(keyId: string): void
}

/**
 * Shares a document: the user becomes a member and gets the document's keys, wrapped for their public key. With
 * `invite`, they are invited first and get nothing until they accept; the invitation carries the deck's `deckName`,
 * wrapped for their public key so the server cannot read it.
 */
export async function share(client: ServerClient, codec: EncryptedCodec, doc: string, name: string, role: 'read' | 'write', check?: KeyCheck, invite = false, deckName?: string): Promise<{ name: string; publicKey: string }> {
  const user = await lookUp(client, name)
  await check?.(user.name, user.publicKey)
  const keys = await Promise.all((await codec.rawKeys(doc)).map(async ({ id, raw }) => ({ id, wrapped: toBase64(await codec.wrapFor(user.publicKey, doc, id, raw)) })))
  const response = await client.call('PUT', `/docs/${doc}/members/${encodeURIComponent(user.name)}${invite ? '?invite=1' : ''}`, {
    body: JSON.stringify({ role, keys, ...(invite && deckName ? { deckName: toBase64(await wrapNameForUser(user.publicKey, doc, deckName)) } : {}) }),
    headers: { 'Content-Type': 'application/json' }
  })
  // 202: invited, they answer first; 204: member at once
  if (response.status === 404) throw noSyncUser(user.name)
  if (response.status === 409) throw new Error(isSharedDoc(doc) ? `${user.name} already has this space as their own, so it cannot be shared with them.` : `${user.name} already has this deck as their own (e.g. from the same deck file), so it cannot be shared with them.`)
  if (!response.ok) throw await problem(response)
  return user
}

/** Offers the deck to a member with `write`; they become its owner when they accept the invitation (feature `transfer-ownership`), which carries the deck's `deckName` wrapped for their public key. */
export async function offerOwnership(client: ServerClient, doc: string, name: string, deckName?: string, check?: KeyCheck): Promise<void> {
  const user = deckName ? await lookUp(client, name) : null
  if (user) await check?.(user.name, user.publicKey)
  const wrapped = user && deckName ? await wrapNameForUser(user.publicKey, doc, deckName) : null
  const response = await client.call('POST', `/docs/${doc}/owner`, {
    body: JSON.stringify({ name, ...(wrapped ? { deckName: toBase64(wrapped) } : {}) }),
    headers: { 'Content-Type': 'application/json' }
  })
  if (response.status === 404) throw noSyncUser(name)
  if (response.status === 409) throw new Error(`${name} must be a member who can edit before they can own the deck.`)
  if (!response.ok) throw await problem(response)
}

/**
 * Ends sharing with a user. They keep what they have fetched; so that they cannot read what comes after, the
 * document gets a new key, which the remaining members receive. Every copy of the new key is made before the member
 * is removed: a key that cannot be checked stops the removal before anything changed.
 */
export async function unshare(client: ServerClient, codec: EncryptedCodec, me: string, doc: string, name: string, rekeying?: Rekeying): Promise<void> {
  const key = await codec.newKey(doc)
  const copies: Record<string, string> = { [me]: toBase64(key.wrapped) }
  const wrapForMembers = async (): Promise<void> => {
    for (const member of await members(client, doc)) {
      if (member.name === name || Object.hasOwn(copies, member.name)) continue
      const { publicKey } = await lookUp(client, member.name)
      if (rekeying && !(await rekeying.mayHave(member, publicKey))) continue
      copies[member.name] = toBase64(await codec.wrapFor(publicKey, doc, key.id, key.raw))
    }
  }
  await wrapForMembers()
  const response = await client.call('DELETE', `/docs/${doc}/members/${encodeURIComponent(name)}`)
  if (!response.ok && response.status !== 404) throw await problem(response)
  await wrapForMembers()
  rekeying?.storing(key.id)
  await client.json('PUT', `/docs/${doc}/keys/${key.id}`, copies)
  codec.startWith(doc, [key.id])
  codec.forget(doc)
}

export async function joinedDocs(client: ServerClient): Promise<Map<string, string>> {
  return new Map(((await client.json<{ id: string; owner?: string }[]>('GET', '/docs')) ?? []).map((doc) => [doc.id, doc.owner ?? '']))
}

export async function giveNewestKey(client: ServerClient, codec: EncryptedCodec, doc: string, member: { name: string; publicKey: string }): Promise<string> {
  const [newest] = await codec.rawKeys(doc)
  await client.json('PUT', `/docs/${doc}/keys/${newest.id}`, { [member.name]: toBase64(await codec.wrapFor(member.publicKey, doc, newest.id, newest.raw)) })
  return newest.id
}

export async function storeMemberProof(client: ServerClient, doc: string, name: string, proof: string): Promise<void> {
  await client.json('PUT', `/docs/${doc}/members/${encodeURIComponent(name)}/proof`, { proof })
}

export async function changeRole(client: ServerClient, doc: string, name: string, role: 'read' | 'write'): Promise<void> {
  await client.json('PUT', `/docs/${doc}/members/${encodeURIComponent(name)}?invite=1`, { role, keys: [] })
}

export async function endMembership(client: ServerClient, doc: string, name: string): Promise<void> {
  await client.json('DELETE', `/docs/${doc}/members/${encodeURIComponent(name)}`, undefined, [404])
}

export async function deleteSpace(client: ServerClient, doc: string): Promise<void> {
  await client.json('DELETE', `/docs/${doc}`, undefined, [403, 404])
}

export interface LinkRecord {
  id: string
  role: 'read' | 'write'
  createdAt: number
  expiresAt: number | null
  usesLeft: number | null
}

export interface OpenedLink {
  doc: string
  owner: string
  role: 'read' | 'write'
  data: Uint8Array
  member: boolean
}

export interface NewLink {
  id: string
  role: 'read' | 'write'
  proofHash: string
  data: Uint8Array
  expiresAt: string | null
  uses: number | null
}

export class LinkGone extends ServerRefused {
  constructor() {
    super('This link does not work. It may have expired, been used up or been revoked. Ask whoever sent it for a new one.')
    this.name = 'LinkGone'
  }
}

export class LinkOutdated extends ServerRefused {
  constructor() {
    super('The shared space got a new key while you joined. Try again.')
    this.name = 'LinkOutdated'
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isLinkRole = (value: unknown): value is 'read' | 'write' => value === 'read' || value === 'write'
const timeOf = (value: unknown): number | null => {
  const at = typeof value === 'number' ? value : typeof value === 'string' ? Date.parse(value) : NaN
  return Number.isFinite(at) ? at : null
}

function readLinkRecord(value: unknown): LinkRecord | null {
  if (!isRecord(value) || typeof value.id !== 'string' || !/^[0-9a-f]{32}$/.test(value.id) || !isLinkRole(value.role)) return null
  return { id: value.id, role: value.role, createdAt: timeOf(value.createdAt) ?? 0, expiresAt: timeOf(value.expiresAt), usesLeft: typeof value.usesLeft === 'number' ? value.usesLeft : null }
}

export async function docLinks(client: ServerClient, doc: string): Promise<LinkRecord[]> {
  const list = await client.json<unknown>('GET', `/docs/${doc}/links`, undefined, [404])
  return Array.isArray(list) ? list.map(readLinkRecord).filter((link) => link !== null) : []
}

export async function createLink(client: ServerClient, doc: string, { id, data, ...link }: NewLink): Promise<boolean> {
  const response = await client.call('PUT', `/docs/${doc}/links/${id}`, {
    body: JSON.stringify({ ...link, data: toBase64(data) }),
    headers: { 'Content-Type': 'application/json' }
  })
  if (response.status === 409) return false
  if (!response.ok) throw await problem(response)
  return true
}

export async function revokeLink(client: ServerClient, doc: string, id: string): Promise<void> {
  await client.json('DELETE', `/docs/${doc}/links/${encodeURIComponent(id)}`, undefined, [404])
}

async function refusedLink(response: Response): Promise<Error> {
  if (response.status === 404) return new LinkGone()
  if (response.status === 429) return new ServerRefused(`Too many tries with links. Try again in ${retryAfter(response)} seconds.`)
  return problem(response)
}

const OWNER_LIMIT = 200

export async function readLink(client: ServerClient, id: string, proof: string): Promise<OpenedLink> {
  const response = await client.call('GET', `/links/${id}`, { headers: { 'X-Link-Proof': proof } })
  if (!response.ok) throw await refusedLink(response)
  const answer: unknown = await response.json().catch(() => null)
  const data = isRecord(answer) && typeof answer.data === 'string' && answer.data.length <= LINK_DATA_LIMIT * 2 ? decodeLinkData(answer.data) : null
  if (!isRecord(answer) || !data || !isSharedDoc(answer.doc) || !isLinkRole(answer.role) || typeof answer.owner !== 'string' || !answer.owner || answer.owner.length > OWNER_LIMIT) {
    throw new Error('The sync server answered with something that is not a shared space.')
  }
  return { doc: answer.doc, owner: answer.owner, role: answer.role, data, member: answer.member === true }
}

export async function joinLink(client: ServerClient, id: string, proof: string, keys: { id: string; wrapped: Uint8Array }[], memberProof?: string): Promise<void> {
  const response = await client.call('POST', `/links/${id}/join`, {
    body: JSON.stringify({ proof, keys: keys.map((key) => ({ id: key.id, wrapped: toBase64(key.wrapped) })), ...(memberProof ? { memberProof } : {}) }),
    headers: { 'Content-Type': 'application/json' }
  })
  if (response.status === 409) throw new LinkOutdated()
  if (!response.ok) throw await refusedLink(response)
}

// --- invitations and blocking (feature `collab`) ---

/** A deck offered to this user who has not answered yet. */
export interface Invitation {
  doc: string
  owner: string
  role: 'read' | 'write' | 'owner'
  /** Milliseconds since 1970. */
  invitedAt: number
  /** The deck's name wrapped for this user's public key, base64; empty when the inviting app sent none. */
  deckName: string
}

/** The decks offered to this user who has not answered yet, oldest first. */
export const invitations = async (client: ServerClient): Promise<Invitation[]> => (await client.json<Invitation[]>('GET', '/invitations')) ?? []

/** Accepts an invitation: the caller becomes a member and may read the deck's updates and keys now. */
export const acceptInvitation = async (client: ServerClient, owner: string, doc: string): Promise<void> => {
  const response = await client.call('POST', `/invitations/${encodeURIComponent(owner)}/${encodeURIComponent(doc)}/accept`)
  if (response.status === 409) throw new ServerRefused(isSharedDoc(doc) ? 'You already have this space as your own, so you cannot take this one. The invitation stays.' : 'You already have a deck of your own with the same contents (e.g. from the same deck file), so you cannot take this one. The invitation stays.')
  if (!response.ok && response.status !== 404) throw await problem(response)
}

/** Declines an invitation; the caller's copies of the deck's keys are removed. */
export const declineInvitation = async (client: ServerClient, owner: string, doc: string): Promise<void> => {
  await client.json('POST', `/invitations/${encodeURIComponent(owner)}/${encodeURIComponent(doc)}/decline`, undefined, [404])
}

/** Blocks a user: to them, this account then answers like a name without one. */
export const blockUser = async (client: ServerClient, name: string): Promise<void> => {
  await client.json('PUT', `/users/me/blocked/${encodeURIComponent(name.trim())}`)
}

/** Lifts a block. */
export const unblockUser = async (client: ServerClient, name: string): Promise<void> => {
  await client.json('DELETE', `/users/me/blocked/${encodeURIComponent(name.trim())}`, undefined, [404])
}

/** The names this account blocked. */
export const blockedUsers = async (client: ServerClient): Promise<string[]> => (await client.json<string[]>('GET', '/users/me/blocked')) ?? []
