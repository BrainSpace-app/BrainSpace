import { availableParallelism } from 'node:os'
import { Worker } from 'node:worker_threads'

// Each card's most similar cards by their embeddings: every card against every other, as dot products of unit
// vectors (cosine similarity). The cards' vectors lie in one flat array, a row per card.
//
// Two ways, with the same result to the last bit: `compareRows` in this thread (the graph steps call it a few rows at
// a time and pause between), or `compareInWorkers`, which splits the rows over worker threads. `keepBest` and
// `compareRows` use nothing from outside themselves: the workers run their source text, so no worker file has to be
// bundled with the app.

/**
 * Keeps `other` among `card`'s best `k` (best first, in `bestScore` and `bestOther` at `card * k`) when it beats the
 * worst kept. Ties go to the lower `other`, so the order the pairs come in does not matter.
 */
export function keepBest(bestScore: Float64Array, bestOther: Int32Array, k: number, card: number, other: number, score: number): void {
  const base = card * k
  let at = k - 1
  if (score < bestScore[base + at] || (score === bestScore[base + at] && bestOther[base + at] !== -1 && other > bestOther[base + at])) return
  while (at > 0 && (score > bestScore[base + at - 1] || (score === bestScore[base + at - 1] && other < bestOther[base + at - 1]))) {
    bestScore[base + at] = bestScore[base + at - 1]
    bestOther[base + at] = bestOther[base + at - 1]
    at--
  }
  bestScore[base + at] = score
  bestOther[base + at] = other
}

/**
 * Compares the rows `from` to `to` (not included) with every later row, and offers each pair at or above `min` to
 * both cards' best. Four rows against four at a time: each number read serves four products instead of one, which
 * makes it about three times as fast; each dot product still adds up in the same order, so the scores are the same.
 */
export function compareRows(
  flat: Float32Array,
  n: number,
  dims: number,
  k: number,
  min: number,
  from: number,
  to: number,
  bestScore: Float64Array,
  bestOther: Int32Array
): void {
  const dot = (a: number, b: number): number => {
    const oa = a * dims
    const ob = b * dims
    let sum = 0
    for (let i = 0; i < dims; i++) sum += flat[oa + i] * flat[ob + i]
    return sum
  }
  const offer = (a: number, b: number, score: number): void => {
    if (score < min) return
    keepBest(bestScore, bestOther, k, a, b, score)
    keepBest(bestScore, bestOther, k, b, a, score)
  }
  let a = from
  for (; a + 4 <= to; a += 4) {
    // the pairs among the four rows themselves
    for (let r = a; r < a + 4; r++) for (let b = r + 1; b < a + 4; b++) offer(r, b, dot(r, b))
    // (single statements, not destructuring: no arrays made in the loops)
    const o0 = a * dims
    const o1 = o0 + dims
    const o2 = o1 + dims
    const o3 = o2 + dims
    let b = a + 4
    for (; b + 4 <= n; b += 4) {
      const p0 = b * dims
      const p1 = p0 + dims
      const p2 = p1 + dims
      const p3 = p2 + dims
      let s00 = 0
      let s01 = 0
      let s02 = 0
      let s03 = 0
      let s10 = 0
      let s11 = 0
      let s12 = 0
      let s13 = 0
      let s20 = 0
      let s21 = 0
      let s22 = 0
      let s23 = 0
      let s30 = 0
      let s31 = 0
      let s32 = 0
      let s33 = 0
      for (let i = 0; i < dims; i++) {
        const x0 = flat[o0 + i]
        const x1 = flat[o1 + i]
        const x2 = flat[o2 + i]
        const x3 = flat[o3 + i]
        const y0 = flat[p0 + i]
        const y1 = flat[p1 + i]
        const y2 = flat[p2 + i]
        const y3 = flat[p3 + i]
        s00 += x0 * y0
        s01 += x0 * y1
        s02 += x0 * y2
        s03 += x0 * y3
        s10 += x1 * y0
        s11 += x1 * y1
        s12 += x1 * y2
        s13 += x1 * y3
        s20 += x2 * y0
        s21 += x2 * y1
        s22 += x2 * y2
        s23 += x2 * y3
        s30 += x3 * y0
        s31 += x3 * y1
        s32 += x3 * y2
        s33 += x3 * y3
      }
      offer(a, b, s00)
      offer(a, b + 1, s01)
      offer(a, b + 2, s02)
      offer(a, b + 3, s03)
      offer(a + 1, b, s10)
      offer(a + 1, b + 1, s11)
      offer(a + 1, b + 2, s12)
      offer(a + 1, b + 3, s13)
      offer(a + 2, b, s20)
      offer(a + 2, b + 1, s21)
      offer(a + 2, b + 2, s22)
      offer(a + 2, b + 3, s23)
      offer(a + 3, b, s30)
      offer(a + 3, b + 1, s31)
      offer(a + 3, b + 2, s32)
      offer(a + 3, b + 3, s33)
    }
    // the last few rows that do not make four
    for (; b < n; b++) for (let r = a; r < a + 4; r++) offer(r, b, dot(r, b))
  }
  // the last few of this range's rows, one at a time
  for (; a < to; a++) for (let b = a + 1; b < n; b++) offer(a, b, dot(a, b))
}

