import type { SyncPlace } from '../shared/sync'
import type { SyncProgress } from '../shared/spaceActivity'
import { ELSEWHERE, type ExpectedTransfer, type SyncTransport, type TransferStage } from './transport'

const SHOWN_AFTER_MS = 2_000
const TICK_MS = 500
const SUSPENDED_AFTER_MS = 10_000
const LONGEST_GAP_MS = 2_000
const STREAMED_FROM = 1024 * 1024
const HALF_LIFE_MS = 12_000
const ENOUGH_MS = 1_000
const BYTES_PER_START = 64 * 1024

type Way = 'in' | 'out'
type Kind = 'documents' | 'files' | 'images'

const GUESSED_SIZE: Record<Kind, number | null> = { documents: 32 * 1024, images: 64 * 1024, files: null }

interface Group {
  place: SyncPlace
  kind: Kind
  way: Way
  waiting: ExpectedTransfer[]
}

interface Running {
  key: string
  kind: Kind
  size: number | null
  received: number
  measured: number
  isClaimed: boolean
}

const wayOf = (stage: TransferStage): Way => (stage.endsWith('-in') ? 'in' : 'out')
const kindOf = (stage: TransferStage): Kind => stage.slice(0, stage.indexOf('-')) as Kind
const groupKey = (place: string, stage: TransferStage, doc: string): string => `${place}/${stage}/${doc}`
const costOf = (bytes: number): number => bytes + BYTES_PER_START

class Pace {
  private cost = 0
  private ms = 0

  add(cost: number, ms: number): void {
    const fade = 0.5 ** (ms / HALF_LIFE_MS)
    this.cost = this.cost * fade + cost
    this.ms = this.ms * fade + ms
  }

  get msPerCost(): number | null {
    return this.cost > 0 && this.ms >= ENOUGH_MS ? this.ms / this.cost : null
  }
}

