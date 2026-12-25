import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Bench, contents, HeldTransport, remove, rename, type Device } from './libraryHarness'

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

describe('a sync that was interrupted', () => {
  const steps = Array.from({ length: 30 }, (_, step) => step)

  it('makes no conflict with the own next edit, whenever it stopped', async () => {
    for (const step of steps) {
      const [a, b] = await devices(step, { 'n.md': 'one\n', 'p.pdf': 'P' })
      bench.put(b, 'other.pdf', 'other')
      await bench.sync(b)
      bench.put(a, 'n.md', 'one\ntwo\n')
      bench.put(a, 'p.pdf', 'P2')
      await bench.crashDuringSync(a, step)
      bench.put(a, 'n.md', 'one\nthree\n')
      bench.put(a, 'p.pdf', 'P3')
      await bench.settle(a, b)
      for (const d of [a, b]) expect(contents(d)).toEqual({ 'n.md': 'one\nthree\n', 'other.pdf': 'other', 'p.pdf': 'P3' })
    }
  })

  it('lets a file be deleted afterwards that was changed before', async () => {
    for (const step of steps) {
      const [a, b] = await devices(step, { 'p.pdf': 'P' })
      bench.put(b, 'other.pdf', 'other')
      await bench.sync(b)
      bench.put(a, 'p.pdf', 'P2')
      await bench.crashDuringSync(a, step)
      remove(a, 'p.pdf')
      await bench.settle(a, b)
      for (const d of [a, b]) {
        expect(contents(d)).toEqual({ 'other.pdf': 'other' })
        expect(d.engine.libraryStatus().left).toEqual([])
      }
    }
  })

  it('leaves no temporary name when two files swap their names', async () => {
    for (const step of steps) {
      const [a, b] = await devices(step, { 'x.md': 'X', 'y.md': 'Y' })
      for (const [from, to] of [
        ['x.md', 'z.md'],
        ['y.md', 'x.md'],
        ['z.md', 'y.md']
      ]) {
        rename(a, from, to)
        await bench.sync(a)
      }
      await bench.crashDuringSync(b, step)
      await bench.settle(b, a)
      for (const d of [a, b]) expect(contents(d)).toEqual({ 'x.md': 'Y', 'y.md': 'X' })
    }
  })

  it('makes no conflict with an edit of a file that had just arrived', async () => {
    const [a, b] = await devices(1, {})
    bench.put(a, 'p.pdf', 'P')
    bench.put(a, 'q.pdf', 'Q')
    await bench.sync(a)
    const download = bench.target.getMedia.bind(bench.target)
    await new Promise<void>((quit) => {
      let downloads = 0
      bench.target.getMedia = (doc, hash) => {
        if (++downloads === 1) return download(doc, hash)
        quit()
        return new Promise(() => undefined)
      }
      void bench.sync(b)
    })
    bench.target.getMedia = download
    bench.start(b)
    const [arrived] = Object.keys(contents(b))
    bench.put(b, arrived, 'edited')
    await bench.settle(b, a)
    for (const d of [a, b]) expect(contents(d)).toEqual({ 'p.pdf': 'P', 'q.pdf': 'Q', [arrived]: 'edited' })
  })
})

describe('a file whose content is not at the target', () => {
  it('is named in the status until it arrives', async () => {
    const [a, b] = await devices(1, {})
    bench.put(a, 'p.pdf', 'P')
    await bench.sync(a)
    const { target } = bench
    const real = target.getMedia.bind(target)
    target.getMedia = () => Promise.resolve(null)
    await bench.sync(b)
    expect(b.engine.libraryStatus().left).toMatchObject([{ path: 'p.pdf' }])
    target.getMedia = real
    await bench.sync(b)
    expect(contents(b)).toEqual({ 'p.pdf': 'P' })
    expect(b.engine.libraryStatus().left).toEqual([])
  })
})

describe('folders that changed places while another device was away', () => {
  it('get there when one goes into the folder that takes its name', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const [a, b] = await devices(round, { 'One/n.md': 'one', 'Two/x.md': 'two' })
      rename(a, 'One', 'Two/F')
      await bench.sync(a)
      rename(a, 'Two', 'One')
      await bench.settle(a, b)
      expect(contents(b)).toEqual({ 'One/': '', 'One/F/': '', 'One/F/n.md': 'one', 'One/x.md': 'two' })
      expect(contents(a)).toEqual(contents(b))
      expect(b.engine.libraryStatus().left).toEqual([])
    }
  })
})

describe('a note that took the place of another one on two devices', () => {
  it('leaves no second copy on a device that changed nothing', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const [a, b, c] = await devices(round, { 'X.md': 'stays' }, ['a', 'b', 'c'])
      rename(b, 'X.md', 'A.md')
      bench.put(a, 'A.md', 'goes')
      await bench.sync(a)
      await bench.sync(c)
      remove(a, 'A.md')
      rename(a, 'X.md', 'A.md')
      await bench.syncAtOnce(a, b)
      await bench.settle(a, b, c)
      expect(contents(c)).toEqual({ 'A.md': 'stays' })
      expect(contents(a)).toEqual(contents(c))
      expect(contents(b)).toEqual(contents(c))
    }
  })
})
