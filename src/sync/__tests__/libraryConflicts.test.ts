import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PdfAnnotations } from '../../main/pdfAnnotations'
import { newGroup, newModule, readSpaces, type Space } from '../../shared/spaces'
import { Bench, contents, HeldTransport, remove, rename, type Device } from './libraryHarness'

let bench: Bench

beforeEach(() => {
  bench = new Bench()
})
afterEach(() => {
  vi.restoreAllMocks()
  bench.close()
})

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

describe('a change the deleting device had not seen', () => {
  const ways = {
    'an edit': (d: Device) => bench.put(d, 'n.md', 'one\nEDIT'),
    'a new name': (d: Device) => rename(d, 'n.md', 'important.md'),
    'a new folder': (d: Device) => rename(d, 'n.md', 'Keep/n.md')
  }

  for (const [name, change] of Object.entries(ways)) {
    it(`beats the deletion at the same moment: ${name}`, async () => {
      for (const deletedFirst of [true, false]) {
        const [a, b] = [bench.device(`a${deletedFirst}`), bench.device(`b${deletedFirst}`)]
        bench.target = new HeldTransport()
        bench.put(a, 'n.md', 'one')
        await bench.settle(a, b)
        change(a)
        remove(b, 'n.md')
        if (deletedFirst) await bench.syncAtOnce(b, a)
        else await bench.syncAtOnce(a, b)
        await bench.settle(b, a)
        expect(contents(b)).toEqual(contents(a))
        expect(Object.values(contents(a)).join('')).toContain('one')
        expect(a.trashed).toEqual([])
      }
    })

    it(`beats a deletion made without knowing it: ${name}`, async () => {
      const [a, b] = [bench.device('a'), bench.device('b')]
      bench.put(a, 'n.md', 'one')
      await bench.settle(a, b)
      change(a)
      await bench.sync(a)
      remove(b, 'n.md')
      await bench.settle(b, a)
      expect(contents(b)).toEqual(contents(a))
      expect(Object.values(contents(a)).join('')).toContain('one')
    })
  }

  it('beats a deletion whose sending failed, with a file and a new note in a deleted folder', async () => {
    const [a, b] = [bench.device('a'), bench.device('b')]
    bench.put(a, 'F/n.md', 'one')
    bench.put(a, 'F/p.pdf', 'P')
    bench.put(a, 'F/rest.md', 'rest')
    await bench.settle(a, b)
    remove(b, 'F')
    await bench.syncWithoutSending(b)
    bench.put(a, 'F/n.md', 'one\nEDIT')
    bench.put(a, 'F/p.pdf', 'P2')
    bench.put(a, 'F/new.md', 'new')
    await bench.sync(a)
    await bench.settle(b, a)
    expect(contents(b)).toEqual(contents(a))
    expect(Object.values(contents(a)).sort()).toEqual(expect.arrayContaining(['P2', 'new', 'one\nEDIT']))
    expect(Object.values(contents(a))).not.toContain('rest')
  })

  it('does not bring back an old version from a device that was away', async () => {
    const [a, b, away] = [bench.device('a'), bench.device('b'), bench.device('c')]
    bench.put(a, 'n.md', 'one')
    await bench.settle(a, b, away)
    bench.put(a, 'n.md', 'two')
    await bench.settle(a, b)
    remove(b, 'n.md')
    await bench.settle(b, a)
    await bench.settle(away, a, b)
    for (const d of [a, b, away]) expect(contents(d)).toEqual({})
    expect(away.trashed).toEqual(['n.md'])
  })
})

describe('a deleted note that two devices bring back', () => {
  it('comes back with the text of both', async () => {
    for (let round = 0; round < 8; round++) {
      bench.target = new HeldTransport()
      const [a, b, c] = ['a', 'b', 'c'].map((name) => bench.device(`${name}${round}`))
      bench.put(a, 'n.md', 'one')
      await bench.settle(a, b, c)
      remove(b, 'n.md')
      await bench.sync(b)
      bench.put(a, 'n.md', 'one\nFROM A')
      await bench.syncWithoutSending(a)
      bench.put(c, 'n.md', 'one\nFROM C')
      await bench.sync(c)
      await bench.settle(a, b, c)
      for (const d of [a, b, c]) {
        expect(contents(d)).toEqual(contents(a))
        expect(Object.values(contents(d)).sort()).toEqual(['one\nFROM A', 'one\nFROM C'])
        expect(d.trashed).toEqual([])
      }
    }
  })

  it('keeps its highlights and its widget in the space', async () => {
    const [a, b] = [bench.device('a'), bench.device('b')]
    bench.put(a, 'Math/s.pdf', 'P')
    const page: Space = { color: 'plain', pattern: 'none', groups: [{ ...newGroup('Things', [newModule({ kind: 'file', path: 'Math/s.pdf' })]), id: 'g' }] }
    a.service.setSetting('spaces', { Math: page })
    new PdfAnnotations(a.notes).add('Math/s.pdf', { page: 1, kind: 'highlight', color: 'yellow', rects: [], quote: 'q', comment: 'mine' })
    await bench.settle(a, b)
    bench.put(a, 'Math/s.pdf', 'P2')
    remove(b, 'Math/s.pdf')
    await bench.syncAtOnce(a, b)
    await bench.settle(a, b)
    for (const d of [a, b]) {
      expect(contents(d)).toEqual({ 'Math/': '', 'Math/s.pdf': 'P2' })
      expect(readSpaces(d.service.settings().spaces).Math.groups[0].modules).toMatchObject([{ kind: 'file', path: 'Math/s.pdf' }])
      expect(new PdfAnnotations(d.notes).list('Math/s.pdf')).toMatchObject([{ comment: 'mine' }])
    }
  })
})

describe('two folders of one device that become one', () => {
  for (const order of ['first', 'last']) {
    it(`leave one folder that both devices go on syncing, with the kept id ${order}`, async () => {
      let n = 0
      vi.spyOn(crypto, 'randomUUID').mockImplementation(() => `${String(order === 'first' ? ++n : 9000 - ++n).padStart(8, '0')}-0000-4000-8000-000000000000`)
      const [a, b] = [bench.device('a'), bench.device('b')]
      bench.put(a, 'Math/k.md', 'k')
      await bench.settle(a, b)
      bench.put(a, 'Week/x.md', 'x')
      await bench.sync(a)
      rename(b, 'Math', 'Week')
      await bench.settle(b, a)
      bench.put(b, 'Week/k.md', 'k later')
      bench.put(b, 'Week/new.md', 'new')
      await bench.settle(b, a)
      for (const d of [a, b]) {
        expect(contents(d)).toEqual({ 'Week/': '', 'Week/k.md': 'k later', 'Week/new.md': 'new', 'Week/x.md': 'x' })
        expect(d.engine.libraryStatus().left).toEqual([])
      }
    })
  }
})
