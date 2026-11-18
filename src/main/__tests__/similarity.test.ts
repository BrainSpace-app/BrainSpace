import { describe, expect, it } from 'vitest'
import { compareInWorkers, compareRows, emptyBest, keepBest } from '../similarity'

/** `n` random unit vectors of `dims` numbers, the same each time. */
function vectors(n: number, dims: number): Float32Array {
  const flat = new Float32Array(n * dims)
  let seed = 7
  for (let i = 0; i < flat.length; i++) {
    seed = (seed * 16807) % 2147483647
    flat[i] = seed / 2147483647 - 0.5
  }
  for (let r = 0; r < n; r++) {
    const norm = Math.hypot(...flat.subarray(r * dims, (r + 1) * dims))
    for (let i = 0; i < dims; i++) flat[r * dims + i] /= norm
  }
  return flat
}

/** The plain way: every pair, one dot product at a time. */
function plain(flat: Float32Array, n: number, dims: number, k: number, min: number): ReturnType<typeof emptyBest> {
  const best = emptyBest(n, k)
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      let dot = 0
      for (let i = 0; i < dims; i++) dot += flat[a * dims + i] * flat[b * dims + i]
      if (dot < min) continue
      keepBest(best.bestScore, best.bestOther, k, a, b, dot)
      keepBest(best.bestScore, best.bestOther, k, b, a, dot)
    }
  }
  return best
}

describe('compareRows', () => {
  // 43 rows: not a multiple of four, so the leftover rows and columns are compared too
  const [n, dims, k, min] = [43, 24, 4, 0.1]
  const flat = vectors(n, dims)

  it('keeps the same best cards, with the same scores, as comparing one pair at a time', () => {
    const best = emptyBest(n, k)
    compareRows(flat, n, dims, k, min, 0, n, best.bestScore, best.bestOther)
    expect(best).toEqual(plain(flat, n, dims, k, min))
  })

  it('gives the same in pieces of rows as all at once', () => {
    const best = emptyBest(n, k)
    for (let a = 0; a < n; a += 5) compareRows(flat, n, dims, k, min, a, Math.min(n, a + 5), best.bestScore, best.bestOther)
    expect(best).toEqual(plain(flat, n, dims, k, min))
  })

  it('keeps no card below the minimum', () => {
    const best = emptyBest(n, k)
    compareRows(flat, n, dims, k, 0.99, 0, n, best.bestScore, best.bestOther)
    expect(best.bestOther.every((other) => other === -1)).toBe(true)
  })
})

describe('keepBest', () => {
  it('keeps equal scores by the lower card, in whatever order they come', () => {
    const one = emptyBest(1, 2)
    const two = emptyBest(1, 2)
    for (const other of [5, 3, 9]) keepBest(one.bestScore, one.bestOther, 2, 0, other, 0.5)
    for (const other of [9, 5, 3]) keepBest(two.bestScore, two.bestOther, 2, 0, other, 0.5)
    expect([...one.bestOther]).toEqual([3, 5])
    expect(two).toEqual(one)
  })
})

describe('compareInWorkers', () => {
  it('gives the same as comparing in this thread', async () => {
    const [n, dims, k, min] = [301, 32, 5, 0.2]
    const flat = vectors(n, dims)
    expect(await compareInWorkers(flat, n, dims, k, min, 3)).toEqual(plain(flat, n, dims, k, min))
  })

  it('stops its threads when the signal is aborted', async () => {
    // enough work that it is still running when stopped
    const [n, dims] = [3000, 128]
    const stop = new AbortController()
    const started = performance.now()
    const comparing = compareInWorkers(vectors(n, dims), n, dims, 5, 0.2, 2, stop.signal)
    setTimeout(() => stop.abort(), 50)
    await expect(comparing).rejects.toThrow()
    expect(performance.now() - started).toBeLessThan(1500)
  })
})
