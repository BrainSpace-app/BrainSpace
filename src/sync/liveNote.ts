import * as Y from 'yjs'
import { mergeText } from '../shared/mergeText'
import { changedPart, type LiveAnswer, type LiveCursor, type LiveSelection, type LiveStep, type TextChange } from '../shared/liveNotes'
import { FILES, setText } from './libraryTree'
import { fromBase64, toBase64 } from './spaceLinks'

const HERE = 'here'
const PEER = 'peer'
const SYNC = 'sync'

export const PART_BYTES = 2100
const MAX_PARTS = 16
const CURSOR_FOR_MS = 30_000
const PEER_FOR_MS = 60_000
const ANSWER_GAP_MS = 2_000
const MAX_LOG = 20_000
const MAX_HELD = 400
const MAX_CLIENTS = 120
const QUIET_MS = 3_000
const MAX_HISTORY = 500

export interface LiveMessage {
  i: string
  c?: [string, string]
  u?: string
  p?: [string, number, number]
  s?: [number, number][]
  h?: string
  bye?: true
}

const isText = (value: unknown, most: number): value is string => typeof value === 'string' && value.length <= most
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

export function readLiveMessage(value: unknown): LiveMessage | null {
  if (typeof value !== 'object' || value === null) return null
  const { i, c, u, p, s, h, bye } = value as Record<string, unknown>
  if (!isText(i, 20) || i === '') return null
  const message: LiveMessage = { i }
  if (Array.isArray(c) && c.length === 2 && c.every((at) => isText(at, 200))) message.c = c as [string, string]
  if (isText(u, 6000)) message.u = u
  if (Array.isArray(p) && p.length === 3 && isText(p[0], 20) && isCount(p[1]) && isCount(p[2]) && p[1] < p[2] && p[2] <= MAX_PARTS) message.p = p as [string, number, number]
  if (Array.isArray(s) && s.length <= MAX_CLIENTS && s.every((one) => Array.isArray(one) && one.length === 2 && one.every(isCount))) message.s = s as [number, number][]
  if (isText(h, 40)) message.h = h
  if (bye === true) message.bye = true
  return message
}

export function fingerprintOf(text: string): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57]
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    a = Math.imul(a ^ code, 2654435761)
    b = Math.imul(b ^ code, 1597334677)
  }
  return `${text.length.toString(36)}.${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`
}

function textIn(doc: Y.Doc, uid: string): Y.Text | null {
  const entry = doc.getMap(FILES).get(uid)
  const text: unknown = entry instanceof Y.Map ? entry.get('text') : null
  return text instanceof Y.Text ? text : null
}

function withoutPending(doc: Y.Doc, known: Uint8Array): Uint8Array {
  const { store } = doc
  const { pendingStructs, pendingDs } = store
  store.pendingStructs = null
  store.pendingDs = null
  try {
    return Y.encodeStateAsUpdate(doc, known)
  } finally {
    store.pendingStructs = pendingStructs
    store.pendingDs = pendingDs
  }
}

interface Peer {
  name: string
  at: number
  cursor: [string, string] | null
  parts: { id: string; data: (Uint8Array | null)[] } | null
  answeredAt: number
  answeredFor: string
}

interface View {
  version: number
  first: TextChange | null
}

export const JOINED = -1

export interface LiveSource {
  state: Uint8Array
  synced: string | null
}

export interface Joining {
  shown: string
  base: string
  onDisk: string
  synced: string | null
}

export class LiveNote {
  readonly id: string
  private readonly doc: Y.Doc
  private readonly text: Y.Text
  private readonly views = new Map<string, View>()
  private readonly peers = new Map<string, Peer>()
  private readonly held = new Set<string>()
  private log: TextChange[][] = []
  private start = 0
  private outbox: Uint8Array[] = []
  private history: Uint8Array[] = []
  private readonly clients = new Set<number>()
  private parts: LiveMessage[] = []
  private sentParts = 0
  private selection: [string, string] | null = null
  private isSelectionNew = false
  private wantsCheck = false
  private wantsBye = false
  private checkedAt = -Infinity
  private changedAt = -Infinity
  private isBroken = false
  private editedHere = false
  private savedText: string | null = null
  leftAt: number | null = null

