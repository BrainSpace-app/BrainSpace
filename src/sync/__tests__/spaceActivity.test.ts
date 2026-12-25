import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import type { ActivityEntry, ActivityQuery } from '../../shared/spaceActivity'
import type { PdfAnnotation } from '../../shared/pdfs'
import { unwrapUpdate } from '../engine'
import { remove, rename } from './libraryHarness'
import { addDeck, editCard, PeopleBench, placeDeck, type PersonDevice } from './spacesHarness'

const MINUTE = 60_000

let people: PeopleBench
let ada: PersonDevice
let bob: PersonDevice
let doc: string

const page = (modules: object[] = [], title = 'All'): object => ({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title, collapsed: false, modules }] })
const setPage = (d: PersonDevice, path: string, next: object): void => d.service.setSetting('spaces', { ...(d.service.settings().spaces as object), [path]: next })
const later = (minutes = 31): void => void (people.bench.now += minutes * MINUTE)
const put = (d: PersonDevice, path: string, content: string | Uint8Array = path): void => people.bench.put(d, path, content)

async function space(d: PersonDevice): Promise<{ doc: string; path: string; events: []; members: string[] }> {
  return Promise.resolve({ ...d.engine.sharedSpaces.mounts().find((mount) => mount.doc === doc)!, events: [], members: [] })
}
async function list(d: PersonDevice, query: ActivityQuery = {}): Promise<ActivityEntry[]> {
  return (await d.engine.spaceActivity())!.list(await space(d), { limit: 500, ...query }).entries
}
const told = async (d: PersonDevice, query?: ActivityQuery): Promise<string[]> =>
  (await list(d, query)).map(({ by, action, kind, name, count, from }) => [by, action, kind, name, ...(count > 1 ? [`x${count}`] : []), ...(from === null ? [] : [`from ${from}`])].join(' ')).sort()
const unseen = async (d: PersonDevice): Promise<number> => (await d.engine.spaceActivity())!.unseen(await space(d))
const visit = async (d: PersonDevice): Promise<boolean> => (await d.engine.spaceActivity())!.markSeen(await space(d))

function sharedDoc(): { read: Y.Doc; raw: string } {
  const read = new Y.Doc()
  let raw = ''
  for (const data of people.server.updates.get(doc) ?? []) {
    const { update } = unwrapUpdate(data)
    Y.applyUpdate(read, update)
    raw += Buffer.from(update).toString('utf8')
  }
  return { read, raw: raw + JSON.stringify([...read.share.keys()].map((name) => read.getMap(name).toJSON())) }
}
const stored = (): Record<string, unknown>[] => Object.values(sharedDoc().read.getMap('activity').toJSON() as Record<string, Record<string, unknown>>)

function push(fill: (space: Y.Doc) => void): void {
  const { read } = sharedDoc()
  const before = Y.encodeStateVector(read)
  fill(read)
  people.server.updates.get(doc)!.push(Y.encodeStateAsUpdate(read, before))
}

beforeEach(async () => {
  people = new PeopleBench()
  ada = people.person('ada')
  bob = people.person('bob')
  put(ada, 'Diary.md')
  put(ada, 'Uni/Algebra/Groups.md')
  put(ada, 'Uni/Algebra/Slides.pdf', new Uint8Array([1, 2, 3]))
  put(ada, 'Uni/Algebra/Week 1/Sheet.md')
  put(ada, 'Uni/Algebra/Private/Secret draft.md')
  setPage(ada, 'Uni/Algebra', page([{ kind: 'note', path: 'Uni/Algebra/Groups.md', id: 'n', w: 2, collapsed: false }]))
  addDeck(ada, 'Rings', 'Uni/Algebra', ['What is a ring?'])
  addDeck(ada, 'Secret deck', 'Uni/Algebra/Private', ['Secret card'])
  await people.sync(ada)
  doc = await people.share(ada, 'Uni/Algebra')
  await people.sync(bob)
  await people.join(bob, doc, 'Algebra')
  await people.settle(ada, bob)
  later()
})
afterEach(() => people.close())

