import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SyncProgress } from '../../shared/spaceActivity'
import type { SyncPlace } from '../../shared/sync'
import { eachOf } from '../parallel'
import { SyncTracker } from '../progress'
import { MemoryTransport, type SyncTransport } from '../transport'

const KB = 1024
const MB = 1024 * KB

interface Line {
  perFile: number
  bytesPerSecond: number
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

class SlowTransport extends MemoryTransport {
  constructor(public line: Line) {
    super()
  }

  private wait(bytes: number): Promise<void> {
    return pause(this.line.perFile + (bytes / this.line.bytesPerSecond) * 1000)
  }

  override async getMedia(doc: string, hash: string): Promise<Uint8Array | null> {
    const data = await super.getMedia(doc, hash)
    await this.wait(data?.length ?? 0)
    return data
  }

  override async putMedia(doc: string, hash: string, data: Uint8Array): Promise<void> {
    await this.wait(data.length)
    await super.putMedia(doc, hash, data)
  }
}

interface Seen extends SyncProgress {
  at: number
}

let seen: (Seen | null)[]
let shows: number
let tracker: SyncTracker

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 })
  seen = []
  shows = 0
  tracker = new SyncTracker(Date.now, () => {
    shows++
    seen.push(tracker.progress && { ...tracker.progress, at: Date.now() })
  })
})

afterEach(() => {
  vi.useRealTimers()
})

const attach = <T extends SyncTransport>(transport: T, place: SyncPlace = 'server'): T & SyncTransport => {
  tracker.attach(transport, place)
  return transport
}

async function finished(work: Promise<void>): Promise<number> {
  let end = 0
  void work.finally(() => (end = Date.now()))
  while (!end) await vi.advanceTimersByTimeAsync(100)
  tracker.end()
  return end
}

const progressed = (): Seen[] => seen.filter((one): one is Seen => one !== null)

function errors(end: number, from: number, least = 10_000): number[] {
  return progressed()
    .filter(({ at, remainingMs }) => remainingMs !== null && at >= from && end - at >= least)
    .map(({ at, remainingMs }) => Math.abs(remainingMs! - (end - at)) / (end - at))
}

const middle = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]

function neverBack(): void {
  let done = 0
  for (const one of progressed()) {
    expect(one.done).toBeGreaterThanOrEqual(done)
    expect(one.done).toBeLessThanOrEqual(one.total)
    done = one.done
  }
}

describe('a first sync with many small and a few large files', () => {
  const sizes = [...Array.from({ length: 400 }, (_, i) => (5 + (i % 20)) * KB), 20 * MB, ...Array.from({ length: 200 }, () => 30 * KB), 30 * MB, 10 * MB]

  it.each([
    ['uploads', 'files-out'],
    ['downloads', 'files-in']
  ] as const)('tells about how long the %s take', async (_, stage) => {
    const slow = attach(new SlowTransport({ perFile: 40, bytesPerSecond: 2 * MB }))
    sizes.forEach((size, i) => slow.media.set(`user/${i}`, new Uint8Array(size)))
    tracker.begin(['server'])
    const started = Date.now()
    slow.expect?.(stage, 'user', sizes.map((size, i) => ({ id: String(i), size })))
    const end = await finished(
      (async () => {
        for (const [i, size] of sizes.entries()) await (stage === 'files-in' ? slow.getMedia('user', String(i)) : slow.putMedia('user', String(i), new Uint8Array(size)))
      })()
    )
    expect(progressed()[0].at - started).toBe(2000)
    expect(progressed()[0]).toMatchObject({ phase: stage === 'files-in' ? 'downloading' : 'uploading', total: sizes.reduce((a, b) => a + b, 0) })
    neverBack()
    const off = errors(end, started)
    expect(off.length).toBeGreaterThan(20)
    expect(middle(off)).toBeLessThan(0.2)
    expect(Math.max(...off)).toBeLessThan(0.5)
    expect(shows).toBeLessThanOrEqual(((end - started) / 1000) * 2 + 1)
  })

  it('counts down steadily', async () => {
    const slow = attach(new SlowTransport({ perFile: 40, bytesPerSecond: 2 * MB }))
    tracker.begin(['server'])
    slow.expect?.('files-out', 'user', sizes.map((size, i) => ({ id: String(i), size })))
    await finished(
      (async () => {
        for (const [i, size] of sizes.entries()) await slow.putMedia('user', String(i), new Uint8Array(size))
      })()
    )
    const times = progressed().flatMap(({ remainingMs }) => (remainingMs === null ? [] : [remainingMs]))
    const jumps = times.slice(1).map((ms, i) => ms - times[i])
    expect(Math.max(...jumps)).toBeLessThan(2_000)
  })
})

