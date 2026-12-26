import {
  HERE_FOR_MS,
  isPrivatePath,
  sharedSpaceOf,
  type LostSharedSpace,
  type MemberRole,
  type SharedSpaceInfo,
  type SharedSpaceInvite,
  type SharedSpaceLink,
  type SharedSpaceLinkInput,
  type SharedSpaceMember,
  type SharedSpaceMount,
  type SharedSpaceObstacle,
  type SharedSpaceSummary
} from '../shared/sharedSpaces'
import type { SyncInspect, SyncRole } from '../shared/sync'
import type { EncryptedCodec } from './crypto'
import type { SharedSpaceEngine } from './sharedSpaceEngine'
import type { MemberEvent } from './spaceActivity'
import {
  changeRole,
  createLink,
  DELETE_SPACE_FEATURE,
  deleteSpace,
  docLinks,
  endMembership,
  joinedDocs,
  joinLink,
  LinkOutdated,
  members,
  PresenceLimited,
  readLink,
  revokeLink,
  SHARED_SPACES_FEATURES,
  ServerRefused,
  SignedOutError,
  lookUp,
  MEMBER_PROOF_FEATURE,
  storeMemberProof,
  type Member,
  type Rekeying,
  type ServerClient,
  type ServerTransport
} from './server'
import { isSharedDoc, LINK_DATA_LIMIT, linkKeys, linkUrl, newLinkId, newLinkSecret, memberProof, openLink, parseLink, sealLink, spaceName, type LinkContent, type LinkKeys, type ParsedLink } from './spaceLinks'

export interface DeckInSpace {
  doc: string
  name: string
  path: string
}

export interface KnownSpace {
  role: SyncRole
  owner: string
  members: { name: string; role: SyncRole; state: 'member' | 'invited' }[]
  confirmed?: ConfirmedMembers
  events?: MemberEvent[]
}

export interface ConfirmedMembers {
  keys: string[]
  people: Record<string, string>
}

export interface SpacesState {
  known: Record<string, KnownSpace>
  sharing: string[]
  joining: Record<string, string>
  fromBefore: string[]
  ending?: Record<string, string[]>
}

export interface LinkAddress {
  doc: string
  url: string
}

export interface SpaceServer {
  client: ServerClient
  codec: EncryptedCodec
  user: string
  features: string[]
  transport: ServerTransport
}

export interface Person {
  name: string
  publicKey: string
}

export type MemberKeys = Pick<SharedSpaceMember, 'fingerprintWords' | 'fingerprint' | 'verified' | 'keyChanged'>

export interface SpaceSharingHost {
  mounts(): SharedSpaceEngine | null
  isSpace(path: string): boolean
  decksIn(path: string): DeckInSpace[]
  noteSharedAlone(doc: string, shared: boolean): void
  clock(): number
  account(): { url: string; user: string } | null
  signedInTo(url: string): SyncInspect | null
  signedOut(): boolean
  locked(): boolean
  filesOn(): boolean
  open(): Promise<SpaceServer>
  syncServer(): Promise<string | null>
  serverProblem(): string | null
  betweenSyncs<T>(work: () => T | Promise<T>): Promise<T>
  state(): SpacesState
  saveState(state: SpacesState): void
  addresses(): Record<string, LinkAddress>
  saveAddresses(addresses: Record<string, LinkAddress>): void
  names(): Record<string, string>
  saveNames(names: Record<string, string>): void
  keepOutOfOpenStorage(doc: string): void
  describeKeys(server: SpaceServer, list: Member[]): Promise<Record<string, MemberKeys>>
  invite(server: SpaceServer, doc: string, name: string, role: MemberRole, confirmed: string, title: string): Promise<Person>
  verify(server: SpaceServer, name: string, verified: boolean, shown: string | null): Promise<Person | null>
  removeMember(doc: string, name: string): Promise<void>
  giveNewestKey(server: SpaceServer, doc: string, member: Person): Promise<string>
  pinIfNew(name: string, publicKey: string): void
  ownerKey(owner: string): Promise<string>
  rememberOwner(doc: string, publicKey: string | null): void
  keepOwners(): Promise<void>
  pendingRemovals(doc: string): string[]
  forgetRemoval(doc: string): void
  filesOfWholeSpace(doc: string): string[] | null
  isKept(server: SpaceServer, files: string[]): Promise<boolean>
  workingOn(doc: string): { item: string | null; tried: () => void }
  membersChanged(doc: string): void
  hearsOfMembers(): boolean
  emit(spaces: SharedSpaceSummary[]): void
}

const NO_KEYS: MemberKeys = { fingerprintWords: null, fingerprint: null, verified: false, keyChanged: false }
const PRESENCE_GAP_MS = 10_000
const JOIN_TRIES = 3
const LINK_KEYS = 200
const MAX_DAYS = 3650
const MAX_USES = 1_000_000
const DAY_MS = 24 * 60 * 60_000
const CHECKS_AT_ONCE = 8
const MOST_EVENTS = 50
const MEMBERS_FOR_MS = 5 * 60_000
const MEMBERS_FOR_MS_WHEN_TOLD = 60 * 60_000