describe('the activity of a shared space', () => {
  it('has no entry for what was there when the space was shared and joined', async () => {
    expect(stored()).toEqual([])
    expect(await told(ada)).toEqual([])
    expect(await unseen(bob)).toBe(0)
  })

  it('tells everyone what was done to notes, PDFs, files and folders, and by whom', async () => {
    put(bob, 'Algebra/New.md')
    put(bob, 'Algebra/Groups.md', 'changed')
    put(bob, 'Algebra/Data.csv', 'a,b')
    rename(bob, 'Algebra/Slides.pdf', 'Algebra/Lecture.pdf')
    rename(bob, 'Algebra/Week 1/Sheet.md', 'Algebra/Sheet.md')
    await people.settle(bob, ada)
    const all = ['bob added file Data.csv', 'bob added note New.md', 'bob edited note Groups.md', 'bob moved note Sheet.md from Week 1', 'bob renamed pdf Lecture.pdf from Slides.pdf']
    expect(await told(bob)).toEqual(all)
    expect(await told(ada)).toEqual(all)
    const found = await list(ada, { path: 'Uni/Algebra/Lecture.pdf' })
    expect(found).toMatchObject([{ by: 'bob', me: false, path: 'Uni/Algebra/Lecture.pdf', deckId: null, isNew: true }])
    expect((await list(bob))[0]).toMatchObject({ me: true, isNew: false })

    later()
    remove(ada, 'Uni/Algebra/New.md')
    rename(ada, 'Uni/Algebra/Week 1', 'Uni/Algebra/Week one')
    await people.settle(ada, bob)
    expect((await told(bob)).filter((one) => one.startsWith('ada'))).toEqual(['ada deleted note New.md', 'ada renamed folder Week one from Week 1'])
    expect((await list(bob)).find((one) => one.action === 'deleted')).toMatchObject({ path: null, deckId: null })
    expect((await list(bob)).find((one) => one.name === 'Week one')).toMatchObject({ path: 'Algebra/Week one' })
  })

  it('names the folder when a whole folder is put in or taken out, and single items when there are few', async () => {
    for (let n = 0; n < 8; n++) put(ada, `Uni/Algebra/Big/N${n}.md`)
    put(ada, 'Uni/Algebra/Small/One.md')
    await people.settle(ada, bob)
    expect(await told(bob)).toEqual(['ada added folder Big', 'ada added folder Small', 'ada added note One.md'])
    later()
    remove(bob, 'Algebra/Big')
    await people.settle(bob, ada)
    expect(await told(ada, { by: 'bob' })).toEqual(['bob deleted folder Big'])
  })

  it('tells what was done to decks and cards, cards with a count and without what they say', async () => {
    const fields = addDeck(bob, 'Fields', 'Algebra', ['f1', 'f2', 'f3'])
    editCard(bob, 'What is a ring?', 'What is a big ring?')
    await people.settle(bob, ada)
    expect(await told(ada)).toEqual(['bob added card Fields x3', 'bob added deck Fields', 'bob edited card Rings'])
    const { id } = ada.store.listDecks().find((deck) => deck.name === 'Fields')!
    expect((await list(ada, { deckId: id })).map((one) => [one.deckId, one.path])).toEqual([[id, null], [id, null]])
    expect(JSON.stringify(stored())).not.toMatch(/big ring|"f1"/)

    later()
    bob.service.renameDeck(fields, 'Bodies')
    for (const front of ['f1', 'f2']) bob.service.moveCards(bob.service.searchCards(front, null, 10).map((card) => card.id), bob.store.listDecks().find((deck) => deck.name === 'Rings')!.id)
    await people.settle(bob, ada)
    expect((await told(ada)).filter((one) => /renamed|moved/.test(one))).toEqual(['bob moved card Rings x2 from Bodies', 'bob renamed deck Bodies from Fields'])

    later()
    bob.service.deleteDeck(fields, 'with-cards' as never)
    bob.service.deleteCards(bob.service.searchCards('f1', null, 10).map((card) => card.id))
    await people.settle(bob, ada)
    expect((await told(ada)).filter((one) => one.includes('deleted'))).toEqual(['bob deleted card Rings', 'bob deleted deck Bodies'])
  })

  it('tells of the page and of marks in a PDF, but not of what apps put on a page by themselves', async () => {
    const auto = { kind: 'deck', deckId: bob.store.listDecks().find((deck) => deck.name === 'Rings')!.id, w: 2, collapsed: false }
    const shown = [{ kind: 'note', path: 'Algebra/Groups.md', id: 'n', w: 2, collapsed: false }]
    setPage(bob, 'Algebra', page([...shown, { ...auto, id: `auto:deck:${auto.deckId}` }]))
    await people.settle(bob, ada)
    expect(await told(ada)).toEqual([])
    setPage(bob, 'Algebra', page([...shown, { ...auto, id: `auto:deck:${auto.deckId}` }], 'Everything'))
    const mark = { id: 'm', page: 1, kind: 'highlight', color: 'yellow', rects: [{ x: 0, y: 0, w: 1, h: 1 }], text: 'q', note: '', createdAt: 5 } as unknown as PdfAnnotation
    bob.library.setAnnotations('Algebra/Slides.pdf', [mark])
    await people.settle(bob, ada)
    expect(await told(ada)).toEqual(['bob edited page Algebra', 'bob edited pdf Slides.pdf'])
    expect((await list(ada, { by: 'bob' })).find((one) => one.kind === 'page')).toMatchObject({ path: 'Uni/Algebra' })
  })

  it('makes one entry of what one person does to one item within half an hour', async () => {
    for (let n = 0; n < 12; n++) {
      put(bob, 'Algebra/Groups.md', `edit ${n}`)
      bob.service.addCard({ deckId: bob.store.listDecks().find((deck) => deck.name === 'Rings')!.id, front: `c${n}`, back: 'x', tags: '' })
      await people.sync(bob, ada)
      later(2)
    }
    rename(bob, 'Algebra/Groups.md', 'Algebra/Group theory.md')
    await people.settle(bob, ada)
    expect(await told(ada)).toEqual(['bob added card Rings x12', 'bob renamed note Group theory.md from Groups.md'])
    put(ada, 'Uni/Algebra/Group theory.md', 'ada')
    await people.settle(ada, bob)
    later(10)
    put(bob, 'Algebra/Group theory.md', 'bob again')
    await people.settle(bob, ada)
    expect(await told(ada, { path: 'Uni/Algebra/Group theory.md' })).toEqual(['ada edited note Group theory.md', 'bob edited note Group theory.md', 'bob renamed note Group theory.md from Groups.md'])
  })

  it('counts a card that was edited often once, and one that was just added as added', async () => {
    editCard(bob, 'What is a ring?', 'What is a ring, 1')
    bob.engine.flush()
    later(1)
    editCard(bob, 'What is a ring', 'What is a ring, 2')
    bob.engine.flush()
    addDeck(bob, 'Fields', 'Algebra', ['new'])
    await people.sync(bob)
    later(1)
    editCard(bob, 'new', 'new, better')
    await people.settle(bob, ada)
    expect(await told(ada)).toEqual(['bob added card Fields', 'bob added deck Fields', 'bob edited card Rings'])
  })

  it('shares entries between two devices of one person', async () => {
    const laptop = people.person('bob', 'laptop')
    await people.settle(laptop, bob)
    put(bob, 'Algebra/Groups.md', 'one')
    await people.settle(bob, laptop, ada)
    later(5)
    put(laptop, 'Algebra/Groups.md', 'two')
    await people.settle(laptop, bob, ada)
    for (const d of [ada, bob, laptop]) expect(await told(d)).toEqual(['bob edited note Groups.md'])
    expect((await list(laptop))[0]).toMatchObject({ me: true, isNew: false, at: people.bench.now })
  })

  it('keeps at most 500 entries, and uses the keys of the oldest again', async () => {
    for (let round = 0; round < 6; round++) {
      for (let n = 0; n < 100; n++) put(bob, `Algebra/R${round}-${n}.md`)
      await people.sync(bob)
      later(1)
    }
    await people.settle(ada, bob)
    expect(stored()).toHaveLength(500)
    const all = await list(ada)
    expect(all).toHaveLength(500)
    expect(all.filter((one) => one.name.startsWith('R0-'))).toEqual([])
    put(ada, 'Uni/Algebra/Last.md')
    await people.settle(ada, bob)
    expect(stored()).toHaveLength(500)
    expect((await list(bob))[0]).toMatchObject({ by: 'ada', name: 'Last.md' })
    expect(Object.keys(sharedDoc().read.getMap('activity').toJSON()).filter((key) => key.startsWith('bob/')).every((key) => Number(key.split('/')[1]) < 500)).toBe(true)
  }, 60_000)

  it('pages through the entries, also when some moved or went meanwhile', async () => {
    for (let n = 0; n < 7; n++) {
      put(bob, `Algebra/P${n}.md`)
      await people.sync(bob)
      later(1)
    }
    await people.settle(ada)
    const activity = (await ada.engine.spaceActivity())!
    const at = await space(ada)
    const first = activity.list(at, { limit: 3 })
    expect(first.entries.map((one) => one.name)).toEqual(['P6.md', 'P5.md', 'P4.md'])
    expect(first.hasMore).toBe(true)
    const second = activity.list(at, { limit: 3, before: first.entries[2].id })
    expect(second.entries.map((one) => one.name)).toEqual(['P3.md', 'P2.md', 'P1.md'])
    const gone = first.entries[2].id.replace(/\/.*/, '/999')
    expect(activity.list(at, { limit: 3, before: gone }).entries.map((one) => one.name)).toEqual(['P3.md', 'P2.md', 'P1.md'])
    expect(activity.list(at, { limit: 3, before: second.entries[2].id })).toMatchObject({ entries: [{ name: 'P0.md' }], hasMore: false })
  })
})

