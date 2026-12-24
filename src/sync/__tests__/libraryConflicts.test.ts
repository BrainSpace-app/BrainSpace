import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Bench, contents, remove, rename } from './libraryHarness'

let bench: Bench

beforeEach(() => {
  bench = new Bench()
})
afterEach(() => bench.close())

describe('an item found again under the name another device gave it', () => {
  it('stays, when it was saved as a new file there', async () => {
    const [a, b] = [bench.device('a'), bench.device('b')]
    bench.put(a, 'Math/n.md', 'one')
    await bench.settle(a, b)
    rename(a, 'Math', 'Maths')
    await bench.sync(a)
    remove(b, 'Math')
    bench.put(b, 'Maths/n.md', 'one\nmore')
    await bench.settle(b, a)
    for (const d of [a, b]) {
      expect(contents(d)).toEqual({ 'Maths/': '', 'Maths/n.md': 'one\nmore' })
      expect(d.trashed).toEqual([])
    }
  })

  it('stays, when both devices gave a note the same new name', async () => {
    const [a, b] = [bench.device('a'), bench.device('b')]
    bench.put(a, 'x.md', 'one\ntwo')
    await bench.settle(a, b)
    rename(a, 'x.md', 'y.md')
    await bench.sync(a)
    remove(b, 'x.md')
    bench.put(b, 'y.md', 'ONE\ntwo')
    await bench.settle(b, a)
    for (const d of [a, b]) {
      expect(contents(d)).toEqual({ 'y.md': 'ONE\ntwo' })
      expect(d.trashed).toEqual([])
    }
  })
})