it('says nothing about a sync under 2 seconds, and leaves no timer behind', async () => {
  const slow = attach(new SlowTransport({ perFile: 100, bytesPerSecond: 100 * MB }))
  tracker.begin(['server'])
  slow.expect?.('files-out', 'user', Array.from({ length: 15 }, (_, i) => ({ id: String(i), size: 10 })))
  await finished(
    (async () => {
      for (let i = 0; i < 15; i++) await slow.putMedia('user', String(i), new Uint8Array(10))
    })()
  )
  expect(shows).toBe(0)
  expect(tracker.progress).toBeNull()
  expect(vi.getTimerCount()).toBe(0)
})

it('has no timer and measures nothing while no sync runs', async () => {
  const slow = attach(new SlowTransport({ perFile: 0, bytesPerSecond: MB }))
  void slow.putMedia('user', 'a', new Uint8Array(3 * MB))
  await vi.advanceTimersByTimeAsync(10_000)
  expect(shows).toBe(0)
  expect(vi.getTimerCount()).toBe(0)
})

it('says nothing while it only reads the documents, as what follows is not known yet', async () => {
  const slow = attach(new SlowTransport({ perFile: 0, bytesPerSecond: MB }))
  tracker.begin(['server'])
  slow.expect?.('documents-in', '', [{ id: 'user', size: null }])
  await vi.advanceTimersByTimeAsync(5_000)
  expect(tracker.progress).toBeNull()
  tracker.end()
})

it('takes the usual size for what has no size yet, and never goes over the total', async () => {
  const slow = attach(new SlowTransport({ perFile: 100, bytesPerSecond: MB }))
  const sizes = Array.from({ length: 200 }, (_, i) => (50 + ((i * 37) % 100)) * KB)
  sizes.forEach((size, i) => slow.media.set(`d-1/${i}`, new Uint8Array(size)))
  tracker.begin(['server'])
  const started = Date.now()
  slow.expect?.('images-in', 'd-1', sizes.map((_, i) => ({ id: String(i), size: null })))
  const end = await finished(
    (async () => {
      for (const i of sizes.keys()) await slow.getMedia('d-1', String(i))
    })()
  )
  neverBack()
  const real = sizes.reduce((a, b) => a + b, 0)
  for (const { total } of progressed().slice(4)) expect(Math.abs(total - real) / real).toBeLessThan(0.2)
  expect(middle(errors(end, started))).toBeLessThan(0.1)
})

it('tells about files with a size while images without one still wait', async () => {
  const slow = attach(new SlowTransport({ perFile: 0, bytesPerSecond: MB }))
  tracker.begin(['server'])
  slow.expect?.('images-in', 'd-1', [{ id: 'image', size: null }])
  slow.expect?.('files-in', 'user', Array.from({ length: 10 }, (_, i) => ({ id: String(i), size: MB })))
  slow.media.set('user/0', new Uint8Array(3 * MB))
  await finished((async () => void (await slow.getMedia('user', '0')))())
  expect(progressed()[0].total).toBeGreaterThan(10 * MB - 1)
})

it('stays in the right range for a file far larger than any it has seen', async () => {
  const slow = attach(new SlowTransport({ perFile: 100, bytesPerSecond: MB }))
  tracker.begin(['server'])
  slow.expect?.('files-out', 'user', [...Array.from({ length: 50 }, (_, i) => ({ id: String(i), size: KB })), { id: 'big', size: 40 * MB }])
  await finished(
    (async () => {
      for (let i = 0; i < 40; i++) await slow.putMedia('user', String(i), new Uint8Array(KB))
    })()
  )
  const { remainingMs } = progressed().at(-1)!
  expect(remainingMs).toBeGreaterThan(20_000)
  expect(remainingMs).toBeLessThan(80_000)
})

