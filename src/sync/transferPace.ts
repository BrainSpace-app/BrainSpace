const HALF_LIFE_MS = 12_000
const TYPICAL_SMALL = 64 * 1024
const ENOUGH_TRANSFERS = 4
const ENOUGH_MS = 1_500
const PRIOR = 0.02
const ASSUMED_SMALL_TRANSFERS = 3 / TYPICAL_SMALL

interface Sums {
  nn: number
  nx: number
  xx: number
  nt: number
  xt: number
  n: number
  x: number
  t: number
}

const EMPTY: Sums = { nn: 0, nx: 0, xx: 0, nt: 0, xt: 0, n: 0, x: 0, t: 0 }

export class TransferPace {
  private sums = EMPTY
  private count = 0
  private ms = 0
  largest = 0
  msPerTransfer = 0
  msPerByte = 0

  constructor(private readonly roundTrip: () => number = () => 0) {}

  get isKnown(): boolean {
    return this.sums.x > 0 && (this.count >= ENOUGH_TRANSFERS || this.ms >= ENOUGH_MS) && this.ms >= ENOUGH_MS / 3
  }

  add(count: number, bytes: number, ms: number): void {
    if (ms <= 0 && !bytes) return
    const fade = 0.5 ** (ms / HALF_LIFE_MS)
    const weight = 1 / (count * TYPICAL_SMALL + Math.max(bytes, 1))
    const { nn, nx, xx, nt, xt, n, x, t } = this.sums
    this.sums = {
      nn: nn * fade + weight * count * count,
      nx: nx * fade + weight * count * bytes,
      xx: xx * fade + weight * bytes * bytes,
      nt: nt * fade + weight * count * ms,
      xt: xt * fade + weight * bytes * ms,
      n: n * fade + count,
      x: x * fade + bytes,
      t: t * fade + ms
    }
    this.count += count
    this.ms += ms
    this.largest = count === 0 && bytes > 0 ? Infinity : Math.max(this.largest, bytes)
    this.solve()
  }

  with(count: number, bytes: number, ms: number): TransferPace {
    const next = new TransferPace(this.roundTrip)
    Object.assign(next, this)
    next.add(count, bytes, ms)
    return next
  }

  timeFor(count: number, bytes: number): number {
    return count * this.msPerTransfer + bytes * this.msPerByte
  }

  private solve(): void {
    const { nn, nx, xx, nt, xt, n, x, t } = this.sums
    const evenly = t / Math.max(n * TYPICAL_SMALL + x, 1)
    const [transferPrior, bytePrior] = [Math.max(evenly * TYPICAL_SMALL, this.roundTrip()), evenly]
    const a = nn + ASSUMED_SMALL_TRANSFERS
    const c = xx * (1 + PRIOR) + Number.EPSILON
    const p = nt + ASSUMED_SMALL_TRANSFERS * transferPrior
    const q = xt + xx * PRIOR * bytePrior
    const determinant = a * c - nx * nx
    const perTransfer = determinant > 0 ? (p * c - q * nx) / determinant : 0
    const perByte = determinant > 0 ? (q * a - p * nx) / determinant : 0
    if (perByte <= 0) {
      this.msPerByte = xx > 0 ? Math.max(0, (xt - nx * transferPrior) / xx) : 0
      this.msPerTransfer = a > 0 ? Math.max(0, (p - nx * this.msPerByte) / a) : 0
    } else if (perTransfer <= 0) {
      this.msPerTransfer = 0
      this.msPerByte = x > 0 ? t / x : 0
    } else {
      this.msPerTransfer = perTransfer
      this.msPerByte = perByte
    }
  }
}
