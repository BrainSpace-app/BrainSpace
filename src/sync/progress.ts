import type { SyncPlace } from '../shared/sync'
import type { SyncProgress } from '../shared/spaceActivity'
import { ELSEWHERE, type ExpectedTransfer, type SyncTransport, type TransferStage } from './transport'
import { TransferPace } from './transferPace'

const SHOWN_AFTER_MS = 2_000
const TICK_MS = 500
const SUSPENDED_AFTER_MS = 10_000
const LONGEST_GAP_MS = 2_000
const STREAMED_FROM = 1024 * 1024
const FAR_BIGGER = 8
const SETTLE_MS = 4_000
const HELD_MS = 10_000
const CLOSE_ENOUGH = 0.12

type Way = 'in' | 'out'
type Kind = 'documents' | 'files' | 'images'

const GUESSED_SIZE: Record<Kind, number | null> = { documents: 32 * 1024, images: 64 * 1024, files: null }

interface Waiting {
  count: number
  size: number | null
}

interface Group {
  place: SyncPlace
  kind: Kind
  way: Way
  waiting: Map<string, Waiting>
}

interface Running {
  place: SyncPlace
  kind: Kind
  way: Way
  size: number | null
  received: number
  since: number
  unmeasured: number
  counted: 0 | 1
}

interface Left {
  count: number
  bytes: number
  largest: number
}

const wayOf = (stage: TransferStage): Way => (stage.endsWith('-in') ? 'in' : 'out')
const kindOf = (stage: TransferStage): Kind => stage.slice(0, stage.indexOf('-')) as Kind
const groupKey = (place: string, stage: TransferStage, doc: string): string => `${place}/${stage}/${doc}`

class SyncRun {
  private readonly groups = new Map<string, Group>()
  private readonly paces = new Map<string, TransferPace>()
  private readonly sizes = { documents: { count: 0, bytes: 0 }, files: { count: 0, bytes: 0 }, images: { count: 0, bytes: 0 } }
  private readonly startedAt: number
  private lastSeen: number
  private asleep = 0
  private done = 0
  private running: Running | null = null
  private lastEnd: { place: SyncPlace; way: Way; at: number } | null = null
  private lastWay: Way | null = null
  private roundTrip = Infinity
  private planned = false
  private shown: { at: number; ms: number; known: number } | null = null

  constructor(
    private readonly clock: () => number,
    private readonly places: Set<SyncPlace>
  ) {
    this.startedAt = this.lastSeen = clock()
  }

  private now(): number {
    const at = this.clock()
    const passed = at - this.lastSeen
    if (passed > SUSPENDED_AFTER_MS || passed < 0) this.asleep += passed
    this.lastSeen = at
    return at - this.asleep
  }

  enter(place: SyncPlace): void {
    this.places.add(place)
  }

  leave(place: SyncPlace): void {
    this.places.delete(place)
    for (const [key, group] of this.groups) if (group.place === place) this.groups.delete(key)
    if (this.running?.place === place) this.finish(null)
  }

  expect(place: SyncPlace, stage: TransferStage, doc: string, transfers: readonly ExpectedTransfer[]): void {
    if (!this.places.has(place)) return
    if (stage !== 'documents-in') this.planned = true
    const key = groupKey(place, stage, doc)
    if (!transfers.length) {
      this.groups.delete(key)
      return
    }
    const waiting = new Map<string, Waiting>()
    for (const { id, size } of transfers) {
      const same = waiting.get(id)
      if (same) same.count++
      else waiting.set(id, { count: 1, size })
    }
    this.groups.set(key, { place, kind: kindOf(stage), way: wayOf(stage), waiting })
  }

  private take(place: SyncPlace, stages: readonly TransferStage[], doc: string, id: string): { kind: Kind; size: number | null } | null {
    for (const stage of stages) {
      const group = this.groups.get(groupKey(place, stage, doc))
      const waiting = group?.waiting.get(id)
      if (!group || !waiting) continue
      if (--waiting.count === 0) group.waiting.delete(id)
      return { kind: group.kind, size: waiting.size }
    }
    return null
  }

  answered(ms: number): void {
    if (ms >= 1) this.roundTrip = Math.min(this.roundTrip, ms)
  }

  start(place: SyncPlace, stages: readonly TransferStage[], doc: string, id: string, size: number | null): void {
    const now = this.now()
    const way = wayOf(stages[0])
    const taken = this.take(place, stages, doc, id)
    const { lastEnd } = this
    const followsOn = lastEnd?.place === place && lastEnd.way === way && now - lastEnd.at < LONGEST_GAP_MS
    this.running = { place, way, kind: taken?.kind ?? kindOf(stages[0]), size: size ?? taken?.size ?? null, received: 0, since: followsOn ? lastEnd.at : now, unmeasured: 0, counted: 1 }
    this.lastWay = way
  }

  sized(size: number): void {
    if (this.running && this.running.kind !== 'documents') this.running.size ??= size
  }

  get isReceiving(): boolean {
    return this.running?.way === 'in'
  }