  static open(uid: string, source: LiveSource, clock: () => number): LiveNote | null {
    const doc = new Y.Doc()
    Y.applyUpdate(doc, source.state, SYNC)
    const text = textIn(doc, uid)
    if (!text || text.toJSON().includes('\r') || text.length !== text.toJSON().length) return null
    return new LiveNote(uid, doc, text, clock)
  }

  private constructor(readonly uid: string, doc: Y.Doc, text: Y.Text, private readonly clock: () => number) {
    this.doc = doc
    this.text = text
    this.id = doc.clientID.toString(36)
    this.clients.add(doc.clientID)
    this.hold(text.toJSON())
    text.observe((event) => this.noteDelta(event))
    doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin === HERE) this.outbox.push(update)
      if (origin !== HERE && origin !== PEER) return
      this.history.push(update)
      this.changedAt = this.clock()
      if (this.history.length > MAX_HISTORY) this.foldHistory()
    })
    doc.on('afterTransaction', (tx: Y.Transaction) => {
      if (tx.origin !== SYNC) for (const type of tx.changed.keys()) if ((type as unknown) !== text) this.isBroken = true
    })
  }

  get isOver(): boolean {
    return this.isBroken || textIn(this.doc, this.uid) !== this.text
  }

  get version(): number {
    return this.start + this.log.length
  }

  get isEdited(): boolean {
    return this.editedHere
  }

  get isWatched(): boolean {
    return this.views.size > 0
  }

  content(): string {
    return this.text.toJSON()
  }

  private noteDelta(event: Y.YTextEvent): void {
    const changes: TextChange[] = []
    let at = 0
    for (const { retain, delete: gone, insert } of event.delta as { retain?: number; delete?: number; insert?: unknown }[]) {
      if (insert !== undefined && typeof insert !== 'string') this.isBroken = true
      const last = changes.at(-1)
      const touching = last && last.to === at ? last : null
      if (retain) at += retain
      if (gone) {
        if (touching) touching.to += gone
        else changes.push({ from: at, to: at + gone, insert: '' })
        at += gone
      }
      if (typeof insert === 'string') {
        if (insert.includes('\r')) this.isBroken = true
        if (touching) touching.insert += insert
        else changes.push({ from: at, to: at, insert })
      }
    }
    if (changes.length) this.log.push(changes)
    if (this.log.length > MAX_LOG) this.trim(this.version - MAX_LOG / 2)
  }

  private trim(version: number): void {
    const gone = Math.max(0, version - this.start)
    this.log.splice(0, gone)
    this.start += gone
  }

  join(view: string, { shown, base, onDisk, synced }: Joining, canEdit: boolean): boolean {
    const withDisk = this.merged(onDisk, synced, this.content())
    const merged = withDisk === null ? null : this.merged(shown, base, withDisk)
    if (merged === null || (merged !== this.content() && !canEdit)) return false
    if (merged !== this.content()) this.write(merged)
    this.views.set(view, { version: this.version, first: changedPart(shown, merged) })
    for (const text of [shown, onDisk, merged]) this.hold(text)
    this.leftAt = null
    this.wantsBye = false
    this.wantsCheck = true
    return true
  }

  private merged(text: string, base: string | null, here: string): string | null {
    if (text.includes('\r')) return null
    if (text === here || text === base || this.holds(text)) return here
    return base === null ? null : mergeText(base, text, here)
  }

  leave(view: string): void {
    this.views.delete(view)
    if (this.isWatched) return
    this.leftAt = this.clock()
    this.selection = null
    this.wantsBye = true
  }

  private write(next: string): void {
    this.doc.transact(() => setText(this.text, next), HERE)
    this.editedHere = true
  }

  step(view: string, { version, changes, selection }: LiveStep, canEdit: boolean): Omit<LiveAnswer, 'saved'> | null {
    const seen = this.views.get(view)
    if (!seen) return null
    const from = version === JOINED ? seen.version : version
    if (from < this.start || from > this.version) return null
    const missed = this.log.slice(from - this.start)
    if (version === JOINED && seen.first) missed.unshift([seen.first])
    const accepted = missed.length === 0 && canEdit && this.fits(changes)
    if (accepted && changes.length) this.apply(changes)
    if (accepted) this.select(selection)
    seen.version = this.version
    this.trim(Math.min(...[...this.views.values()].map((one) => one.version)))
    return { version: this.version, accepted, changes: missed, cursors: this.cursors(), canEdit }
  }

  private fits(changes: readonly TextChange[]): boolean {
    let at = 0
    return changes.every(({ from, to, insert }) => {
      const isInOrder = Number.isSafeInteger(from) && Number.isSafeInteger(to) && from >= at && to >= from && to <= this.text.length && !insert.includes('\r')
      at = to
      return isInOrder
    })
  }

  private apply(changes: readonly TextChange[]): void {
    this.doc.transact(() => {
      for (const { from, to, insert } of [...changes].reverse()) {
        if (to > from) this.text.delete(from, to - from)
        if (insert) this.text.insert(from, insert)
      }
    }, HERE)
    this.editedHere = true
  }

  private select(selection: LiveSelection | null): void {
    const place = (at: number): string => toBase64(Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(this.text, Math.max(0, Math.min(at, this.text.length)))))
    const next: [string, string] | null = selection && [place(selection.anchor), place(selection.head)]
    if (JSON.stringify(next) === JSON.stringify(this.selection)) return
    this.selection = next
    this.isSelectionNew = true
  }

  cursors(): LiveCursor[] {
    const now = this.clock()
    return [...this.peers].flatMap(([id, { name, at, cursor }]) => {
      if (!cursor || now - at >= CURSOR_FOR_MS) return []
      const [anchor, head] = cursor.map((one) => this.placeOf(one))
      return anchor === null || head === null ? [] : [{ id, name, anchor, head }]
    })
  }

  private placeOf(encoded: string): number | null {
    try {
      const place = Y.createAbsolutePositionFromRelativePosition(Y.decodeRelativePosition(fromBase64(encoded)!), this.doc)
      return place?.type === this.text ? place.index : null
    } catch {
      return null
    }
  }

  hasPeers(): boolean {
    const now = this.clock()
    for (const [id, { at }] of this.peers) if (now - at >= PEER_FOR_MS) this.peers.delete(id)
    return this.peers.size > 0
  }

  receive(from: string, message: LiveMessage, mayWrite: boolean): void {
    const id = `${from}/${message.i}`
    if (message.bye) return void this.peers.delete(id)
    const peer = this.peers.get(id) ?? { name: from, at: 0, cursor: null, parts: null, answeredAt: -Infinity, answeredFor: '' }
    peer.at = this.clock()
    this.peers.set(id, peer)
    if (message.u !== undefined && mayWrite) this.take(peer, message.u, message.p)
    peer.cursor = message.c ?? null
    if (message.s) this.compare(peer, message.s, message.h, mayWrite)
  }

  private take(peer: Peer, encoded: string, part?: [string, number, number]): void {
    let update: Uint8Array | null
    try {
      update = this.collect(peer, fromBase64(encoded)!, part)
      if (!update) return
      for (const client of Y.decodeUpdate(update).structs.map((struct) => struct.id.client)) if (this.clients.size < MAX_CLIENTS) this.clients.add(client)
      Y.applyUpdate(this.doc, update, PEER)
    } catch {
      this.check()
      return
    }
    if (this.doc.store.pendingStructs || this.doc.store.pendingDs) this.check()
  }

  private collect(peer: Peer, data: Uint8Array, part?: [string, number, number]): Uint8Array | null {
    if (!part) return data
    const [id, index, count] = part
    if (peer.parts?.id !== id || peer.parts.data.length !== count) peer.parts = { id, data: Array.from({ length: count }, () => null) }
    peer.parts.data[index] = data
    const all = peer.parts.data
    if (all.some((one) => one === null)) return null
    peer.parts = null
    const whole = new Uint8Array(all.reduce((sum, one) => sum + one!.length, 0))
    let at = 0
    for (const one of all) {
      whole.set(one!, at)
      at += one!.length
    }
    return whole
  }

  private check(): void {
    if (this.clock() - this.checkedAt >= ANSWER_GAP_MS) this.wantsCheck = true
  }

  private compare(peer: Peer, theirs: readonly [number, number][], fingerprint: string | undefined, mayWrite: boolean): void {
    const now = this.clock()
    const there = new Map(theirs)
    if (mayWrite && theirs.some(([client, clock]) => clock > this.liveClock(client))) this.check()
    if (!this.history.length || this.outbox.length || this.parts.length || now - peer.answeredAt < ANSWER_GAP_MS) return
    const lacksOps = [...this.clients].some((client) => (there.get(client) ?? 0) < this.liveClock(client))
    const pair = `${fingerprint}/${fingerprintOf(this.content())}`
    const lacksDeletions = fingerprint !== fingerprintOf(this.content()) && now - this.changedAt >= QUIET_MS && peer.answeredFor !== pair
    if (!lacksOps && !lacksDeletions) return
    peer.answeredAt = now
    peer.answeredFor = pair
    this.foldHistory()
    this.outbox.push(lacksOps ? Y.diffUpdate(this.history[0], Y.encodeStateVector(there)) : this.history[0])
  }

  private foldHistory(): void {
    if (this.history.length > 1) this.history = [Y.mergeUpdates(this.history)]
  }

  private liveClock(client: number): number {
    return Y.getState(this.doc.store, client)
  }

  askForCheck(): void {
    this.wantsCheck = true
  }

  next(canEdit: boolean): LiveMessage | null {
    if (!canEdit || !this.hasPeers()) {
      this.outbox = []
      this.parts = []
    }
    if (!this.parts.length && this.outbox.length) this.pack()
    const [part] = this.parts
    if (!part && this.wantsBye) {
      this.wantsBye = false
      return { i: this.id, bye: true }
    }
    if (!part && !this.wantsCheck && !this.isSelectionNew) return null
    this.parts.shift()
    const message: LiveMessage = { ...part, i: this.id, ...(this.selection ? { c: this.selection } : {}) }
    if (this.wantsCheck && !part) {
      message.s = [...this.clients].flatMap((client): [number, number][] => (this.liveClock(client) ? [[client, this.liveClock(client)]] : []))
      message.h = fingerprintOf(this.content())
      this.wantsCheck = false
      this.checkedAt = this.clock()
    }
    this.isSelectionNew = false
    return message
  }

  private pack(): void {
    const update = this.outbox.length > 1 ? Y.mergeUpdates(this.outbox) : this.outbox[0]
    this.outbox = []
    const count = Math.ceil(update.length / PART_BYTES)
    if (count > MAX_PARTS) return
    const id = `${this.id}${(this.sentParts++).toString(36)}`
    this.parts = Array.from({ length: count }, (_, index) => ({
      i: this.id,
      u: toBase64(update.subarray(index * PART_BYTES, (index + 1) * PART_BYTES)),
      ...(count > 1 ? { p: [id, index, count] as [string, number, number] } : {})
    }))
  }

  give(shared: Y.Doc): boolean {
    if (this.isOver || !this.history.length || !textIn(shared, this.uid)) return false
    Y.applyUpdate(shared, withoutPending(this.doc, Y.encodeStateVector(shared)))
    return this.editedHere
  }

  exchange(shared: Y.Doc, mayWrite: boolean): boolean {
    if (this.isOver) return false
    const isEdited = mayWrite && this.editedHere && textIn(shared, this.uid) !== null
    if (mayWrite && textIn(shared, this.uid)) {
      if (this.history.length) Y.applyUpdate(shared, withoutPending(this.doc, Y.encodeStateVector(shared)))
      this.editedHere = false
    }
    Y.applyUpdate(this.doc, Y.encodeStateAsUpdate(shared, Y.encodeStateVector(this.doc)), SYNC)
    if (!this.isOver) this.hold(this.content())
    return isEdited
  }

  private hold(text: string): void {
    const key = fingerprintOf(text)
    this.held.delete(key)
    this.held.add(key)
    if (this.held.size > MAX_HELD) this.held.delete(this.held.values().next().value!)
  }

  holds(text: string): boolean {
    return this.held.has(fingerprintOf(text))
  }

  takeBase(synced: string | null): string | null {
    const base = this.savedText ?? synced
    this.savedText = null
    return base
  }

  textFor(onDisk: string, synced: string | null): string | null {
    const mine = this.content()
    if (this.holds(onDisk)) return mine
    const base = this.savedText ?? synced
    const merged = base === null || onDisk.includes('\r') ? null : mergeText(base, mine, onDisk)
    if (merged !== null && merged !== mine) this.write(merged)
    return merged
  }

  saved(text: string): void {
    this.hold(text)
    this.savedText = text
  }

  destroy(): void {
    this.doc.destroy()
  }
}