/** Empty best lists for `n` cards: no card kept yet. */
export function emptyBest(n: number, k: number): { bestScore: Float64Array; bestOther: Int32Array } {
  return { bestScore: new Float64Array(n * k).fill(-Infinity), bestOther: new Int32Array(n * k).fill(-1) }
}

/** Below this many cards, starting worker threads costs more than it saves. */
export const WORKERS_FROM = 1500

/**
 * The same as `compareRows` over all rows, split over worker threads (one fewer than the processor has cores, at
 * most 8). Each takes a share of the rows with about the same number of pairs, and keeps its own best lists; they are
 * merged here. Rejects when a worker cannot start or fails: the caller can compare in this thread instead.
 */
export async function compareInWorkers(
  flat: Float32Array,
  n: number,
  dims: number,
  k: number,
  min: number,
  threads = Math.max(1, Math.min(8, availableParallelism() - 1)),
  signal?: AbortSignal
): Promise<{ bestScore: Float64Array; bestOther: Int32Array }> {
  signal?.throwIfAborted()
  // the vectors once, in memory all workers share
  const shared = new Float32Array(new SharedArrayBuffer(flat.byteLength))
  shared.set(flat)
  // rows of equal work: row a has n - 1 - a pairs
  const total = (n * (n - 1)) / 2
  const bounds = [0]
  let done = 0
  for (let a = 0; a < n && bounds.length < threads; a++) {
    done += n - 1 - a
    if (done >= (total * bounds.length) / threads) bounds.push(a + 1)
  }
  bounds.push(n)

  const source = `
    const { parentPort, workerData } = require('node:worker_threads')
    ${keepBest.toString()}
    ${compareRows.toString()}
    const { flat, n, dims, k, min, from, to } = workerData
    const bestScore = new Float64Array(n * k).fill(-Infinity)
    const bestOther = new Int32Array(n * k).fill(-1)
    ${compareRows.name}(flat, n, dims, k, min, from, to, bestScore, bestOther)
    parentPort.postMessage({ bestScore, bestOther }, [bestScore.buffer, bestOther.buffer])
  `
  const workers: Worker[] = []
  // stopped: every thread ends at once
  const stop = (): void => {
    for (const worker of workers) void worker.terminate()
  }
  signal?.addEventListener('abort', stop)
  const parts = await Promise.all(
    bounds.slice(0, -1).map(
      (from, i) =>
        new Promise<{ bestScore: Float64Array; bestOther: Int32Array }>((resolve, reject) => {
          const worker = new Worker(source, { eval: true, workerData: { flat: shared, n, dims, k, min, from, to: bounds[i + 1] } })
          workers.push(worker)
          worker.once('message', (result: { bestScore: Float64Array; bestOther: Int32Array }) => {
            resolve(result)
            void worker.terminate()
          })
          worker.once('error', reject)
          worker.once('exit', (code) => {
            const reason: unknown = signal?.reason
            reject(signal?.aborted && reason instanceof Error ? reason : new Error(`a comparing thread ended (code ${code})`))
          })
        })
    )
  ).finally(() => {
    signal?.removeEventListener('abort', stop)
    stop()
  })
  const best = emptyBest(n, k)
  for (const part of parts) {
    for (let card = 0; card < n; card++) {
      for (let j = 0; j < k; j++) {
        const other = part.bestOther[card * k + j]
        if (other === -1) break
        keepBest(best.bestScore, best.bestOther, k, card, other, part.bestScore[card * k + j])
      }
    }
  }
  return best
}