  receive(bytes: number): void {
    const { running } = this
    if (!running) return
    running.received += bytes
    running.unmeasured += bytes
    const now = this.now()
    if (now - running.since >= TICK_MS) this.measure(running, now)
  }

  private measure(running: Running, now: number): void {
    this.paceOf(running.place, running.way).add(running.counted, running.unmeasured, now - running.since)
    running.counted = 0
    running.unmeasured = 0
    running.since = now
  }

  finish(size: number | null): void {
    const { running } = this
    this.running = null
    if (!running) return
    const now = this.now()
    if (size === null) {
      this.done += this.receivedOf(running)
      return
    }
    running.unmeasured += Math.max(0, size - running.received)
    this.measure(running, now)
    this.done += Math.max(size, this.receivedOf(running))
    this.sizes[running.kind].count++
    this.sizes[running.kind].bytes += size
    this.lastEnd = { place: running.place, way: running.way, at: now }
  }

  private receivedOf(running: Running): number {
    return running.size === null ? running.received : Math.min(running.received, running.size)
  }

  private paceOf(place: SyncPlace, way: Way): TransferPace {
    const key = `${place}/${way}`
    const pace = this.paces.get(key) ?? new TransferPace(() => (this.roundTrip === Infinity ? 0 : this.roundTrip))
    this.paces.set(key, pace)
    return pace
  }

  private usualSize(kind: Kind): number | null {
    const known = { ...this.sizes[kind] }
    for (const group of this.groups.values()) {
      if (group.kind !== kind) continue
      for (const { count, size } of group.waiting.values()) {
        if (size === null) continue
        known.count += count
        known.bytes += count * size
      }
    }
    return known.count ? known.bytes / known.count : GUESSED_SIZE[kind]
  }

  private left(): Map<string, Left> | null {
    const left = new Map<string, Left>()
    const usual = new Map<Kind, number | null>()
    const sizeOf = (kind: Kind, size: number | null): number | null => {
      if (size !== null) return size
      if (!usual.has(kind)) usual.set(kind, this.usualSize(kind))
      return usual.get(kind)!
    }
    const add = (place: SyncPlace, way: Way, count: number, bytes: number, largest: number): void => {
      const key = `${place}/${way}`
      const sum = left.get(key) ?? { count: 0, bytes: 0, largest: 0 }
      left.set(key, { count: sum.count + count, bytes: sum.bytes + bytes, largest: Math.max(sum.largest, largest) })
    }
    for (const group of this.groups.values()) {
      for (const waiting of group.waiting.values()) {
        const size = sizeOf(group.kind, waiting.size)
        if (size === null) return null
        add(group.place, group.way, waiting.count, waiting.count * size, size)
      }
    }
    if (this.running) {
      const size = sizeOf(this.running.kind, this.running.size)
      if (size === null) return null
      add(this.running.place, this.running.way, this.running.counted, Math.max(0, size - this.receivedOf(this.running)), size)
    }
    return left
  }

  private timeFor(left: Map<string, Left>, now: number): number | null {
    let ms = 0
    let known = 0
    let borrowed = 0
    const slowest = [...this.paces.values()].filter((pace) => pace.isKnown).sort((a, b) => b.msPerByte - a.msPerByte)[0]
    for (const [key, { count, bytes, largest }] of left) {
      if (!count && !bytes) continue
      const pace = this.paces.get(key)
      const running = this.running && `${this.running.place}/${this.running.way}` === key ? this.running : null
      if (!pace?.isKnown) {
        if (!slowest) return null
        borrowed += bytes
        ms += slowest.timeFor(count, bytes)
        continue
      }
      if (!this.shown && largest > pace.largest * FAR_BIGGER) return null
      known += bytes
      const open = running ? now - running.since : 0
      const current = running ? { count: running.counted, bytes: Math.max(0, (running.size ?? this.usualSize(running.kind) ?? 0) - this.receivedOf(running)) } : null
      const expected = current ? pace.timeFor(current.count, current.bytes) : 0
      if (open > expected && current) ms += pace.with(current.count, current.bytes, open).timeFor(count - current.count, bytes - current.bytes) + expected * 0.05
      else ms += pace.timeFor(count, bytes) - open
    }
    return borrowed > known ? null : Math.max(0, ms)
  }

  private wayNow(left: Map<string, Left>): Way {
    const ways = [...left].filter(([, { bytes }]) => bytes > 0).sort(([, a], [, b]) => b.bytes - a.bytes).map(([key]): Way => (key.endsWith('/out') ? 'out' : 'in'))
    return this.lastWay && (ways.includes(this.lastWay) || !ways.length) ? this.lastWay : (ways[0] ?? 'in')
  }

  private steady(ms: number | null, now: number): number | null {
    if (ms === null) {
      if (this.shown && now - this.shown.known > HELD_MS) this.shown = null
      return this.shown && Math.max(0, this.shown.ms - (now - this.shown.at))
    }
    if (!this.shown) {
      this.shown = { at: now, ms, known: now }
      return ms
    }
    const passed = now - this.shown.at
    const counted = Math.max(0, this.shown.ms - passed)
    const off = ms - counted
    const pull = Math.abs(off) <= CLOSE_ENOUGH * Math.max(ms, counted) ? 0.25 : 1
    this.shown = { at: now, ms: counted + off * (1 - Math.exp((-passed * pull) / SETTLE_MS)), known: now }
    return this.shown.ms
  }