describe('what is never in the activity', () => {
  it('names nothing of Private, not when it is changed and not when it moves', async () => {
    put(ada, 'Uni/Algebra/Private/Secret plan.md')
    put(ada, 'Uni/Algebra/Private/Secret draft.md', 'more')
    addDeck(ada, 'Secret pile', 'Uni/Algebra/Private', ['Secret too'])
    put(ada, 'Diary.md', 'dear diary')
    rename(ada, 'Uni/Algebra/Groups.md', 'Uni/Algebra/Private/Secret groups.md')
    rename(ada, 'Uni/Algebra/Week 1/Sheet.md', 'Elsewhere hidden.md')
    placeDeck(ada, ada.store.listDecks().find((deck) => deck.name === 'Rings')!.id, 'Uni/Algebra/Private')
    await people.settle(ada, bob)
    expect(await told(bob)).toEqual(['ada deleted deck Rings', 'ada deleted note Groups.md', 'ada deleted note Sheet.md'])
    expect(sharedDoc().raw).not.toMatch(/Secret|Private|Diary|diary|hidden/)
    later()
    rename(ada, 'Uni/Algebra/Private/Secret groups.md', 'Uni/Algebra/Shown.md')
    await people.settle(ada, bob)
    expect(await told(bob, { path: 'Algebra/Shown.md' })).toEqual(['ada added note Shown.md'])
    expect(sharedDoc().raw).not.toMatch(/Secret|Private|Diary|diary|hidden/)
  })

  it('has no entry for learning, for what was received, for names only this device has and for a sync with nothing to do', async () => {
    addDeck(bob, 'Twice', null, ['own'])
    addDeck(ada, 'Twice', 'Uni/Algebra', ['shared'])
    await people.settle(ada, bob)
    const [twice] = bob.store.listDecks().filter((deck) => deck.name.startsWith('Twice') && deck.name !== 'Twice')
    bob.service.addCard({ deckId: twice.id, front: 'more', back: 'x', tags: '' })
    await people.settle(bob, ada)
    expect(await told(ada)).toEqual(['ada added card Twice', 'ada added deck Twice', 'bob added card Twice'])
    const before = stored().length
    const card = bob.service.searchCards('What is a ring?', null, 1)[0]
    bob.service.answer(card.id, 3, 100)
    bob.service.setBookmarked([card.id], true)
    await people.settle(bob, ada)
    expect(stored()).toHaveLength(before)
    put(ada, 'Uni/Algebra/Groups.md', 'x')
    await people.settle(ada, bob)
    expect(stored()).toHaveLength(before + 1)
    const sent = people.server.log.length
    later()
    await people.settle(ada, bob)
    expect(people.server.log).toHaveLength(sent)
  })

  it('does not call the second version of a conflict an edit or an addition', async () => {
    put(ada, 'Uni/Algebra/Data.bin', 'one')
    await people.settle(ada, bob)
    later()
    put(ada, 'Uni/Algebra/Data.bin', 'from ada')
    put(bob, 'Algebra/Data.bin', 'from bob')
    bob.transport.offline = true
    await people.sync(bob).catch(() => {})
    await people.sync(ada)
    bob.transport.offline = false
    await people.settle(bob, ada)
    expect((await told(ada)).filter((one) => one.startsWith('bob'))).toEqual([])
    expect(await told(ada)).toEqual(await told(bob))
  })

  it('has no entries of a reader', async () => {
    const eve = people.person('eve')
    await people.sync(eve)
    await people.join(eve, doc, 'Algebra', 'read')
    await people.settle(eve)
    later()
    put(eve, 'Algebra/Groups.md', 'by a reader')
    editCard(eve, 'What is a ring?', 'by a reader')
    await people.settle(eve, ada)
    expect(await told(eve)).toEqual([])
    expect(stored()).toEqual([])
  })
})