const UNLOCK_FIRST = 'Unlock the sync server in Settings › Sync first.'
const NOT_CONNECTED = 'Spaces are shared through a BrainSpace sync server. Set one up in Settings › Sync.'
export const isSharedList = (list: readonly { role: SyncRole }[]): boolean => list.length > 1 || list.some((member) => member.role !== 'owner')
const SERVER_TOO_OLD = 'This sync server cannot share spaces yet. Ask whoever runs it to update it.'
const FILES_OFF = 'Turn on the sync of notes and files in Settings › Sync first: a shared space consists of them.'
const OWN_COPY = 'Your account on the sync server already has a document of its own for this space, so it cannot join. Ask whoever sent the link to share the space anew, or whoever runs the server for help.'
const NOT_ARRIVED = 'This space has not reached the sync server yet.'

export const emptySpacesState = (fromBefore: string[] = []): SpacesState => ({ known: {}, sharing: [], joining: {}, fromBefore })

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const titleOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
const without = <T>(record: Record<string, T>, key: string): Record<string, T> => Object.fromEntries(Object.entries(record).filter(([name]) => name !== key))
const isWholeWithin = (value: unknown, most: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= most

const peopleIn = (space: KnownSpace | undefined): string[] => (space?.members ?? []).filter(({ state }) => state === 'member').map(({ name }) => name)

function obstacleOf(e: unknown): SharedSpaceObstacle {
  return e instanceof SignedOutError ? { kind: 'signed-out' } : { kind: 'error', message: messageOf(e) }
}

function checkLinkInput({ role, expiresInDays, uses }: SharedSpaceLinkInput): void {
  if (role !== 'read' && role !== 'write') throw new Error('Choose whether the link is for reading or for editing.')
  if (expiresInDays !== null && !isWholeWithin(expiresInDays, MAX_DAYS)) throw new Error('A link expires after a whole number of days, at least one.')
  if (uses !== null && !isWholeWithin(uses, MAX_USES)) throw new Error('A link can be used a whole number of times, at least once.')
}

export class SpaceSharing {
  private readonly seen = new Map<string, Map<string, number>>()
  private readonly fresh = new Map<string, number>()
  private readonly joiningNow = new Set<string>()
  private readonly presenceSent = new Map<string, number>()
  private readonly presenceRefused = new Map<string, number>()
  private told = ''

  constructor(private readonly host: SpaceSharingHost) {}

  summaries(): SharedSpaceSummary[] {
    const { known } = this.host.state()
    return this.mounted().map((mount) => {
      const space = this.knownSpace(mount.doc)
      return {
        ...mount,
        role: space.role,
        owner: space.owner,
        members: (known[mount.doc]?.members ?? []).map((member) => ({ ...member, me: member.name === this.me, here: this.isHere(mount.doc, member.name) }))
      }
    })
  }

  async info(path: string, maySync = false): Promise<SharedSpaceInfo> {
    const mount = this.mounted().find((candidate) => candidate.path === path)
    if (!mount) return this.unshared(path, await this.obstacle(path))
    return this.mountInfo(mount, maySync)
  }

  async share(path: string): Promise<SharedSpaceInfo> {
    const mounts = this.requireMounts()
    if (this.mounted().some((mount) => mount.path === path)) {
      await this.sendAgain(path)
      const problem = await this.host.syncServer()
      return this.withProblem(await this.info(path), problem)
    }
    if (!this.host.isSpace(path)) throw new Error('Only a space can be shared. Make this folder a space first.')
    const obstacle = await this.obstacle(path)
    if (obstacle) return this.unshared(path, obstacle)
    const problem = await this.host.syncServer()
    if (problem) return this.unshared(path, { kind: 'error', message: problem })
    const blocked = await this.host.betweenSyncs(async () => {
      const inTheWay = mounts.obstacle(path)
      if (inTheWay) return inTheWay
      const { doc } = await mounts.share(path)
      this.change((state) => ({ ...state, sharing: [...state.sharing, doc] }))
      return null
    })
    if (blocked) return this.unshared(path, blocked)
    const unsent = await this.host.syncServer()
    this.tell()
    return this.withProblem(await this.info(path), unsent)
  }

  private async sendAgain(path: string): Promise<void> {
    const { doc } = this.requireMount(path)
    const { known, sharing } = this.host.state()
    if (!this.host.account() || known[doc] || sharing.includes(doc)) return
    const { client } = await this.server()
    if (!(await joinedDocs(client)).has(doc)) this.change((state) => ({ ...state, sharing: [...state.sharing, doc] }))
  }

  async add(path: string, name: string, role: MemberRole, confirmed: string): Promise<SharedSpaceInfo> {
    const { mount, server } = await this.owned(path, 'add people')
    if (name.trim().toLowerCase() === server.user) throw new Error('That is you.')
    if (role !== 'read' && role !== 'write') throw new Error('Choose whether they may read or edit.')
    await this.host.syncServer()
    const [newest] = await server.codec.rawKeys(mount.doc)
    this.confirm(mount.doc, newest.id, await this.host.invite(server, mount.doc, name, role, confirmed, titleOf(mount.path)))
    return this.changedInfo(mount)
  }

  async setRole(path: string, name: string, role: MemberRole): Promise<SharedSpaceInfo> {
    const { mount, server } = await this.owned(path, 'change what people may do')
    if (role !== 'read' && role !== 'write') throw new Error('Choose whether they may read or edit.')
    const member = (await members(server.client, mount.doc)).find((one) => one.name === name)
    if (!member || member.role === 'owner') throw new Error(`${name} is not a member of this space whose role can change.`)
    await changeRole(server.client, mount.doc, name, role)
    return this.changedInfo(mount)
  }

  async verify(path: string, name: string, verified: boolean, shown: string | null): Promise<SharedSpaceInfo> {
    const { mount, server } = await this.owned(path, 'mark a member as verified')
    const person = await this.host.verify(server, name, verified, shown)
    if (person) this.confirm(mount.doc, await this.host.giveNewestKey(server, mount.doc, person), person)
    return this.mountInfo(mount)
  }

  async remove(path: string, name: string): Promise<SharedSpaceInfo> {
    const { mount, server } = await this.owned(path, 'remove people')
    if (name === server.user) throw new Error('That is you. Leave the space instead.')
    for (const pending of this.host.pendingRemovals(mount.doc)) if (pending !== name) await this.host.removeMember(mount.doc, pending)
    await this.host.removeMember(mount.doc, name)
    return this.changedInfo(mount)
  }

  async createLink(path: string, input: SharedSpaceLinkInput): Promise<SharedSpaceInfo> {
    checkLinkInput(input)
    const { mount, server } = await this.owned(path, 'make links')
    if (this.host.pendingRemovals(mount.doc).length) throw new Error('Removing a member is not finished yet. Make the link when it is, so that it has the new key.')
    const keys = (await server.codec.rawKeys(mount.doc)).slice(0, LINK_KEYS)
    const { publicKey } = server.codec
    const content: LinkContent = { name: titleOf(mount.path), keys, ...(publicKey ? { owner: publicKey } : {}) }
    const expiresAt = input.expiresInDays === null ? null : new Date(this.host.clock() + input.expiresInDays * DAY_MS).toISOString()
    const link: ParsedLink = { serverUrl: server.client.url, id: newLinkId(), secret: newLinkSecret() }
    const { key, proofHash } = await linkKeys(link)
    const data = await sealLink(key, mount.doc, link.id, content)
    if (data.length > LINK_DATA_LIMIT) throw new Error('This space has too many keys for a link. Add people by their account instead.')
    if (!(await createLink(server.client, mount.doc, { id: link.id, role: input.role, proofHash, data, expiresAt, uses: input.uses }))) throw new Error('The link could not be made. Try again.')
    this.host.saveAddresses({ ...this.host.addresses(), [link.id]: { doc: mount.doc, url: linkUrl(link) } })
    return this.mountInfo(mount)
  }

  async revokeLink(path: string, id: string): Promise<SharedSpaceInfo> {
    const { mount, server } = await this.owned(path, 'revoke links')
    await revokeLink(server.client, mount.doc, id)
    this.host.saveAddresses(without(this.host.addresses(), id))
    return this.mountInfo(mount)
  }

  async openLink(url: string): Promise<SharedSpaceInvite> {
    const link = parseLink(url)
    const account = this.host.account()
    const invite = { serverUrl: link.serverUrl, connectedTo: account?.url ?? null, name: null, owner: null, role: null, path: null }
    if (!account) return { ...invite, next: 'connect', signedIn: this.host.signedInTo(link.serverUrl) }
    if (account.url !== link.serverUrl) return { ...invite, next: 'other-server' }
    if (this.host.locked()) return { ...invite, next: 'unlock' }
    const { opened, content } = await this.look(link)
    const mount = this.mountOf(opened.doc)
    return { ...invite, next: mount ? 'open' : 'join', name: content.name, owner: opened.owner, role: opened.role, path: mount?.path ?? null }
  }

  async join(url: string): Promise<SharedSpaceMount> {
    const link = parseLink(url)
    const account = this.host.account()
    if (!account) throw new Error(`Connect to the sync server ${link.serverUrl} in Settings › Sync first.`)
    if (account.url !== link.serverUrl) throw new Error(`This space is on the sync server ${link.serverUrl}, but BrainSpace is connected to ${account.url}.`)
    if (this.host.locked()) throw new Error(UNLOCK_FIRST)
    if (!this.host.filesOn()) throw new Error(FILES_OFF)
    this.requireMounts()
    for (let tries = 1; ; tries++) {
      try {
        return await this.joinOnce(link)
      } catch (e) {
        if (!(e instanceof LinkOutdated)) throw e
        if (await this.hasOwnCopy(link)) throw new Error(OWN_COPY, { cause: e })
        if (tries === JOIN_TRIES) throw e
      }
    }
  }

  private async hasOwnCopy(link: ParsedLink): Promise<boolean> {
    const { server, opened } = await this.look(link)
    return !opened.member && (await joinedDocs(server.client)).has(opened.doc)
  }

  async accepting(doc: string, from: { owner: string; role: SyncRole }, name: string | null, accept: () => Promise<void>): Promise<SharedSpaceMount> {
    this.requireMounts()
    if (!this.host.filesOn()) throw new Error(FILES_OFF)
    const ownerKey = await this.host.ownerKey(from.owner)
    return this.taking(doc, { ...from, ownerKey }, spaceName(name), accept)
  }

  async lost(): Promise<LostSharedSpace[]> {
    if (!this.host.mounts() || !this.host.account() || this.host.locked()) return []
    const { client } = await this.host.open()
    const names = this.host.names()
    return [...(await joinedDocs(client))]
      .filter(([doc]) => this.isLost(doc))
      .map(([doc, owner]) => ({ doc, name: names[doc] ?? null, owner }))
  }

  private isLost(doc: string): boolean {
    const { joining, ending = {} } = this.host.state()
    return isSharedDoc(doc) && !this.mountOf(doc) && !this.joiningNow.has(doc) && !(doc in joining) && !(doc in ending)
  }

  async takeBack(doc: string): Promise<SharedSpaceMount> {
    const mount = this.mountOf(doc)
    if (mount) return mount
    this.requireMounts()
    if (!this.host.filesOn()) throw new Error(FILES_OFF)
    const server = await this.server()
    const role = (await members(server.client, doc)).find((member) => member.name === server.user)?.role
    const owner = (await joinedDocs(server.client)).get(doc)
    if (!role || owner === undefined || !this.isLost(doc)) throw new Error('You are no longer a member of this shared space.')
    const ownerKey = owner === this.me ? null : await this.host.ownerKey(owner)
    return this.taking(doc, { owner, role, ownerKey }, spaceName(this.host.names()[doc] ?? null), () => Promise.resolve())
  }

  private rememberNames(): void {
    const names = this.host.names()
    const next = { ...names, ...Object.fromEntries(this.mounted().map(({ doc, path }) => [doc, titleOf(path)])) }
    if (JSON.stringify(next) !== JSON.stringify(names)) this.host.saveNames(next)
  }

  async leave(path: string): Promise<void> {
    const mounts = this.requireMounts()
    const mount = this.requireMount(path)
    const server = await this.server()
    await this.host.syncServer()
    const list = await members(server.client, mount.doc)
    const role = list.find((member) => member.name === server.user)?.role
    if (role === 'owner') await this.endForEveryone(server, mount.doc, list)
    else if (role) await endMembership(server.client, mount.doc, server.user)
    const isWhole = role === 'owner' && (await this.host.syncServer()) === null
    this.host.forgetRemoval(mount.doc)
    await this.host.betweenSyncs(async () => {
      if (!this.mountOf(mount.doc)) return
      const files = isWhole ? this.host.filesOfWholeSpace(mount.doc) : null
      const kept = await mounts.unmount(mount.doc)
      if (files && kept.path !== null && !kept.notDownloaded.length) this.change((state) => ({ ...state, ending: { ...state.ending, [mount.doc]: files } }))
    })
    this.forget(mount.doc)
    this.host.saveNames(without(this.host.names(), mount.doc))
    await this.host.syncServer()
    this.tell()
  }

  async here(path: string): Promise<void> {
    const mount = sharedSpaceOf(this.mounted(), path)
    if (!mount || !this.host.account() || this.host.locked()) return
    const now = this.host.clock()
    if (now < (this.presenceRefused.get(mount.doc) ?? 0) || now - (this.presenceSent.get(mount.doc) ?? -Infinity) < PRESENCE_GAP_MS) return
    this.presenceSent.set(mount.doc, now)
    const { item, tried } = this.host.workingOn(mount.doc)
    try {
      const server = await this.host.open()
      if (!server.features.includes('presence')) return
      await server.transport.sendPresence(mount.doc, new TextEncoder().encode(JSON.stringify({ here: true, ...(item === null ? {} : { on: item }) })))
      this.sawMember(mount.doc, server.user)
    } catch (e) {
      if (e instanceof PresenceLimited) this.presenceRefused.set(mount.doc, now + e.retryAfter * 1000)
      else this.presenceSent.delete(mount.doc)
    } finally {
      tried()
    }
  }

  sawMember(doc: string, name: string): void {
    if (!this.mountOf(doc)) return
    const seen = this.seen.get(doc) ?? new Map<string, number>()
    this.seen.set(doc, seen.set(name, this.host.clock()))
    if (!this.host.state().known[doc]?.members.some((member) => member.name === name)) this.fresh.delete(doc)
    this.tell()
  }

  memberEvents(doc: string): MemberEvent[] {
    return this.host.state().known[doc]?.events ?? []
  }

  isMember(doc: string, name: string): boolean {
    return name !== this.me && (this.host.state().known[doc]?.members.some((member) => member.name === name) ?? false)
  }

  mayWrite(doc: string, name: string): boolean {
    return this.isMember(doc, name) && this.host.state().known[doc].members.some((member) => member.name === name && member.role !== 'read' && member.state === 'member')
  }

  memberNames(doc: string): string[] {
    return peopleIn(this.host.state().known[doc])
  }

  documentChanged(doc: string): void {
    this.fresh.delete(doc)
  }

  everythingChanged(): void {
    this.fresh.clear()
  }

  async beforeSync(): Promise<void> {
    const mounts = this.host.mounts()
    if (!mounts || !this.host.filesOn()) return
    const { joining, fromBefore } = this.host.state()
    const waiting = Object.keys(joining).filter((doc) => !this.joiningNow.has(doc))
    if (!waiting.length && !fromBefore.length) return
    try {
      const { client } = await this.host.open()
      const mine = await joinedDocs(client)
      for (const doc of fromBefore) if (!mine.has(doc) && this.mountOf(doc)) await mounts.unmount(doc)
      this.change((state) => ({ ...state, fromBefore: [] }))
      for (const doc of waiting) {
        if (this.joiningNow.has(doc)) continue
        if (mine.has(doc) && mine.get(doc) === this.ownerOf(doc) && !this.mountOf(doc)) await mounts.mount(doc, joining[doc])
        this.change((state) => ({ ...state, joining: without(state.joining, doc) }))
        if (!this.mountOf(doc)) this.forget(doc)
      }
    } catch {
      return
    }
  }

  async afterSync(): Promise<void> {
    await this.releaseEnded()
    await this.host.keepOwners()
    await this.deleteEnded()
    this.rememberNames()
    const mounted = new Set(this.mounted().map((mount) => mount.doc))
    const { known, sharing, joining } = this.host.state()
    for (const doc of new Set([...Object.keys(known), ...sharing])) if (!mounted.has(doc) && !this.joiningNow.has(doc) && !(doc in joining)) this.forget(doc)
    const freshFor = this.host.hearsOfMembers() ? MEMBERS_FOR_MS_WHEN_TOLD : MEMBERS_FOR_MS
    const stale = [...mounted].filter((doc) => this.host.clock() - (this.fresh.get(doc) ?? -Infinity) >= freshFor)
    if (stale.length) {
      try {
        const server = await this.host.open()
        for (const doc of stale) await this.readMembers(server, doc)
      } catch {
        this.tell()
        return
      }
    }
    this.tell()
  }

  ownerOf(doc: string): string | null {
    return this.host.state().known[doc]?.owner || null
  }

  mayCreate(doc: string): boolean {
    const { known, sharing } = this.host.state()
    return sharing.includes(doc) || known[doc]?.owner === this.me
  }

  private async releaseEnded(): Promise<void> {
    const mounts = this.host.mounts()
    if (!mounts || !this.host.account() || this.host.locked()) return
    try {
      const { transport } = await this.host.open()
      for (const doc of transport.endedSpaces(this.mounted().map((mount) => mount.doc))) if (!this.joiningNow.has(doc)) await mounts.unmount(doc)
    } catch {
      return
    }
  }

  private async deleteEnded(): Promise<void> {
    const ending = Object.entries(this.host.state().ending ?? {})
    if (!ending.length || !this.host.account() || this.host.locked()) return
    try {
      const server = await this.host.open()
      if (!server.features.includes(DELETE_SPACE_FEATURE)) return
      for (const [doc, files] of ending) {
        if (!this.mountOf(doc)) {
          if (!(await this.host.isKept(server, files))) continue
          await deleteSpace(server.client, doc)
        }
        this.change((state) => ({ ...state, ending: without(state.ending ?? {}, doc) }))
      }
    } catch {
      return
    }
  }

  tell(): void {
    const spaces = this.summaries()
    const now = JSON.stringify(spaces)
    if (now === this.told || (!spaces.length && !this.told)) return
    this.told = now
    this.host.emit(spaces)
  }

  private get me(): string {
    return this.host.account()?.user ?? ''
  }

  private mounted(): SharedSpaceMount[] {
    return this.host.mounts()?.mounts() ?? []
  }

  private mountOf(doc: string): SharedSpaceMount | null {
    return this.mounted().find((mount) => mount.doc === doc) ?? null
  }

  private requireMounts(): SharedSpaceEngine {
    const mounts = this.host.mounts()
    if (!mounts) throw new Error('Shared spaces are not available on this device yet.')
    return mounts
  }

  private requireMount(path: string): SharedSpaceMount {
    const mount = this.mounted().find((candidate) => candidate.path === path)
    if (!mount) throw new Error('This space is not shared.')
    return mount
  }

  private async server(): Promise<SpaceServer> {
    if (!this.host.account()) throw new Error(NOT_CONNECTED)
    if (this.host.locked()) throw new Error(UNLOCK_FIRST)
    const server = await this.host.open()
    if (!SHARED_SPACES_FEATURES.every((feature) => server.features.includes(feature))) throw new Error(SERVER_TOO_OLD)
    return server
  }

  private async owned(path: string, what: string): Promise<{ mount: SharedSpaceMount; server: SpaceServer }> {
    const mount = this.requireMount(path)
    const server = await this.server()
    let list = await members(server.client, mount.doc)
    if (!list.length) {
      const problem = await this.host.syncServer()
      list = await members(server.client, mount.doc)
      if (!list.length) throw new Error(problem ?? NOT_ARRIVED)
    }
    if (list.find((member) => member.name === server.user)?.role !== 'owner') throw new Error(`Only the owner of a shared space can ${what}.`)
    return { mount, server }
  }

  private async look(link: ParsedLink): Promise<{ server: SpaceServer; keys: LinkKeys; opened: Awaited<ReturnType<typeof readLink>>; content: LinkContent }> {
    const server = await this.server()
    const keys = await linkKeys(link)
    const opened = await readLink(server.client, link.id, keys.proof)
    const content = await openLink(keys.key, opened.doc, link.id, opened.data)
    if (!content) throw new Error('This link cannot be opened. Copy the whole link again, or ask whoever sent it for a new one.')
    return { server, keys, opened, content }
  }

  private async joinOnce(link: ParsedLink): Promise<SharedSpaceMount> {
    const { server, keys, opened, content } = await this.look(link)
    const mount = this.mountOf(opened.doc)
    if (mount) {
      if (opened.owner === this.ownerOf(opened.doc) && opened.owner !== this.me && content.owner) this.host.rememberOwner(opened.doc, content.owner)
      return mount
    }
    return this.taking(opened.doc, { ...opened, ownerKey: content.owner ?? null }, content.name, async () => {
      const { publicKey } = server.codec
      const proof = publicKey ? await memberProof(content.keys[0].raw, opened.doc, { name: server.user, publicKey }) : undefined
      if (!opened.member) await joinLink(server.client, link.id, keys.proof, await server.codec.wrapKeys(opened.doc, content.keys), proof)
      server.codec.startWith(opened.doc, content.keys.map((key) => key.id))
      server.codec.forget(opened.doc)
    })
  }

  private async taking(doc: string, { owner, role, ownerKey }: { owner: string; role: SyncRole; ownerKey: string | null }, name: string, become: () => Promise<void>): Promise<SharedSpaceMount> {
    const mounts = this.requireMounts()
    this.joiningNow.add(doc)
    try {
      this.host.keepOutOfOpenStorage(doc)
      this.change((state) => ({ ...state, known: { ...state.known, [doc]: { role: owner === this.me ? 'owner' : role, owner, members: [] } }, joining: { ...state.joining, [doc]: name } }))
      if (ownerKey && owner !== this.me) this.host.rememberOwner(doc, ownerKey)
      try {
        await become()
      } catch (e) {
        if (e instanceof ServerRefused) this.giveUpJoining(doc)
        throw e
      }
      await this.host.betweenSyncs(async () => {
        if (!this.mountOf(doc)) await mounts.mount(doc, name)
      })
      this.change((state) => ({ ...state, joining: without(state.joining, doc) }))
      this.tell()
    } finally {
      this.joiningNow.delete(doc)
    }
    this.fresh.delete(doc)
    await this.host.syncServer()
    this.tell()
    const mount = this.mountOf(doc)
    if (!mount) throw new Error('The shared space was taken away while you joined it.')
    return mount
  }

  private giveUpJoining(doc: string): void {
    this.change((state) => ({ ...state, joining: without(state.joining, doc) }))
    this.forget(doc)
  }

  async endHere(): Promise<void> {
    const mounts = this.host.mounts()
    if (!mounts || !this.mounted().length) return
    this.rememberNames()
    await this.host.betweenSyncs(async () => {
      for (const { doc } of this.mounted()) await mounts.unmount(doc)
    })
  }

  private async endForEveryone(server: SpaceServer, doc: string, list: Member[]): Promise<void> {
    for (const link of await docLinks(server.client, doc)) await revokeLink(server.client, doc, link.id)
    for (const member of list) if (member.name !== server.user) await endMembership(server.client, doc, member.name)
  }

  private change(edit: (state: SpacesState) => SpacesState): void {
    this.host.saveState(edit(this.host.state()))
  }

  private forget(doc: string): void {
    this.change((state) => ({ ...state, known: without(state.known, doc), sharing: state.sharing.filter((other) => other !== doc) }))
    this.host.rememberOwner(doc, null)
    this.seen.delete(doc)
    this.fresh.delete(doc)
    const addresses = this.host.addresses()
    const kept = Object.fromEntries(Object.entries(addresses).filter(([, address]) => address.doc !== doc))
    if (Object.keys(kept).length !== Object.keys(addresses).length) this.host.saveAddresses(kept)
  }

  private knownSpace(doc: string): Pick<KnownSpace, 'role' | 'owner'> {
    const { known, sharing } = this.host.state()
    if (known[doc]) return known[doc]
    return sharing.includes(doc) ? { role: 'owner', owner: this.me } : { role: 'read', owner: '' }
  }

  private isHere(doc: string, name: string): boolean {
    const at = this.seen.get(doc)?.get(name)
    return at !== undefined && this.host.clock() - at < HERE_FOR_MS
  }

  private async readMembers(server: SpaceServer, doc: string): Promise<Member[]> {
    const list = await members(server.client, doc)
    const mine = list.find((member) => member.name === server.user)
    if (!mine) return []
    const space: KnownSpace = {
      role: mine.role,
      owner: list.find((member) => member.role === 'owner')?.name ?? '',
      members: list.map(({ name, role, state }) => ({ name, role, state: state ?? 'member' }))
    }
    this.fresh.set(doc, this.host.clock())
    const { known, sharing } = this.host.state()
    const confirmed = mine.role === 'owner' ? known[doc]?.confirmed : undefined
    const events = this.eventsWith(known[doc], space, server.user)
    if (events.length) space.events = events
    if (events.at(-1) !== known[doc]?.events?.at(-1)) this.host.membersChanged(doc)
    if (confirmed) space.confirmed = { ...confirmed, people: Object.fromEntries(Object.entries(confirmed.people).filter(([name]) => list.some((member) => member.name === name))) }
    if (sharing.includes(doc) || JSON.stringify(known[doc]) !== JSON.stringify(space)) {
      this.change((state) => ({ ...state, known: { ...state.known, [doc]: space }, sharing: state.sharing.filter((other) => other !== doc) }))
    }
    if (mine.role === 'owner') await this.confirmMembers(server, doc, list)
    return list
  }

  private eventsWith(before: KnownSpace | undefined, now: KnownSpace, me: string): MemberEvent[] {
    const [there, here] = [peopleIn(before), peopleIn(now)]
    const at = this.host.clock()
    const news = there.length ? [...here.filter((name) => !there.includes(name)).map((name) => ({ name, at, joined: true })), ...there.filter((name) => !here.includes(name)).map((name) => ({ name, at, joined: false }))] : []
    return [...(before?.events ?? []), ...news.filter(({ name }) => name !== me)].slice(-MOST_EVENTS)
  }

  private confirmedPerson(doc: string, keyId: string, name: string): string | null {
    const confirmed = this.host.state().known[doc]?.confirmed
    return confirmed?.keys.includes(keyId) && Object.hasOwn(confirmed.people, name) ? confirmed.people[name] : null
  }

  private confirm(doc: string, keyId: string, person: Person): void {
    this.change((state) => {
      const space = state.known[doc] ?? { ...this.knownSpace(doc), members: [] }
      const before = space.confirmed?.keys.includes(keyId) ? space.confirmed : { keys: [keyId], people: {} }
      return { ...state, known: { ...state.known, [doc]: { ...space, confirmed: { ...before, people: { ...before.people, [person.name]: person.publicKey } } } } }
    })
  }

  private async confirmMembers(server: SpaceServer, doc: string, list: Member[]): Promise<void> {
    if (this.host.pendingRemovals(doc).length) return
    const others = list.filter((member) => member.name !== server.user)
    if (!others.length) return
    const storesProofs = server.features.includes(MEMBER_PROOF_FEATURE)
    try {
      const [newest] = await server.codec.rawKeys(doc)
      for (const { name, proof } of others) {
        const known = this.confirmedPerson(doc, newest.id, name)
        if (known === null && !proof) continue
        const publicKey = known ?? (await lookUp(server.client, name)).publicKey
        const wanted = await memberProof(newest.raw, doc, { name, publicKey })
        if (known === null && proof === wanted) {
          this.host.pinIfNew(name, publicKey)
          this.confirm(doc, newest.id, { name, publicKey })
        } else if (known !== null && proof !== wanted && storesProofs) await storeMemberProof(server.client, doc, name, wanted)
      }
    } catch {
      this.fresh.delete(doc)
    }
  }

  async rekeying(codec: EncryptedCodec, doc: string): Promise<Rekeying> {
    const [current] = await codec.rawKeys(doc)
    const people: Record<string, string> = {}
    return {
      mayHave: async ({ name, proof }, publicKey) => {
        const isConfirmed = this.confirmedPerson(doc, current.id, name) === publicKey || proof === (await memberProof(current.raw, doc, { name, publicKey }))
        if (isConfirmed) people[name] = publicKey
        return isConfirmed
      },
      storing: (keyId) => {
        this.change((state) => ({ ...state, known: { ...state.known, [doc]: { ...(state.known[doc] ?? { ...this.knownSpace(doc), members: [] }), confirmed: { keys: [keyId, current.id], people } } } }))
      }
    }
  }

  private unshared(path: string, reason: SharedSpaceObstacle | null): SharedSpaceInfo {
    return { path, shared: false, reason, me: this.me, role: null, owner: null, members: [], links: [], canLink: false, pendingRemovals: [] }
  }

  private withProblem(info: SharedSpaceInfo, problem: string | null): SharedSpaceInfo {
    return problem && !info.reason ? { ...info, reason: { kind: 'error', message: problem } } : info
  }

  private describe(doc: string, keys: Record<string, MemberKeys>): SharedSpaceMember[] {
    const list = this.host.state().known[doc]?.members ?? []
    const { role } = this.knownSpace(doc)
    const people = this.host.state().known[doc]?.confirmed?.people ?? {}
    return list.map((member) => ({
      ...NO_KEYS,
      ...keys[member.name],
      ...member,
      me: member.name === this.me,
      here: this.isHere(doc, member.name),
      ...(role === 'owner' && member.role !== 'owner' && !Object.hasOwn(people, member.name) ? { unconfirmed: true } : {})
    }))
  }

  private async changedInfo(mount: SharedSpaceMount): Promise<SharedSpaceInfo> {
    const info = await this.mountInfo(mount)
    this.tell()
    return info
  }

  private async mountInfo(mount: SharedSpaceMount, maySync = false): Promise<SharedSpaceInfo> {
    const { doc, path } = mount
    const base = (): SharedSpaceInfo => ({ path, shared: true, reason: null, me: this.me, ...this.knownSpace(doc), members: this.describe(doc, {}), links: [], canLink: false, pendingRemovals: this.host.pendingRemovals(doc) })
    if (!this.host.account()) return { ...base(), reason: { kind: 'no-server' } }
    if (this.host.signedOut()) return { ...base(), reason: { kind: 'signed-out' } }
    try {
      const server = await this.host.open()
      if (!server.features.includes('shared-spaces')) return { ...base(), reason: { kind: 'server-too-old' } }
      let list = await this.readMembers(server, doc)
      if (!list.length) {
        const problem = maySync ? await this.host.syncServer() : this.host.serverProblem()
        if (!this.mountOf(doc)) return this.unshared(path, null)
        if (maySync) list = await this.readMembers(server, doc)
        if (!list.length) return { ...base(), reason: { kind: 'error', message: problem ?? NOT_ARRIVED } }
      }
      const members = this.describe(doc, await this.host.describeKeys(server, list))
      const canLink = this.knownSpace(doc).role === 'owner' && server.features.includes('share-links') && !this.host.pendingRemovals(doc).length
      return { ...base(), members, canLink, links: this.knownSpace(doc).role === 'owner' && server.features.includes('share-links') ? await this.links(server, doc) : [] }
    } catch (e) {
      return { ...base(), reason: obstacleOf(e) }
    }
  }

  private async links(server: SpaceServer, doc: string): Promise<SharedSpaceLink[]> {
    const before = Object.keys(this.host.addresses())
    const list = await docLinks(server.client, doc)
    const alive = new Set(list.map((link) => link.id))
    const addresses = this.host.addresses()
    const gone = before.filter((id) => addresses[id]?.doc === doc && !alive.has(id))
    if (gone.length) this.host.saveAddresses(Object.fromEntries(Object.entries(addresses).filter(([id]) => !gone.includes(id))))
    return list.map((link) => ({ ...link, url: addresses[link.id]?.doc === doc ? addresses[link.id].url : null }))
  }

  private async obstacle(path: string): Promise<SharedSpaceObstacle | null> {
    if (!this.host.account()) return { kind: 'no-server' }
    const mounts = this.host.mounts()
    if (!mounts || !this.host.filesOn()) return { kind: 'files-off' }
    const place = mounts.obstacle(path)
    if (place && place.kind !== 'deck-shared') return place
    if (this.host.signedOut()) return { kind: 'signed-out' }
    try {
      const server = await this.host.open()
      if (!SHARED_SPACES_FEATURES.every((feature) => server.features.includes(feature))) return { kind: 'server-too-old' }
      const deck = await this.deckSharedAlone(server, path)
      return deck === null ? mounts.obstacle(path) : { kind: 'deck-shared', deck }
    } catch (e) {
      return obstacleOf(e)
    }
  }

  async decide(docs: readonly string[]): Promise<void> {
    const server = await this.host.open()
    for (const doc of docs) this.host.noteSharedAlone(doc, isSharedList(await members(server.client, doc)))
  }

  private async deckSharedAlone(server: SpaceServer, path: string): Promise<string | null> {
    const decks = this.host.decksIn(path).filter((deck) => !isPrivatePath([{ doc: '', path }], deck.path))
    for (let at = 0; at < decks.length; at += CHECKS_AT_ONCE) {
      const some = decks.slice(at, at + CHECKS_AT_ONCE)
      const lists = await Promise.all(some.map((deck) => members(server.client, deck.doc)))
      const shared = lists.map(isSharedList)
      some.forEach((deck, i) => this.host.noteSharedAlone(deck.doc, shared[i]))
      if (shared.includes(true)) return some[shared.indexOf(true)].name
    }
    return null
  }
}
