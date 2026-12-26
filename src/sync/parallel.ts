const HEAVY_BYTES = 8 * 1024 * 1024

export async function eachOf<T>(items: readonly T[], limit: number, run: (item: T, index: number) => Promise<void>, sizeOf: (item: T) => number = () => 0): Promise<void> {
  const running = new Set<Promise<void>>()
  const failures: unknown[] = []
  let heavy = 0
  for (const [index, item] of items.entries()) {
    const isHeavy = sizeOf(item) > HEAVY_BYTES
    while (running.size && (running.size >= limit || (isHeavy && heavy > 0))) await Promise.race(running)
    if (failures.length) break
    if (isHeavy) heavy++
    const task = run(item, index)
      .catch((e: unknown) => void failures.push(e))
      .finally(() => {
        running.delete(task)
        if (isHeavy) heavy--
      })
    running.add(task)
  }
  await Promise.all(running)
  if (failures.length) throw failures[0]
}

export class Ahead {
  private readonly started = new Map<string, Promise<Uint8Array | null>>()
  private readonly waiting: string[]
  private width: number

  constructor(
    keys: readonly string[],
    private readonly limit: number,
    private readonly fetch: (key: string) => Promise<Uint8Array | null>
  ) {
    this.waiting = [...new Set(keys)]
    this.width = Math.min(2, limit)
  }

  async take(key: string): Promise<Uint8Array | null> {
    const at = this.waiting.indexOf(key)
    if (at >= 0) this.waiting.splice(at, 1)
    const wanted = this.started.get(key) ?? this.fetch(key)
    this.started.delete(key)
    this.startMore()
    const data = await wanted
    this.width = data && data.length > HEAVY_BYTES ? 1 : Math.min(this.limit, this.width + 1)
    return data
  }

  skip(key: string): void {
    this.started.delete(key)
    const at = this.waiting.indexOf(key)
    if (at >= 0) this.waiting.splice(at, 1)
  }

  private startMore(): void {
    while (this.started.size + 1 < this.width && this.waiting.length) {
      const key = this.waiting.shift()!
      const started = this.fetch(key)
      started.catch(() => {})
      this.started.set(key, started)
    }
  }
}