describe('what is new since the last visit', () => {
  it('is counted per person, for all their devices, and forgotten when they look', async () => {
    const laptop = people.person('ada', 'laptop')
    await people.settle(laptop, ada)
    put(bob, 'Algebra/One.md')
    put(bob, 'Algebra/Two.md')
    put(ada, 'Uni/Algebra/Mine.md')
    await people.settle(bob, ada, laptop)
    for (const d of [ada, laptop]) expect(await unseen(d)).toBe(2)
    expect(await unseen(bob)).toBe(1)
    expect(await visit(ada)).toBe(true)
    expect(await visit(ada)).toBe(false)
    await people.settle(ada, laptop, bob)
    expect(await unseen(ada)).toBe(0)
    expect(await unseen(laptop)).toBe(0)
    expect(await unseen(bob)).toBe(1)
    later(1)
    put(bob, 'Algebra/One.md', 'again')
    await people.settle(bob, laptop)
    expect(await unseen(laptop)).toBe(1)
  })

  it('counts work that was done offline before the visit and came after it', async () => {
    bob.transport.offline = true
    put(bob, 'Algebra/Groups.md', 'on the train')
    bob.service.renameDeck(bob.store.listDecks().find((deck) => deck.name === 'Rings')!.id, 'Circles')
    bob.engine.flush()
    later(60)
    put(ada, 'Uni/Algebra/Other.md')
    await people.sync(ada)
    await visit(ada)
    later(60)
    bob.transport.offline = false
    await people.settle(bob, ada)
    expect(await unseen(ada)).toBe(2)
    expect((await list(ada, { by: 'bob' })).find((one) => one.kind === 'deck')?.at).toBe(people.bench.now - 120 * MINUTE)
  })

  it('starts anew for who leaves and joins again', async () => {
    put(ada, 'Uni/Algebra/One.md')
    await people.settle(ada, bob)
    expect(await unseen(bob)).toBe(1)
    people.server.members.get(doc)!.delete('bob')
    await bob.engine.sharedSpaces.unmount(doc)
    await people.settle(bob, ada)
    later()
    put(bob, 'Algebra/One.md', 'alone')
    put(ada, 'Uni/Algebra/Two.md')
    await people.settle(bob, ada)
    await people.join(bob, doc, 'Algebra')
    await people.settle(bob, ada)
    expect(await unseen(bob)).toBe(0)
    expect(await told(bob)).toEqual(['ada added note One.md', 'ada added note Two.md'])
    later(1)
    put(ada, 'Uni/Algebra/Three.md')
    await people.settle(ada, bob)
    expect(await unseen(bob)).toBe(1)
    expect(await told(bob)).toEqual(await told(ada))
  })
})