  progress(): SyncProgress | null {
    const now = this.now()
    if (!this.planned || now - this.startedAt < SHOWN_AFTER_MS) return null
    const left = this.left()
    if (!left) return null
    const done = this.done + (this.running ? this.receivedOf(this.running) : 0)
    const total = done + [...left.values()].reduce((sum, { bytes }) => sum + bytes, 0)
    if (total <= 0) return null
    const remaining = this.steady(this.timeFor(left, now), now)
    return { phase: this.wayNow(left) === 'in' ? 'downloading' : 'uploading', done: Math.round(done), total: Math.round(total), remainingMs: remaining === null ? null : Math.round(remaining) }
  }
}

export class SyncTracker {
  private run: SyncRun | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private current: SyncProgress | null = null

  constructor(
    private readonly clock: () => number,
    private readonly show: () => void
  ) {}

  get progress(): SyncProgress | null {
    return this.current
  }

  begin(places: readonly SyncPlace[]): void {
    this.run = new SyncRun(this.clock, new Set(places))
    this.timer = setTimeout(() => this.tick(), SHOWN_AFTER_MS)
  }

  enter(place: SyncPlace): void {
    this.run?.enter(place)
  }

  leave(place: SyncPlace): void {
    this.run?.leave(place)
  }

  end(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.run = null
    this.current = null
  }

  private tick(): void {
    if (!this.run) return
    this.timer = setTimeout(() => this.tick(), TICK_MS)
    const before = this.current
    this.current = this.run.progress()
    if (JSON.stringify(before) !== JSON.stringify(this.current)) this.show()
  }

  private async measured<T>(work: () => Promise<T>, begin: (run: SyncRun) => void, sizeOf: (result: T) => number | null): Promise<T> {
    const { run } = this
    if (!run) return work()
    begin(run)
    let size: number | null = null
    try {
      const result = await work()
      size = sizeOf(result)
      return result
    } finally {
      run.finish(size)
    }
  }

  private async answered<T>(work: Promise<T>): Promise<T> {
    const started = this.clock()
    const result = await work
    this.run?.answered(this.clock() - started)
    return result
  }

  attach(transport: SyncTransport, place: SyncPlace): void {
    const listDocs = transport.listDocs.bind(transport)
    const hasMedia = transport.hasMedia.bind(transport)
    const pull = transport.pull.bind(transport)
    const push = transport.push.bind(transport)
    const getMedia = transport.getMedia.bind(transport)
    const putMedia = transport.putMedia.bind(transport)
    const elsewhere: SyncPlace = place === 'server' ? 'cloud' : 'server'
    transport.expect = (stage, doc, transfers, target) => this.run?.expect(target === ELSEWHERE ? elsewhere : place, stage, doc, transfers)
    transport.pull = (doc, cursor) =>
      cursor !== null
        ? this.answered(pull(doc, cursor))
        : this.measured(
            () => this.answered(pull(doc, cursor)),
            (run) => run.start(place, ['documents-in'], '', doc, null),
            ({ updates }) => updates.reduce((sum, update) => sum + update.length, 0)
          )
    transport.listDocs = () => this.answered(listDocs())
    transport.hasMedia = (doc, hashes) => this.answered(hasMedia(doc, hashes))
    transport.push = (doc, update) =>
      this.measured(
        () => push(doc, update),
        (run) => run.start(place, ['documents-out'], '', doc, update.length),
        () => update.length
      )
    transport.getMedia = (doc, hash) =>
      this.measured(
        () => getMedia(doc, hash),
        (run) => run.start(place, ['files-in', 'images-in'], doc, hash, null),
        (data) => data?.length ?? null
      )
    transport.putMedia = (doc, hash, data) =>
      this.measured(
        () => putMedia(doc, hash, data),
        (run) => run.start(place, ['files-out', 'images-out'], doc, hash, data.length),
        () => data.length
      )
  }

  fetch(request: typeof fetch): typeof fetch {
    return (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const response = await request(input, init)
      const { run } = this
      const size = Number(response.headers.get('Content-Length') ?? 0)
      if (!run?.isReceiving || !response.ok || !response.body || size < STREAMED_FROM || response.headers.has('Content-Encoding')) return response
      run.sized(size)
      const body = await readCounting(response.body, (bytes) => run.receive(bytes))
      return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers })
    }) as typeof fetch
  }
}

async function readCounting(body: ReadableStream<Uint8Array>, count: (bytes: number) => void): Promise<Blob> {
  const chunks: Uint8Array<ArrayBuffer>[] = []
  const reader = body.getReader()
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    chunks.push(chunk.value as Uint8Array<ArrayBuffer>)
    count(chunk.value.length)
  }
  return new Blob(chunks)
}
