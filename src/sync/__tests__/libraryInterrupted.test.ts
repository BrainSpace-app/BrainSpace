import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Bench, contents, HeldTransport, remove, type Device } from './libraryHarness'

const ROUNDS = 12
let bench: Bench

beforeEach(() => {
  bench = new Bench()
})
afterEach(() => {
  bench.close()
})

async function devices(round: string | number, files: Record<string, string>, names = ['a', 'b']): Promise<Device[]> {
  bench.target = new HeldTransport()
  const list = names.map((name) => bench.device(`${name}${round}`))
  for (const [path, content] of Object.entries(files)) bench.put(list[0], path, content)
  await bench.settle(...list)
  return list
}

describe('a file changed on two devices while one could not send', () => {
  it('keeps the other version when the device goes on changing the file over several syncs', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const [a, b] = await devices(round, { 'p.pdf': 'P' })
      bench.put(a, 'p.pdf', 'A1')
      bench.put(b, 'p.pdf', 'B1')
      await bench.syncAtOnce(a, b)
      bench.put(a, 'p.pdf', 'A2')
      await bench.sync(a)
      const own = Object.entries(contents(a)).find(([, content]) => content === 'A2')![0]
      bench.put(a, own, 'A3')
      await bench.sync(a)
      await bench.settle(b, a)
      expect(contents(b)).toEqual(contents(a))
      expect(Object.values(contents(a))).toEqual(expect.arrayContaining(['A3', 'B1']))
    }
  })

  it('keeps the version another device sent when the own one is deleted, without an old one from a third device', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const [a, b, away] = await devices(round, { 'p.pdf': 'P' }, ['a', 'b', 'c'])
      bench.put(a, 'p.pdf', 'A1')
      await bench.syncWithoutSending(a)
      bench.put(b, 'p.pdf', 'B1')
      await bench.sync(b)
      remove(a, 'p.pdf')
      await bench.sync(a)
      await bench.settle(b, away, a)
      for (const d of [a, b, away]) expect(contents(d)).toEqual({ 'p.pdf': 'B1' })
    }
  })
})