describe('entries another member broke', () => {
  const good = (): Record<string, unknown> => ({ t: people.bench.now, b: 'bob', a: 'edited', k: 'note', u: 'x', n: 'Fine.md' })

  it('skips them, and still shows and writes the others', async () => {
    push((space) => {
      const map = space.getMap<unknown>('activity')
      const junk: unknown[] = [7, null, 'x', [], {}, new Y.Map(), new Y.Text('t'), ...['t', 'b', 'a', 'k', 'u', 'n', 'f', 'c', 's', 'd'].flatMap((field) => [null, {}, -1, 1.5, 'nö/\n', 'x'.repeat(1_000_000)].map((value) => ({ ...good(), [field]: value })))]
      junk.forEach((value, n) => map.set(`eve/${n}`, value))
      map.set('a key of its own', good())
      map.set('eve/900', { ...good(), t: people.bench.now + 400 * 24 * 60 * MINUTE })
      map.set('bob/901', { ...good(), n: 'one\ntwo\u202e.md' })
      map.set('__proto__', good())
    })
    put(ada, 'Uni/Algebra/Groups.md', 'x')
    await people.settle(ada, bob)
    for (const d of [ada, bob]) {
      const names = (await list(d)).map((one) => one.name)
      expect(names).toContain('one two .md')
      expect(names).toContain('Groups.md')
      expect((await list(d)).every((one) => one.at <= people.bench.now && one.name.length <= 1000 && !/\n/.test(one.name) && one.count >= 1)).toBe(true)
      expect((await list(d)).length).toBeLessThan(8)
      expect(d.engine.skipped()).toEqual([])
    }
  })

  it('copes with a huge map, and the next change makes it small again', async () => {
    push((space) => {
      const map = space.getMap<unknown>('activity')
      for (let n = 0; n < 20_000; n++) map.set(n % 2 ? `junk ${n}` : `eve/${n}`, { ...good(), t: people.bench.now - n })
    })
    await people.settle(ada)
    expect((await list(ada)).length).toBeLessThanOrEqual(500)
    put(ada, 'Uni/Algebra/Groups.md', 'x')
    await people.settle(ada, bob)
    expect(stored()).toHaveLength(500)
    expect(await told(bob, { by: 'ada' })).toEqual(['ada edited note Groups.md'])
  })

  it('opens nothing for an entry that points outside the space', async () => {
    const uid = (ada.engine as unknown as { rows: { scoped(scope: string): { filePaths(): Map<string, string> } } }).rows.scoped('user').filePaths()
    const diary = [...uid].find(([, path]) => path === 'Diary.md')![0]
    push((space) => space.getMap<unknown>('activity').set('eve/1', { ...good(), u: diary }))
    await people.settle(ada)
    expect(await list(ada)).toMatchObject([{ name: 'Fine.md', path: null, deckId: null }])
  })
})