class SyncRun {
  private readonly groups = new Map<string, Group>()
  private readonly paces = new Map<string, Pace>()
  private readonly sizes = { documents: { count: 0, bytes: 0 }, files: { count: 0, bytes: 0 }, images: { count: 0, bytes: 0 } }
  private readonly startedAt: number
  private lastSeen: number
  private asleep = 0
  private done = 0
  private readonly running = new Set<Running>()
  private readonly since = new Map<string, number>()
  private last: { key: string; at: number } | null = null
  private planned = false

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
    for (const transfer of this.running) if (transfer.key.startsWith(`${place}/`)) this.finish(transfer, null)
  }

  expect(place: SyncPlace, stage: TransferStage, doc: string, transfers: readonly ExpectedTransfer[]): void {
    if (!this.places.has(place)) return
    if (stage !== 'documents-in') this.planned = true
    this.groups.set(groupKey(place, stage, doc), { place, kind: kindOf(stage), way: wayOf(stage), waiting: [...transfers] })
  }

  private take(place: SyncPlace, stages: readonly TransferStage[], doc: string, id: string): { kind: Kind; size: number | null } | null {
    for (const stage of stages) {
      const group = this.groups.get(groupKey(place, stage, doc))
      const at = group?.waiting.findIndex((transfer) => transfer.id === id) ?? -1
      if (group && at >= 0) return { kind: group.kind, size: group.waiting.splice(at, 1)[0].size }
    }
    return null
  }

  start(place: SyncPlace, stages: readonly TransferStage[], doc: string, id: string, size: number | null): Running {
    const now = this.now()
    const key = `${place}/${wayOf(stages[0])}`
    const taken = this.take(place, stages, doc, id)
    const followsOn = this.last?.key === key && now - this.last.at < LONGEST_GAP_MS
    if (!this.isBusy(key)) this.since.set(key, followsOn ? this.last!.at : now)
    const transfer: Running = { key, kind: taken?.kind ?? kindOf(stages[0]), size: size ?? taken?.size ?? null, received: 0, measured: -BYTES_PER_START, isClaimed: false }
    this.running.add(transfer)
    return transfer
  }

  private isBusy(key: string): boolean {
    return [...this.running].some((transfer) => transfer.key === key)
  }

  claim(size: number): Running | null {
    const open = [...this.running].filter((transfer) => transfer.key.endsWith('/in') && !transfer.isClaimed)
    const distance = (transfer: Running): number => (transfer.size === null ? size : Math.abs(size - transfer.size))
    const [closest] = open.sort((a, b) => distance(a) - distance(b))
    if (!closest) return null
    closest.isClaimed = true
    if (closest.kind !== 'documents') closest.size ??= size
    return closest
  }

  receive(transfer: Running, bytes: number): void {
    if (!this.running.has(transfer)) return
    transfer.received += bytes
    const now = this.now()
    if (now - this.since.get(transfer.key)! >= TICK_MS) this.measure(transfer, now)
  }

  private measure(transfer: Running, now: number): void {
    const { key } = transfer
    const pace = this.paces.get(key) ?? new Pace()
    this.paces.set(key, pace)
    pace.add(transfer.received - transfer.measured, now - this.since.get(key)!)
    transfer.measured = transfer.received
    this.since.set(key, now)
  }

  finish(transfer: Running, size: number | null): void {
    if (!this.running.delete(transfer)) return
    if (size !== null) {
      const now = this.now()
      transfer.received = size
      this.measure(transfer, now)
      this.sizes[transfer.kind].count++
      this.sizes[transfer.kind].bytes += size
      this.last = { key: transfer.key, at: now }
    }
    this.done += transfer.received
  }

  private usualSize(kind: Kind): number | null {
    const known = [...this.groups.values()].flatMap((group) => (group.kind === kind ? group.waiting.flatMap(({ size }) => size ?? []) : []))
    const count = this.sizes[kind].count + known.length
    return count ? known.reduce((sum, size) => sum + size, this.sizes[kind].bytes) / count : GUESSED_SIZE[kind]
  }

  private left(): Map<string, { bytes: number; cost: number }> | null {
    const left = new Map<string, { bytes: number; cost: number }>()
    const add = (key: string, bytes: number, cost: number): void => {
      const sum = left.get(key) ?? { bytes: 0, cost: 0 }
      left.set(key, { bytes: sum.bytes + bytes, cost: sum.cost + cost })
    }
    for (const { place, way, kind, waiting } of this.groups.values()) {
      const usual = waiting.some(({ size }) => size === null) ? this.usualSize(kind) : 0
      if (usual === null) return null
      for (const { size } of waiting) add(`${place}/${way}`, size ?? usual, costOf(size ?? usual))
    }
    for (const { key, kind, received, measured, size: known } of this.running) {
      const size = known ?? this.usualSize(kind)
      if (size === null) return null
      add(key, Math.max(0, size - received), Math.max(0, size - measured))
    }
    return left
  }

  private timeFor(left: ReadonlyMap<string, { cost: number }>, now: number): number | null {
    const slowest = Math.max(...[...this.paces.values()].flatMap((pace) => pace.msPerCost ?? []))
    if (slowest === -Infinity) return null
    let ms = 0
    for (const key of new Set([...this.running].map((transfer) => transfer.key))) ms += this.since.get(key)! - now
    for (const [key, { cost }] of left) ms += cost * (this.paces.get(key)?.msPerCost ?? slowest)
    return Math.max(0, Math.round(ms))
  }

  progress(): SyncProgress | null {
    const now = this.now()
    if (!this.planned || now - this.startedAt < SHOWN_AFTER_MS) return null
    const left = this.left()
    if (!left) return null
    const done = this.done + [...this.running].reduce((sum, { received }) => sum + received, 0)
    const total = done + [...left.values()].reduce((sum, { bytes }) => sum + bytes, 0)
    if (total <= 0) return null
    const [current] = this.running
    const key = current?.key ?? this.last?.key ?? [...left.keys()][0]
    return { phase: key?.endsWith('/out') ? 'uploading' : 'downloading', done: Math.round(done), total: Math.round(total), remainingMs: this.timeFor(left, now) }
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

  private async measured<T>(work: () => Promise<T>, begin: (run: SyncRun) => Running, sizeOf: (result: T) => number | null): Promise<T> {
    const { run } = this
    if (!run) return work()
    const transfer = begin(run)
    let size: number | null = null
    try {
      const result = await work()
      size = sizeOf(result)
      return result
    } finally {
      run.finish(transfer, size)
    }
  }

  attach(transport: SyncTransport, place: SyncPlace): void {
    const pull = transport.pull.bind(transport)
    const push = transport.push.bind(transport)
    const getMedia = transport.getMedia.bind(transport)
    const putMedia = transport.putMedia.bind(transport)
    const elsewhere: SyncPlace = place === 'server' ? 'cloud' : 'server'
    transport.expect = (stage, doc, transfers, target) => this.run?.expect(target === ELSEWHERE ? elsewhere : place, stage, doc, transfers)
    transport.pull = (doc, cursor) =>
      cursor !== null
        ? pull(doc, cursor)
        : this.measured(
            () => pull(doc, cursor),
            (run) => run.start(place, ['documents-in'], '', doc, null),
            ({ updates }) => updates.reduce((sum, update) => sum + update.length, 0)
          )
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
      if (!run || !response.ok || !response.body || size < STREAMED_FROM || response.headers.has('Content-Encoding')) return response
      const transfer = run.claim(size)
      if (!transfer) return response
      const body = await readCounting(response.body, (bytes) => run.receive(transfer, bytes))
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