describe('an interruption', () => {
  const files = Array.from({ length: 60 }, (_, i) => ({ id: String(i), size: MB }))
  const send = async (slow: MemoryTransport, before: (i: number) => Promise<void> | void): Promise<void> => {
    for (const { id } of files) {
      await before(Number(id))
      await slow.putMedia('user', id, new Uint8Array(MB))
    }
  }

  it('shows nothing any more after the sync ended with an error', async () => {
    const slow = attach(new SlowTransport({ perFile: 0, bytesPerSecond: MB }))
    tracker.begin(['server'])
    slow.expect?.('files-out', 'user', files)
    const failed = send(slow, (i) => {
      if (i === 10) throw new Error('offline')
    }).catch(() => {})
    await finished(failed)
    expect(progressed().length).toBeGreaterThan(0)
    expect(tracker.progress).toBeNull()
    const before = shows
    await vi.advanceTimersByTimeAsync(5_000)
    expect(shows).toBe(before)
  })

  it('is right again after the computer slept', async () => {
    const slow = attach(new SlowTransport({ perFile: 0, bytesPerSecond: MB }))
    tracker.begin(['server'])
    slow.expect?.('files-out', 'user', files)
    let woke = 0
    const end = await finished(
      send(slow, (i) => {
        if (i !== 20) return
        vi.setSystemTime(Date.now() + 3_600_000)
        woke = Date.now()
      })
    )
    const off = errors(end, woke + 1_000)
    expect(off.length).toBeGreaterThan(10)
    expect(Math.max(...off)).toBeLessThan(0.1)
  })

  it('is right again after a slow retry in between', async () => {
    const slow = attach(new SlowTransport({ perFile: 0, bytesPerSecond: MB }))
    tracker.begin(['server'])
    slow.expect?.('files-out', 'user', files)
    let retried = 0
    const end = await finished(
      send(slow, async (i) => {
        if (i !== 20) return
        await pause(8_000)
        retried = Date.now()
      })
    )
    expect(middle(errors(end, retried))).toBeLessThan(0.1)
  })

  it('says more time when the line gets slower', async () => {
    const slow = attach(new SlowTransport({ perFile: 0, bytesPerSecond: 2 * MB }))
    tracker.begin(['server'])
    slow.expect?.('files-out', 'user', files)
    let slower = 0
    const end = await finished(
      send(slow, (i) => {
        if (i !== 20) return
        slow.line = { perFile: 0, bytesPerSecond: MB / 2 }
        slower = Date.now()
      })
    )
    expect(middle(errors(end, slower + 30_000))).toBeLessThan(0.25)
  })
})

it('counts two places as one total, and the second one does not start again at zero', async () => {
  const cloud = attach(new SlowTransport({ perFile: 0, bytesPerSecond: 4 * MB }), 'cloud')
  const server = attach(new SlowTransport({ perFile: 0, bytesPerSecond: 2 * MB }), 'server')
  const files = Array.from({ length: 40 }, (_, i) => ({ id: String(i), size: MB }))
  tracker.begin(['cloud', 'server'])
  const end = await finished(
    (async () => {
      tracker.enter('cloud')
      cloud.expect?.('files-out', 'user', files)
      cloud.expect?.('files-out', 'user', files, 'elsewhere')
      for (const { id } of files) await cloud.putMedia('user', id, new Uint8Array(MB))
      tracker.leave('cloud')
      tracker.enter('server')
      server.expect?.('files-out', 'user', files)
      for (const { id } of files) await server.putMedia('user', id, new Uint8Array(MB))
      tracker.leave('server')
    })()
  )
  neverBack()
  expect(new Set(progressed().map(({ total }) => total))).toEqual(new Set([80 * MB]))
  expect(middle(errors(end, end - 18_000, 3_000))).toBeLessThan(0.1)
})

it('counts the bytes of a large file while it comes in', async () => {
  const parts = 20
  let arrived = 0
  const stream = (): ReadableStream<Uint8Array> => {
    let sent = 0
    return new ReadableStream({
      async pull(controller) {
        await pause(500)
        controller.enqueue(new Uint8Array(MB))
        arrived = Date.now()
        if (++sent === parts) controller.close()
      }
    })
  }
  const request = tracker.fetch((() => Promise.resolve(new Response(stream(), { headers: { 'Content-Length': String(parts * MB) } }))) as unknown as typeof fetch)
  const transport: SyncTransport = new MemoryTransport()
  transport.getMedia = async () => new Uint8Array(await (await request('https://sync.example.org/media/a')).arrayBuffer())
  attach(transport)
  tracker.begin(['server'])
  const started = Date.now()
  transport.expect?.('files-in', 'user', [{ id: 'a', size: null }])
  let data: Uint8Array | null = null
  await finished((async () => void (data = await transport.getMedia('user', 'a')))())
  expect(data!.length).toBe(parts * MB)
  neverBack()
  expect(new Set(progressed().map(({ done }) => done)).size).toBeGreaterThan(10)
  expect(progressed().at(-1)!.total).toBe(parts * MB)
  expect(Math.max(...errors(arrived, started, 1_000))).toBeLessThan(0.3)
})

it('counts six transfers at once, each once, and tells the time they take together', async () => {
  const transport = attach(new SlowTransport({ perFile: 100, bytesPerSecond: 200 * KB }))
  const files = Array.from({ length: 120 }, (_, i) => ({ id: `f${i}`, size: (1 + (i % 5)) * 100 * KB }))
  tracker.begin(['server'])
  const started = Date.now()
  transport.expect?.('files-out', 'user', files)
  const end = await finished(eachOf(files, 6, ({ id, size }) => transport.putMedia('user', id, new Uint8Array(size))))
  neverBack()
  const total = files.reduce((sum, { size }) => sum + size, 0)
  expect(new Set(progressed().map((one) => one.total))).toEqual(new Set([total]))
  expect(middle(errors(end, started + 4_000, 5_000))).toBeLessThan(0.2)
})