describe('without a shared space', () => {
  it('does nothing for the activity', async () => {
    const carl = people.person('carl')
    const id = addDeck(carl, 'Own', null, ['a'])
    const engine = carl.engine as unknown as { activity: unknown; hasShared: boolean; loadActivity(): unknown }
    let loads = 0
    const load = engine.loadActivity.bind(engine)
    engine.loadActivity = () => {
      loads++
      return load()
    }
    const asked: string[] = []
    const db = carl.store.connection() as unknown as { prepare(sql: string): unknown }
    const prepare = db.prepare.bind(db)
    db.prepare = (sql) => {
      asked.push(sql)
      return prepare(sql)
    }
    carl.service.addCard({ deckId: id, front: 'off', back: 'x', tags: '' })
    expect(carl.engine.flush()).toBe(false)
    expect(asked.filter((sql) => /sync_(mounts|files|owners|values)/.test(sql))).toEqual([])
    await people.settle(carl)
    put(carl, 'Note.md')
    carl.service.addCard({ deckId: id, front: 'on', back: 'x', tags: '' })
    await people.settle(carl)
    expect(await carl.engine.spaceActivity()).toBeNull()
    expect(carl.engine.takeActivityChanges()).toEqual([])
    expect(asked.filter((sql) => /SELECT uid, path FROM sync_files|FROM sync_owners WHERE kind = 'decks'/.test(sql))).toEqual([])
    expect([loads, engine.activity, engine.hasShared]).toEqual([0, null, false])
    expect([...people.server.updates.keys()].filter((key) => key.startsWith('carl/s-'))).toEqual([])
  })
})
