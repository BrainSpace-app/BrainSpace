import { describe, expect, it } from 'vitest'
import { Ahead, eachOf } from '../parallel'

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))
const MB = 1024 * 1024

function tasks() {
  const running = new Map<number, { done: () => void; fail: (e: Error) => void }>()
  let most = 0
  const run = (item: number): Promise<void> =>
    new Promise((resolve, reject) => {
      const end = (then: () => void) => () => {
        running.delete(item)
        then()
      }
      running.set(item, { done: end(resolve), fail: (e) => end(() => reject(e))() })
      most = Math.max(most, running.size)
    })
  return { running, run, most: () => most }
}

describe('eachOf', () => {
  it('runs no more at once than allowed, and all of them', async () => {
    const { running, run, most } = tasks()
    const all = eachOf([0, 1, 2, 3, 4], 2, run)
    const seen: number[] = []
    while (seen.length < 5) {
      await settle()
      const [item, { done }] = [...running][0]
      seen.push(item)
      done()
    }
    await all
    expect(seen).toEqual([0, 1, 2, 3, 4])
    expect(most()).toBe(2)
  })

  it('starts nothing new after a failure, waits for what runs and then fails', async () => {
    const { running, run } = tasks()
    let ended = false
    const all = eachOf([0, 1, 2, 3], 2, run).finally(() => (ended = true))
    all.catch(() => {})
    await settle()
    running.get(0)!.fail(new Error('full'))
    await settle()
    expect([...running.keys()]).toEqual([1])
    expect(ended).toBe(false)
    running.get(1)!.done()
    await expect(all).rejects.toThrow('full')
  })

  it('has only one large file in memory at a time', async () => {
    const { running, run } = tasks()
    const all = eachOf([50, 1, 60], 3, run, (size) => size * MB)
    await settle()
    expect([...running.keys()]).toEqual([50, 1])
    running.get(50)!.done()
    await settle()
    expect([...running.keys()]).toEqual([1, 60])
    for (const { done } of [...running.values()]) done()
    await all
  })
})

describe('Ahead', () => {
  const fetching = (sizeOf: (key: string) => number = () => 1) => {
    const asked: string[] = []
    return { asked, fetch: (key: string) => (asked.push(key), Promise.resolve(new Uint8Array(sizeOf(key)))) }
  }

  it('asks for each once, and for the next ones before they are wanted', async () => {
    const { asked, fetch } = fetching()
    const ahead = new Ahead(['a', 'b', 'c', 'd', 'e', 'f'], 4, fetch)
    await ahead.take('a')
    expect(asked).toEqual(['a', 'b'])
    for (const key of ['b', 'c', 'd', 'e', 'f']) await ahead.take(key)
    expect(asked).toEqual(['a', 'b', 'c', 'd', 'e', 'f'])
  })

  it('asks for nothing early when it may do only one at a time', async () => {
    const { asked, fetch } = fetching()
    await new Ahead(['a', 'b'], 1, fetch).take('a')
    expect(asked).toEqual(['a'])
  })

  it('stops asking early after a large file', async () => {
    const { asked, fetch } = fetching((key) => (key === 'b' ? 9 * MB : 1))
    const ahead = new Ahead(['a', 'b', 'c', 'd', 'e'], 4, fetch)
    await ahead.take('a')
    await ahead.take('b')
    const before = asked.length
    await ahead.take('c')
    expect(asked).toHaveLength(before)
  })

  it('tells a failure only to who wants that file', async () => {
    const ahead = new Ahead(['a', 'b'], 3, (key) => (key === 'b' ? Promise.reject(new Error('offline')) : Promise.resolve(new Uint8Array(1))))
    await expect(ahead.take('a')).resolves.toHaveLength(1)
    await expect(ahead.take('b')).rejects.toThrow('offline')
  })
})
