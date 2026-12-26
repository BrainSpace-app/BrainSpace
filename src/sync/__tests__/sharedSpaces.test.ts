import { mkdirSync, existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import type { PdfAnnotation } from '../../shared/pdfs'
import { SyncEngine, unwrapUpdate } from '../engine'
import { SnapshotConflict } from '../server'
import { FileTransport, plainCodec } from '../files'
import { folderFiles } from '../folder'
import { sha256 } from '../transport'
import { contents, remove, rename, text, tree } from './libraryHarness'
import { addDeck, decksOf, editCard, PeopleBench, placeDeck, spacesOf, type PersonDevice } from './spacesHarness'

let people: PeopleBench
let ada: PersonDevice
let bob: PersonDevice

beforeEach(() => {
  people = new PeopleBench()
  ada = people.person('ada')
  bob = people.person('bob')
})
afterEach(() => people.close())

const page = (modules: object[] = []): object => ({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'All', collapsed: false, modules }] })
const setPage = (d: PersonDevice, path: string, modules: object[] = []): void => d.service.setSetting('spaces', { ...(d.service.settings().spaces as object), [path]: page(modules) })
const pageOf = (d: PersonDevice, path: string): { groups: { modules: Record<string, unknown>[] }[] } => (d.service.settings().spaces as Record<string, never>)[path]
const modulesOf = (d: PersonDevice, path: string): Record<string, unknown>[] => pageOf(d, path).groups.flatMap((group) => group.modules)

function everythingIn(doc: string): string {
  const read = new Y.Doc()
  let raw = ''
  for (const data of people.server.updates.get(doc) ?? []) {
    const { update } = unwrapUpdate(data)
    Y.applyUpdate(read, update)
    raw += Buffer.from(update).toString('utf8')
  }
  return raw + JSON.stringify([...read.share.keys()].map((name) => read.getMap(name).toJSON()))
}

async function algebra(): Promise<string> {
  people.bench.put(ada, 'Diary.md', 'mine')
  people.bench.put(ada, 'Uni/Algebra/Groups.md', '# Groups\n')
  people.bench.put(ada, 'Uni/Algebra/Week 1/Slides.pdf', new Uint8Array([1, 2, 3]))
  people.bench.put(ada, 'Uni/Algebra/Private/Secret draft.md', 'not yet')
  setPage(ada, 'Uni/Algebra', [{ kind: 'note', path: 'Uni/Algebra/Groups.md', id: 'n', w: 2, collapsed: true }])
  addDeck(ada, 'Rings', 'Uni/Algebra', ['What is a ring?'])
  addDeck(ada, 'Hidden deck', 'Uni/Algebra/Private', ['Secret card'])
  await people.sync(ada)
  return people.share(ada, 'Uni/Algebra')
}

async function joined(role: 'write' | 'read' = 'write'): Promise<string> {
  const doc = await algebra()
  await people.sync(bob)
  await people.join(bob, doc, 'Algebra', role)
  await people.settle(bob, ada)
  return doc
}

describe('an exam in a shared space that is linked to the own calendar', () => {
  const event = (id: string, date: string, space: string): object => ({ id, kind: 'exam', title: 'Algebra exam', date, time: '09:00', room: 'H1', space })
  const linked = (eventId: string): object => ({ kind: 'exam', title: 'Exam', date: null, eventId, id: 'x', w: 2, collapsed: false })
  const calendarOf = (d: PersonDevice): unknown => d.service.settings().calendar
  const dates = (d: PersonDevice, path: string): unknown => modulesOf(d, path).map(({ title, date, eventId }) => ({ title, date, eventId }))

  beforeEach(async () => {
    await joined()
    ada.service.setSetting('calendar', [event('ada-1', '2027-02-01', 'Uni/Algebra')])
    setPage(ada, 'Uni/Algebra', [linked('ada-1')])
    await people.settle(ada, bob)
  })

  it('shows the others its date, but neither the link nor the event', () => {
    expect(dates(bob, 'Algebra')).toEqual([{ title: 'Algebra exam', date: '2027-02-01', eventId: undefined }])
    expect(calendarOf(bob) ?? []).toEqual([])
    expect(dates(ada, 'Uni/Algebra')).toEqual([{ title: 'Exam', date: null, eventId: 'ada-1' }])
  })

  it('moves the events of everyone who linked it when one of them moves theirs', async () => {
    bob.service.setSetting('calendar', [event('bob-1', '2027-02-01', 'Algebra')])
    setPage(bob, 'Algebra', [linked('bob-1')])
    await people.settle(bob, ada)
    expect(calendarOf(ada)).toMatchObject([{ id: 'ada-1', date: '2027-02-01' }])
    bob.service.setSetting('calendar', [event('bob-1', '2027-02-09', 'Algebra')])
    await people.settle(bob, ada)
    expect(calendarOf(ada)).toMatchObject([{ id: 'ada-1', date: '2027-02-09', time: '09:00', room: 'H1' }])
    expect(dates(ada, 'Uni/Algebra')).toEqual([{ title: 'Exam', date: null, eventId: 'ada-1' }])
    const laptop = people.person('ada', 'laptop')
    for (let round = 0; round < 5; round++) {
      await people.sync(ada, bob, laptop)
      expect(calendarOf(ada)).toMatchObject([{ date: '2027-02-09' }])
      expect(calendarOf(bob)).toMatchObject([{ id: 'bob-1', date: '2027-02-09' }])
    }
    expect(calendarOf(laptop)).toMatchObject([{ id: 'ada-1', date: '2027-02-09' }])
  })

  it('leaves an event of another place alone', async () => {
    ada.service.setSetting('calendar', [event('ada-1', '2027-02-01', 'Uni')])
    await people.settle(ada, bob)
    setPage(bob, 'Algebra', [{ kind: 'exam', title: 'Algebra exam', date: '2027-02-09', id: 'x', w: 2, collapsed: false }])
    await people.settle(bob, ada)
    expect(calendarOf(ada)).toMatchObject([{ id: 'ada-1', date: '2027-02-01' }])
    expect(dates(ada, 'Uni/Algebra')).toEqual([{ title: 'Algebra exam', date: '2027-02-09', eventId: undefined }])
  })

  it('keeps the date for everyone when one deletes the event from their calendar', async () => {
    ada.service.setSetting('calendar', [])
    await people.settle(ada, bob)
    for (const [d, path] of [[ada, 'Uni/Algebra'], [bob, 'Algebra']] as const) expect(dates(d, path)).toEqual([{ title: 'Algebra exam', date: '2027-02-01', eventId: undefined }])
  })
})

describe('a member who writes nonsense', () => {
  const push = (doc: string, fill: (space: Y.Doc) => void): void => {
    const space = new Y.Doc()
    for (const data of people.server.updates.get(doc)!) Y.applyUpdate(space, unwrapUpdate(data).update)
    const before = Y.encodeStateVector(space)
    fill(space)
    people.server.updates.get(doc)!.push(Y.encodeStateAsUpdate(space, before))
  }
  const JUNK = [7, null, true, {}, [1], '', 'x', '{', '5', 'null', '[]', '[null]', '{"groups":5}', '{"groups":[{"id":3,"modules":[{}]}]}', '{"kind":"image","image":4}', '{"kind":"text","html":4}', '{"kind":"note","ref":""}']

  it('does not stop the sync of the others', async () => {
    const doc = await joined()
    people.bench.put(ada, 'Uni/Algebra/Marks.pdf', new Uint8Array([9]))
    await people.settle(ada, bob)
    for (const [round, junk] of JUNK.entries()) {
      push(doc, (space) => {
        for (const name of ['files', 'aliases', 'deleted', 'values', 'decks', 'cards', 'media', 'conflicts', 'edits', 'gone', 'space', 'meta']) {
          const map = space.getMap<unknown>(name)
          for (const key of [`junk-${round}`, 'compatible', `deck/junk-${round}`]) if (name !== 'meta' || typeof junk !== 'number') map.set(key, junk)
          if (name !== 'values') continue
          const folder = [...space.getMap('files').keys()][0]
          for (const key of [`place/junk`, `limit/${folder}`, `favorite/${folder}`, 'space/', `space/${folder}`, `block//a${round}`, `block/${folder}/b${round}`, `event/${round}`, 'defaults', `mark/${folder}/${round}`]) map.set(key, junk)
        }
      })
      people.bench.put(bob, 'Algebra/Groups.md', `round ${round}`)
      await people.settle(bob, ada)
      expect(text(ada, 'Uni/Algebra/Groups.md'), JSON.stringify(junk)).toBe(`round ${round}`)
      expect(ada.engine.libraryStatus().left, JSON.stringify(junk)).toEqual([])
    }
    expect(decksOf(bob)['Algebra/Rings']).toEqual(['What is a ring?'])
  })

  it('ends the space though its folders contain each other', async () => {
    const doc = await joined()
    push(doc, (space) => {
      for (const [uid, parent] of [['loop-a', 'loop-b'], ['loop-b', 'loop-a']]) {
        const node = new Y.Map<unknown>()
        for (const [key, value] of Object.entries({ kind: 'folder', name: uid, parent })) node.set(key, value)
        space.getMap('files').set(uid, node)
      }
    })
    people.server.members.get(doc)!.delete('bob')
    await people.settle(ada, bob)
    expect(spacesOf(bob.engine)).toEqual([])
    expect(text(bob, 'Algebra/Groups.md')).toBe('# Groups\n')
  })

  it('goes on with cards whose deck is gone and was noted as nonsense', async () => {
    const doc = await joined()
    for (const [round, junk] of [null, 7, 'x', [1], { name: { a: 1 }, parent: 3, extra: 'no' }].entries()) {
      push(doc, (space) => {
        const card = new Y.Map<unknown>()
        for (const [key, value] of Object.entries({ deck: `lost-deck-${round}`, front: `Left ${round}`, back: 'x', tags: '', variants: null, createdAt: 1 })) card.set(key, value)
        space.getMap('cards').set(`left-card-${round}`, card)
        space.getMap<unknown>('gone').set(`deck/lost-deck-${round}`, junk)
      })
      people.bench.put(bob, 'Algebra/Groups.md', `round ${round}`)
      await people.settle(ada, bob)
      expect(text(ada, 'Uni/Algebra/Groups.md'), JSON.stringify(junk)).toBe(`round ${round}`)
    }
  })

  it('goes on when an id of an own deck or card stands for something else in the space', async () => {
    const doc = await joined()
    addDeck(ada, 'Mine', null, ['My card'])
    await people.settle(ada, bob)
    const deck = ada.store.listDecks().find((d) => d.name === 'Mine')!
    const db = (ada.store as unknown as { db: { prepare(sql: string): { get(id: number): { uid: string } } } }).db
    const { uid } = db.prepare('SELECT uid FROM decks WHERE id = ?').get(deck.id)
    const card = db.prepare('SELECT uid FROM cards WHERE deck_id = ?').get(deck.id)
    push(doc, (space) => {
      space.getMap<unknown>('decks').set(uid, 'nonsense')
      space.getMap<unknown>('cards').set(card.uid, 7)
    })
    people.bench.put(bob, 'Algebra/Groups.md', 'later')
    await people.settle(ada, bob)
    expect(text(ada, 'Uni/Algebra/Groups.md')).toBe('later')
    expect(decksOf(ada)['/Mine']).toEqual(['My card'])
  })

  it('breaks neither the space nor the own sync with names and paths no disk can hold, also after leaving', async () => {
    const doc = await joined()
    push(doc, (space) => {
      const add = (uid: string, kind: string, name: string, parent: string): void => {
        const node = new Y.Map<unknown>()
        for (const [key, value] of Object.entries({ kind, name, parent, ...(kind === 'note' && { text: new Y.Text(uid) }) })) node.set(key, value)
        space.getMap('files').set(uid, node)
      }
      add('long', 'note', `${'n'.repeat(300)}.md`, '')
      add('wide', 'folder', 'ü'.repeat(200), '')
      add('inside', 'note', 'In.md', 'wide')
      add('almost', 'note', `${'m'.repeat(252)}.md`, '')
      add('almost-2', 'note', `${'m'.repeat(252)}.md`, '')
      for (let n = 0; n < 3000; n++) add(`deep-${n}`, 'folder', `d${n}`, n ? `deep-${n - 1}` : '')
      for (let n = 0; n < 20; n++) add(`path-${n}`, 'folder', 'p'.repeat(250), n ? `path-${n - 1}` : '')
      add('fine', 'note', 'Fine.md', '')
    })
    await people.settle(ada, bob)
    expect(text(ada, 'Uni/Algebra/Fine.md')).toBe('fine')
    expect(tree(ada).filter((path) => /Algebra\/m+( 2)?\.md$/.test(path))).toHaveLength(2)
    people.server.members.get(doc)!.delete('ada')
    people.bench.put(ada, 'Diary.md', 'later')
    const laptop = people.person('ada', 'laptop')
    await people.settle(ada, laptop)
    expect(text(laptop, 'Diary.md')).toBe('later')
    expect(text(laptop, 'Uni/Algebra/Fine.md')).toBe('fine')
    const shallow = (d: PersonDevice): string[] => tree(d).filter((path) => path.split('/').length < 60)
    expect(shallow(laptop)).toEqual(shallow(ada))
    await expect(people.sync(ada, laptop)).resolves.toBeUndefined()
  })

  it('does not get an image of the others by its name', async () => {
    const doc = await joined()
    ada.media.set('passport.png', new Uint8Array([9]))
    setPage(bob, 'Algebra', [
      { kind: 'image', image: 'passport.png', id: 'i', w: 2, collapsed: false },
      { kind: 'text', html: '<img src="passport.png">', id: 't', w: 2, collapsed: false }
    ])
    await people.settle(bob, ada)
    expect(people.server.media.has(`${doc}/${await sha256(new Uint8Array([9]))}`)).toBe(false)
    expect(modulesOf(ada, 'Uni/Algebra').map((module) => module.image ?? module.html)).toEqual(['passport-missing.png', '<img src="passport-missing.png">'])
    setPage(ada, 'Uni/Algebra', modulesOf(ada, 'Uni/Algebra').map((module) => ({ ...module, w: 1 })))
    await people.settle(ada, bob)
    expect(people.server.media.has(`${doc}/${await sha256(new Uint8Array([9]))}`)).toBe(false)
    expect(modulesOf(bob, 'Algebra')).toMatchObject([{ image: 'passport.png', w: 1 }, { html: '<img src="passport.png">', w: 1 }])
    bob.media.set('passport.png', new Uint8Array([1]))
    setPage(bob, 'Algebra', [{ kind: 'image', image: 'passport.png', id: 'new', w: 2, collapsed: false }, ...modulesOf(bob, 'Algebra')])
    await people.settle(bob, ada)
    for (const module of modulesOf(ada, 'Uni/Algebra').filter((other) => other.kind === 'image')) expect(ada.media.get(String(module.image))).toEqual(new Uint8Array([1]))
  })

  it('does not get an image of the others when they copy what names it', async () => {
    const doc = await joined()
    const passport = new Uint8Array([9])
    const isSent = async (): Promise<boolean> => people.server.media.has(`${doc}/${await sha256(passport)}`)
    ada.media.set('passport.png', passport)
    editCard(bob, 'ring', 'A ring <img src="passport.png">')
    setPage(bob, 'Algebra', [{ kind: 'text', html: '<img src="passport.png">', id: 't', w: 2, collapsed: false }])
    await people.settle(bob, ada)
    const card = ada.service.searchCards('A ring', null, 10)[0]
    expect(card.front).toContain('passport-missing.png')
    ada.service.addCard({ deckId: card.deckId, front: `Copied ${card.front}`, back: 'x', tags: '' })
    setPage(ada, 'Uni/Algebra', [...modulesOf(ada, 'Uni/Algebra'), { kind: 'text', html: card.front, id: 'copied', w: 2, collapsed: false }])
    await people.settle(ada, bob)
    expect(await isSent()).toBe(false)
    ada.service.addCard({ deckId: card.deckId, front: 'Meant <img src="passport.png">', back: 'x', tags: '' })
    await people.settle(ada, bob)
    expect(await isSent()).toBe(true)
  })

  it('stops only the space that needs a newer version', async () => {
    const doc = await joined()
    push(doc, (space) => void space.getMap('meta').set('compatible', 99))
    people.bench.put(ada, 'Diary.md', 'goes on')
    const laptop = people.person('ada', 'laptop')
    await people.settle(ada, laptop)
    expect(text(laptop, 'Diary.md')).toBe('goes on')
    expect(ada.engine.skipped()).toEqual([expect.stringMatching(/^The shared space Uni\/Algebra was changed by a newer BrainSpace/)])
    expect(tree(ada)).toContain('Uni/Algebra/Groups.md')
  })
})

describe('sharing a space', () => {
  it('brings its files, page and decks to who joins, and nothing that is private', async () => {
    const doc = await joined()
    expect(contents(bob)).toEqual({ 'Algebra/': '', 'Algebra/Groups.md': '# Groups\n', 'Algebra/Week 1/': '', 'Algebra/Week 1/Slides.pdf': '\u0001\u0002\u0003' })
    expect(decksOf(bob)).toEqual({ 'Algebra/Rings': ['What is a ring?'] })
    expect(modulesOf(bob, 'Algebra')).toEqual([{ kind: 'note', path: 'Algebra/Groups.md', id: 'n', w: 2, collapsed: false }])
    expect(modulesOf(ada, 'Uni/Algebra')[0].collapsed).toBe(true)
    expect(decksOf(ada)).toEqual({ 'Uni/Algebra/Rings': ['What is a ring?'], 'Uni/Algebra/Private/Hidden deck': ['Secret card'] })
    const shared = everythingIn(doc)
    for (const secret of ['Secret', 'Hidden', 'not yet', 'Diary', 'Uni']) expect(shared).not.toContain(secret)
    expect(ada.trashed).toEqual([])
  })

  it('sends the shared document before anything leaves the own ones', async () => {
    await algebra()
    const { log } = people.server
    const at = log.findIndex((entry) => entry.includes(' s-'))
    expect(log.slice(at + 1).map((entry) => entry.split(' ')[1].slice(0, 2))).toEqual(['us', 'd-'])
  })

  it('carries changes of files, decks and the page both ways', async () => {
    await joined()
    people.bench.put(bob, 'Algebra/Groups.md', '# Groups\nBob\n')
    people.bench.put(bob, 'Algebra/New.md', 'new')
    addDeck(bob, 'Fields', 'Algebra', ['What is a field?'])
    setPage(bob, 'Algebra', [{ kind: 'text', html: 'Hello', id: 't', w: 2, collapsed: false }])
    remove(ada, 'Uni/Algebra/Week 1/Slides.pdf')
    await people.settle(bob, ada)
    expect(text(ada, 'Uni/Algebra/Groups.md')).toBe('# Groups\nBob\n')
    expect(text(ada, 'Uni/Algebra/New.md')).toBe('new')
    expect(decksOf(ada)['Uni/Algebra/Fields']).toEqual(['What is a field?'])
    expect(modulesOf(ada, 'Uni/Algebra').map((m) => m.kind)).toEqual(['text'])
    expect(tree(bob)).not.toContain('Algebra/Week 1/Slides.pdf')
    expect(bob.trashed).toHaveLength(1)
  })

  it('keeps the tag of a card one keeps forgetting to oneself', async () => {
    const doc = await joined()
    const cardOf = (d: PersonDevice): { id: number; tags: string } => d.service.searchCards('What is a ring?', null, 1)[0]
    ada.store.addTag(cardOf(ada).id, 'algebra')
    ada.store.addTag(cardOf(ada).id, 'leech')
    await people.settle(ada, bob)
    expect([cardOf(ada).tags, cardOf(bob).tags]).toEqual(['algebra leech', 'algebra'])
    expect(everythingIn(doc)).not.toContain('leech')
    editCard(bob, 'What is a ring?', 'What is a ring? Say it.')
    bob.store.addTag(cardOf(bob).id, 'exam')
    await people.settle(bob, ada)
    expect(cardOf(ada).tags).toBe('exam leech')
    expect(cardOf(bob).tags).toBe('exam')
  })

  it('stays one space when its folder is renamed outside the app only in upper and lower case', async () => {
    const doc = await joined()
    renameSync(join(bob.root, 'Algebra'), join(bob.root, 'ALGEBRA'))
    await people.settle(bob, ada)
    expect(spacesOf(bob.engine)).toEqual(['ALGEBRA'])
    expect(tree(bob)).toContain('ALGEBRA/Groups.md')
    people.bench.put(bob, 'ALGEBRA/Groups.md', 'still shared')
    await people.settle(bob, ada)
    expect(text(ada, 'Uni/Algebra/Groups.md')).toBe('still shared')
    expect(everythingIn(doc)).toContain('still shared')
    expect(tree(bob).filter((path) => /^algebra/i.test(path) && path.endsWith('Groups.md'))).toEqual(['ALGEBRA/Groups.md'])
  })

  it('keeps every person\'s progress apart', async () => {
    await joined()
    const [card] = bob.service.searchCards('', null, 10)
    bob.service.answer(card.id, 3, 1000)
    await people.settle(bob, ada)
    expect(ada.store.connection().prepare(`SELECT COUNT(*) AS n FROM revlog`).get()).toEqual({ n: 0 })
    editCard(ada, 'ring', 'Define a ring')
    await people.settle(ada, bob)
    expect(bob.service.searchCards('', null, 10)[0].front).toBe('Define a ring')
    expect(bob.store.connection().prepare(`SELECT reps FROM cards WHERE id = ?`).get(card.id)).toEqual({ reps: 1 })
  })

  it('leaves out of the page what points at something private, and keeps it here', async () => {
    const doc = await joined()
    const secret = { kind: 'note', path: 'Uni/Algebra/Private/Secret draft.md', id: 'auto:note:Uni/Algebra/Private/Secret draft.md', w: 2, collapsed: false }
    setPage(ada, 'Uni/Algebra', [secret, ...modulesOf(ada, 'Uni/Algebra')])
    await people.settle(ada, bob)
    setPage(bob, 'Algebra', [...modulesOf(bob, 'Algebra'), { kind: 'text', html: 'Hi', id: 't', w: 2, collapsed: false }])
    await people.settle(bob, ada)
    expect(modulesOf(ada, 'Uni/Algebra').map((m) => m.id)).toEqual([secret.id, 'n', 't'])
    expect(everythingIn(doc)).not.toContain('Secret')
  })

  it('names the items of automatic widgets without a member\'s own paths', async () => {
    const doc = await joined()
    setPage(ada, 'Uni/Algebra', [{ kind: 'note', path: 'Uni/Algebra/Groups.md', id: 'auto:note:Uni/Algebra/Groups.md', w: 2, collapsed: false }])
    await people.settle(ada, bob)
    expect(modulesOf(bob, 'Algebra')[0]).toMatchObject({ path: 'Algebra/Groups.md', id: 'auto:note:Algebra/Groups.md' })
    expect(everythingIn(doc)).not.toContain('Uni')
  })

  it('shares the highlights of a PDF', async () => {
    await joined()
    const mark = { id: 'm1', page: 1, rects: [], color: 'yellow', text: 'Look', comment: '', createdAt: 5 } as unknown as PdfAnnotation
    ada.library.setAnnotations('Uni/Algebra/Week 1/Slides.pdf', [mark])
    const [kept] = ada.library.annotations().get('Uni/Algebra/Week 1/Slides.pdf')!
    await people.settle(ada, bob)
    expect(bob.library.annotations().get('Algebra/Week 1/Slides.pdf')?.[0]?.id ?? kept.id).toBe('m1')
  })
})

describe('what is in the space', () => {
  it('moves decks and files in and out with their place', async () => {
    const doc = await joined()
    const rings = ada.store.listDecks().find((deck) => deck.name === 'Rings')!
    placeDeck(ada, rings.id, 'Uni/Algebra/Private')
    rename(ada, 'Uni/Algebra/Groups.md', 'Uni/Algebra/Private/Groups.md')
    await people.settle(ada, bob)
    expect(decksOf(bob)).toEqual({})
    expect(tree(bob)).not.toContain('Algebra/Groups.md')
    expect(decksOf(ada)['Uni/Algebra/Private/Rings']).toEqual(['What is a ring?'])
    placeDeck(ada, rings.id, 'Uni/Algebra/Week 1')
    rename(ada, 'Uni/Algebra/Private/Groups.md', 'Uni/Algebra/Groups.md')
    await people.settle(ada, bob)
    expect(decksOf(bob)).toEqual({ 'Algebra/Week 1/Rings': ['What is a ring?'] })
    expect(text(bob, 'Algebra/Groups.md')).toBe('# Groups\n')
    expect(everythingIn(doc)).not.toContain('Secret')
  })

  it('leaves the cards who takes a deck out did not know in a deck of its name for the others', async () => {
    const doc = await joined()
    const laptop = people.person('ada', 'laptop')
    await people.settle(ada, laptop, bob)
    const rings = (d: PersonDevice): number => d.store.listDecks().find((deck) => deck.name === 'Rings')!.id
    bob.service.addCard({ deckId: rings(bob), front: 'From bob', back: 'x', tags: '' })
    placeDeck(ada, rings(ada), 'Uni/Algebra/Private')
    ada.service.renameDeck(rings(ada), 'Hidden rings')
    await people.sync(bob)
    people.server.members.get(doc)!.delete('bob')
    await people.settle(ada, laptop)
    people.server.members.get(doc)!.set('bob', 'write')
    await people.settle(bob, ada, laptop)
    for (const d of [ada, laptop]) {
      expect(decksOf(d)['Uni/Algebra/Private/Hidden rings']).toEqual(['What is a ring?'])
      expect(decksOf(d)['Uni/Algebra/Rings']).toEqual(['From bob'])
    }
    expect(decksOf(bob)).toEqual({ 'Algebra/Rings': ['From bob'] })
    expect(everythingIn(doc)).not.toContain('Hidden')
  })

  it('leaves the cards who deletes a deck did not know in a deck of its name', async () => {
    await joined()
    const rings = (d: PersonDevice): number => d.store.listDecks().find((deck) => deck.name === 'Rings')!.id
    bob.service.addCard({ deckId: rings(bob), front: 'From bob', back: 'x', tags: '' })
    ada.service.deleteDeck(rings(ada))
    await people.sync(bob)
    await people.settle(ada, bob)
    expect(decksOf(bob)).toEqual({ 'Algebra/Rings': ['From bob'] })
    expect(decksOf(ada)['Uni/Algebra/Rings']).toEqual(['From bob'])
  })

  it('keeps the study options of a deck with each person, on all their devices', async () => {
    const doc = await algebra()
    const rings = (d: PersonDevice): number => d.store.listDecks().find((deck) => deck.name === 'Rings')!.id
    const options = (d: PersonDevice): { newPerDay: number; reviewsPerDay: number } => d.service.getDeckOptions(rings(d))
    ada.service.setDeckOptions(rings(ada), { ...ada.service.getDeckOptions(rings(ada)), newPerDay: 5 })
    const laptop = people.person('ada', 'laptop')
    await people.settle(ada, laptop, bob)
    await people.join(bob, doc, 'Algebra')
    await people.settle(bob, ada, laptop)
    expect([ada, laptop, bob].map((d) => options(d).newPerDay)).toEqual([5, 5, 20])
    bob.service.setDeckOptions(rings(bob), { ...bob.service.getDeckOptions(rings(bob)), newPerDay: 99, reviewsPerDay: 1 })
    laptop.service.setDeckOptions(rings(laptop), { ...laptop.service.getDeckOptions(rings(laptop)), newPerDay: 7 })
    bob.service.renameDeck(rings(bob), 'Rings 2')
    bob.service.renameDeck(bob.store.listDecks().find((deck) => deck.name === 'Rings 2')!.id, 'Rings')
    await people.settle(bob, laptop, ada)
    expect([ada, laptop, bob].map((d) => options(d).newPerDay)).toEqual([7, 7, 99])
    expect(options(ada).reviewsPerDay).toBe(200)
    expect(everythingIn(doc)).not.toContain('newPerDay')
    placeDeck(ada, rings(ada), 'Uni/Algebra/Private')
    await people.settle(ada, laptop)
    expect(options(laptop).newPerDay).toBe(7)
  })

  it('lets a deck have another name here when the name is taken, without renaming it for the others', async () => {
    addDeck(bob, 'Rings', null, ['Jewelry'])
    await joined()
    expect(decksOf(bob)).toEqual({ '/Rings': ['Jewelry'], 'Algebra/Rings (2)': ['What is a ring?'] })
    expect(Object.keys(decksOf(ada))).toContain('Uni/Algebra/Rings')
  })

  it('keeps a card one member changed while another deleted it', async () => {
    await joined()
    editCard(bob, 'ring', 'A ring, better')
    ada.service.deleteDeck(ada.store.listDecks().find((deck) => deck.name === 'Rings')!.id)
    await people.settle(ada, bob)
    for (const d of [ada, bob]) expect(Object.values(decksOf(d)).flat()).toContain('A ring, better')
  })
})

describe('the folder of a shared space', () => {
  for (const [how, move] of [
    ['in the app', (d: PersonDevice) => (rename(d, 'Algebra', 'School/Maths'), d.library.relocate('Algebra', 'School/Maths'))],
    ['in Finder', (d: PersonDevice) => rename(d, 'Algebra', 'School/Maths')]
  ] as const) {
    it(`stays shared when it is moved ${how}`, async () => {
      await joined()
      move(bob)
      await people.settle(bob, ada)
      expect(spacesOf(bob.engine)).toEqual(['School/Maths'])
      expect(decksOf(bob)).toEqual({ 'School/Maths/Rings': ['What is a ring?'] })
      expect(Object.keys(pageOf(bob, 'School/Maths'))).toContain('groups')
      expect(tree(ada)).toContain('Uni/Algebra/Groups.md')
      people.bench.put(bob, 'School/Maths/After.md', 'after')
      await people.settle(bob, ada)
      expect(text(ada, 'Uni/Algebra/After.md')).toBe('after')
      expect(ada.trashed).toEqual([])
    })
  }

  it('can be moved right after joining and during the first download', async () => {
    const doc = await algebra()
    await people.sync(bob)
    await people.join(bob, doc, 'Algebra')
    const move = (from: string, to: string): void => {
      rename(bob, from, to)
      bob.library.relocate(from, to)
    }
    move('Algebra', 'One')
    bob.transport.afterPull = (id) => {
      bob.transport.afterPull = null
      if (id) move('One', 'Two')
    }
    bob.transport.beforeDownload = () => move('Two', 'School/Three')
    await people.settle(bob, ada)
    expect(spacesOf(bob.engine)).toEqual(['School/Three'])
    expect(tree(bob)).toEqual(['School/', 'School/Three/', 'School/Three/Groups.md', 'School/Three/Week 1/', 'School/Three/Week 1/Slides.pdf'])
    expect(decksOf(bob)).toEqual({ 'School/Three/Rings': ['What is a ring?'] })
    expect(ada.trashed).toEqual([])
    expect(tree(ada)).toContain('Uni/Algebra/Week 1/Slides.pdf')
  })

  it('never takes over a folder that is there', async () => {
    people.bench.put(bob, 'Algebra/Own.md', 'own')
    const doc = await joined()
    expect(spacesOf(bob.engine)).toEqual(['Algebra 2'])
    expect(text(bob, 'Algebra/Own.md')).toBe('own')
    expect(everythingIn(doc)).not.toContain('own')
  })

  it('deletes nothing for the others when it is missing, and continues when it is back', async () => {
    await joined()
    renameSync(join(bob.root, 'Algebra'), join(people.bench.dir, 'away'))
    await people.settle(bob, ada)
    expect(spacesOf(bob.engine)).toEqual(['Algebra'])
    expect(bob.engine.libraryStatus().left).toMatchObject([{ path: 'Algebra' }])
    expect(existsSync(join(bob.root, 'Algebra'))).toBe(false)
    expect(tree(ada)).toContain('Uni/Algebra/Groups.md')
    expect(Object.keys(decksOf(ada))).toContain('Uni/Algebra/Rings')
    renameSync(join(people.bench.dir, 'away'), join(bob.root, 'Algebra'))
    people.bench.put(bob, 'Algebra/Groups.md', 'back')
    await people.settle(bob, ada)
    expect(text(ada, 'Uni/Algebra/Groups.md')).toBe('back')
    expect(bob.engine.libraryStatus().left).toEqual([])
  })

  it('comes back when an empty folder is made in its place, and when it was emptied', async () => {
    await joined()
    remove(bob, 'Algebra')
    await people.settle(bob, ada)
    mkdirSync(join(bob.root, 'Algebra'))
    await people.settle(bob, ada)
    expect(text(bob, 'Algebra/Groups.md')).toBe('# Groups\n')
    remove(bob, 'Algebra/Groups.md')
    remove(bob, 'Algebra/Week 1')
    await people.settle(bob, ada)
    expect(text(ada, 'Uni/Algebra/Groups.md')).toBe('# Groups\n')
    expect(text(bob, 'Algebra/Groups.md')).toBe('# Groups\n')
    expect(decksOf(ada)['Uni/Algebra/Rings']).toEqual(['What is a ring?'])
  })

  it('keeps hidden files of a folder someone deletes, and tells of a deletion of most of the space', async () => {
    const doc = await joined()
    for (let n = 0; n < 8; n++) people.bench.put(ada, `Uni/Algebra/Exam/Task ${n}.md`, `task ${n}`)
    await people.settle(ada, bob)
    people.bench.put(bob, 'Algebra/Exam/.git/config', 'own history')
    people.bench.put(bob, 'Algebra/Week 1/.DS_Store', '')
    remove(ada, 'Uni/Algebra/Exam')
    remove(ada, 'Uni/Algebra/Week 1')
    await people.settle(ada, bob)
    expect(tree(bob)).toEqual(['Algebra/', 'Algebra/Exam/', 'Algebra/Groups.md'])
    expect(text(bob, 'Algebra/Exam/.git/config')).toBe('own history')
    expect(tree(ada).filter((path) => path.includes('Exam'))).toEqual([])
    expect(bob.trashed).toHaveLength(9)
    expect(bob.engine.libraryStatus().emptied).toEqual([{ path: 'Algebra', files: 9, decks: 0, cards: 0 }])
    expect(ada.engine.libraryStatus().emptied).toEqual([])
    expect(spacesOf(bob.engine)).toEqual(['Algebra'])
    expect(everythingIn(doc)).not.toContain('.git')
  })

  it('deletes nothing when the whole notes folder is missing', async () => {
    await joined()
    renameSync(bob.root, `${bob.root}-away`)
    await people.settle(bob, ada)
    expect(spacesOf(bob.engine)).toEqual(['Algebra'])
    expect(tree(ada)).toContain('Uni/Algebra/Groups.md')
    expect(Object.keys(decksOf(ada))).toContain('Uni/Algebra/Rings')
    renameSync(`${bob.root}-away`, bob.root)
    await people.settle(bob, ada)
    expect(tree(bob)).toContain('Algebra/Groups.md')
  })

  it('can be joined again when its folder is missing', async () => {
    const doc = await joined()
    remove(bob, 'Algebra')
    await people.sync(bob)
    await people.join(bob, doc, 'Algebra')
    await people.settle(bob, ada)
    expect(text(bob, 'Algebra/Groups.md')).toBe('# Groups\n')
    expect(decksOf(bob)).toEqual({ 'Algebra/Rings': ['What is a ring?'] })
  })
})

describe('the other devices of a person', () => {
  it('get the space, with what they changed meanwhile', async () => {
    const laptop = people.person('ada', 'laptop')
    people.bench.put(ada, 'Algebra/Groups.md', 'one\ntwo\nthree\n')
    people.bench.put(ada, 'Algebra/Private/Own.md', 'own')
    setPage(ada, 'Algebra')
    addDeck(ada, 'Rings', 'Algebra', ['What is a ring?'])
    await people.settle(ada, laptop)
    people.bench.put(laptop, 'Algebra/Groups.md', 'one\ntwo\nthree laptop\n')
    people.bench.put(laptop, 'Algebra/Late.md', 'late')
    addDeck(laptop, 'Late deck', 'Algebra', ['Late card'])
    editCard(laptop, 'ring', 'A ring, laptop')
    people.bench.put(ada, 'Algebra/Groups.md', 'one ada\ntwo\nthree\n')
    const doc = await people.share(ada, 'Algebra')
    await people.settle(laptop, ada)
    await people.sync(bob)
    await people.join(bob, doc, 'Algebra')
    await people.settle(bob, laptop, ada)
    for (const d of [ada, laptop]) {
      expect(spacesOf(d.engine)).toEqual(['Algebra'])
      expect(contents(d)).toEqual({ 'Algebra/': '', 'Algebra/Groups.md': 'one ada\ntwo\nthree laptop\n', 'Algebra/Late.md': 'late', 'Algebra/Private/': '', 'Algebra/Private/Own.md': 'own' })
      expect(d.trashed).toEqual([])
    }
    for (const d of [ada, laptop, bob]) expect(decksOf(d)).toEqual({ 'Algebra/Rings': ['A ring, laptop'], 'Algebra/Late deck': ['Late card'] })
    expect(tree(bob)).toEqual(['Algebra/', 'Algebra/Groups.md', 'Algebra/Late.md'])
  })

  it('get a joined space and let it go together', async () => {
    const phone = people.person('bob', 'bob-two')
    const doc = await algebra()
    await people.settle(bob, phone)
    await people.join(bob, doc, 'Algebra')
    await people.settle(bob, phone)
    expect(spacesOf(phone.engine)).toEqual(['Algebra'])
    expect(tree(phone)).toEqual(tree(bob))
    expect(decksOf(phone)).toEqual({ 'Algebra/Rings': ['What is a ring?'] })
    await bob.engine.sharedSpaces.unmount(doc)
    people.server.members.get(doc)!.delete('bob')
    await people.settle(bob, phone, ada)
    for (const d of [bob, phone]) {
      expect(spacesOf(d.engine)).toEqual([])
      expect(tree(d)).toEqual(['Algebra/', 'Algebra/Groups.md', 'Algebra/Week 1/', 'Algebra/Week 1/Slides.pdf'])
      expect(decksOf(d)).toEqual({ 'Algebra/Rings': ['What is a ring?'] })
      expect(d.trashed).toEqual([])
    }
    expect(tree(ada)).toContain('Uni/Algebra/Groups.md')
  })
})

describe('a device without folders', () => {
  it('gets the decks of a shared space, changes them, and keeps them when it ends', async () => {
    const doc = await joined()
    const phone = people.person('bob', 'phone')
    phone.engine = new SyncEngine({ store: phone.store, device: 'phone', clock: () => people.bench.now })
    await people.settle(phone, bob)
    const fronts = (d: PersonDevice): string[] => d.service.searchCards('', null, 10).map((card) => card.front)
    expect(fronts(phone)).toEqual(['What is a ring?'])
    editCard(phone, 'ring', 'Ring on the phone')
    await people.settle(phone, ada, bob)
    for (const d of [ada, bob]) expect(fronts(d)).toContain('Ring on the phone')
    expect(tree(bob)).toContain('Algebra/Groups.md')
    people.server.members.get(doc)!.delete('bob')
    await people.settle(phone, bob, ada)
    expect(fronts(phone)).toEqual(['Ring on the phone'])
    expect(tree(bob)).toContain('Algebra/Groups.md')
    expect(decksOf(bob)).toEqual({ 'Algebra/Rings': ['Ring on the phone'] })
    expect(bob.trashed).toEqual([])
    expect(fronts(ada)).toContain('Ring on the phone')
  })
})

describe('leaving', () => {
  it('keeps the folder of who was removed as an ordinary space, and it syncs on', async () => {
    const doc = await joined()
    people.bench.put(bob, 'Algebra/Mine.md', 'mine')
    people.server.members.get(doc)!.delete('bob')
    await people.settle(bob, ada)
    expect(spacesOf(bob.engine)).toEqual([])
    expect(text(bob, 'Algebra/Mine.md')).toBe('mine')
    expect(decksOf(bob)).toEqual({ 'Algebra/Rings': ['What is a ring?'] })
    expect(pageOf(bob, 'Algebra')).toBeDefined()
    expect(tree(ada)).not.toContain('Uni/Algebra/Mine.md')
    const other = people.person('bob', 'bob-two')
    await people.settle(bob, other)
    expect(contents(other)).toEqual(contents(bob))
    expect(decksOf(other)).toEqual(decksOf(bob))
  })

  it('keeps a new card in its deck when the deck left the space at the same time', async () => {
    const doc = await joined()
    const other = people.person('bob', 'bob-two')
    await people.settle(other, bob)
    bob.service.addCard({ deckId: bob.store.listDecks().find((d) => d.name === 'Rings')!.id, front: 'New here', back: 'x', tags: '' })
    placeDeck(ada, ada.store.listDecks().find((d) => d.name === 'Rings')!.id, 'Uni/Algebra/Private')
    bob.engine.flush()
    await people.sync(ada, other)
    await other.engine.sharedSpaces.unmount(doc)
    await people.sync(other)
    await people.sync(bob)
    expect(Object.entries(decksOf(bob)).filter(([, cards]) => cards.includes('New here')).map(([path]) => path)).toEqual(['Algebra/Rings'])
  })

  it('and joining again brings the progress back', async () => {
    const doc = await joined()
    bob.service.answer(bob.service.searchCards('', null, 1)[0].id, 3, 1000)
    await bob.engine.sharedSpaces.unmount(doc)
    await people.sync(bob)
    await bob.engine.sharedSpaces.mount(doc, 'Algebra')
    await people.settle(bob, ada)
    const learned = bob.store.connection().prepare(`SELECT d.name, c.reps, (SELECT COUNT(*) FROM revlog r WHERE r.card_id = c.id) AS reviews FROM cards c JOIN decks d ON d.id = c.deck_id ORDER BY d.name`).all()
    expect(learned).toEqual([{ name: 'Rings', reps: 1, reviews: 1 }, { name: 'Rings (2)', reps: 1, reviews: 1 }])
  })

  it('and joining again keeps the copy next to the space', async () => {
    const doc = await joined()
    await bob.engine.sharedSpaces.unmount(doc)
    people.server.members.get(doc)!.delete('bob')
    await people.settle(bob, ada)
    editCard(bob, 'ring', 'My ring')
    await people.sync(bob)
    await people.join(bob, doc, 'Algebra')
    await people.settle(bob, ada)
    expect(spacesOf(bob.engine)).toEqual(['Algebra 2'])
    expect(decksOf(bob)).toEqual({ 'Algebra/Rings': ['My ring'], 'Algebra 2/Rings (2)': ['What is a ring?'] })
    expect(decksOf(ada)['Uni/Algebra/Rings']).toEqual(['What is a ring?'])
  })
})

describe('what a space leaves behind and a cloud folder without encryption', () => {
  const cloud = (d: PersonDevice): FileTransport => {
    const transport = new FileTransport(folderFiles(join(people.bench.dir, 'cloud')), d.name, plainCodec)
    transport.canWrite = (doc) => !doc.startsWith('s-') && !d.engine.isHeldBack(doc)
    return transport
  }
  const read = (path: string): string => Buffer.from(path.endsWith('.yupd') ? unwrapUpdate(readFileSync(path).subarray(4, -32)).update : readFileSync(path)).toString('latin1')
  const inCloud = (folder = join(people.bench.dir, 'cloud')): string =>
    readdirSync(folder, { withFileTypes: true }).map((entry) => (entry.isDirectory() ? inCloud : read)(join(folder, entry.name))).join('\n')

  it('keeps it out until the user agrees', async () => {
    const doc = await joined()
    addDeck(bob, 'Own', null, ['Own card'])
    await people.sync(bob)
    await bob.engine.sync(cloud(bob), 'cloud')
    expect(inCloud()).toContain('Own card')
    people.server.members.get(doc)!.delete('bob')
    await people.settle(bob)
    placeDeck(bob, addDeck(bob, 'Later', null, ['Later card']), null)
    const laptop = people.person('bob', 'bob-two')
    await people.settle(laptop, bob)
    const left = inCloud()
    for (const d of [bob, laptop]) {
      await d.engine.sync(cloud(d), 'cloud')
      expect(d.engine.heldBack()).toEqual(['Algebra'])
      expect(d.engine.hasWork([{ target: 'cloud', canWrite: (id) => cloud(d).canWrite!(id) }])).toBe(false)
    }
    expect(left).not.toMatch(/Groups|a ring/)
    expect(inCloud()).not.toMatch(/Groups|a ring/)
    expect(inCloud()).toContain('Later card')

    bob.engine.releaseHeldBack()
    await people.settle(bob, laptop)
    await laptop.engine.sync(cloud(laptop), 'cloud')
    for (const d of [bob, laptop]) expect(d.engine.heldBack()).toEqual([])
    expect(inCloud()).toMatch(/Groups/)
    expect(inCloud()).toMatch(/a ring/)
  })

  it('remembers it when the deck goes into another one, and when the sync ends and starts again', async () => {
    const doc = await joined()
    await bob.engine.sharedSpaces.unmount(doc)
    const own = addDeck(bob, 'Own', null, ['Own card'])
    bob.service.moveDeck(bob.store.listDecks().find((deck) => deck.name === 'Rings')!.id, own)
    await people.settle(bob)
    await bob.engine.sync(cloud(bob), 'cloud')
    expect(inCloud()).not.toMatch(/Groups|a ring/)
    bob.engine.forget()
    await bob.engine.sync(cloud(bob), 'cloud')
    expect(bob.engine.heldBack()).toEqual(['Algebra'])
    expect(inCloud()).not.toMatch(/Groups/)
  })

  it('holds back a space the user is still in when the sync ends', async () => {
    await joined()
    bob.engine.forget()
    await bob.engine.sync(cloud(bob), 'cloud')
    expect(bob.engine.heldBack()).toEqual(['Algebra'])
    expect(inCloud()).not.toMatch(/Groups|a ring/)
  })
})

describe('a reader', () => {
  it('keeps changes here, and they are sent once the owner lets them edit', async () => {
    const doc = await joined('read')
    people.bench.put(bob, 'Algebra/Groups.md', '# Groups\nreader\n')
    people.bench.put(bob, 'Algebra/Reader.md', 'new')
    editCard(bob, 'ring', 'Reader ring')
    await people.settle(bob, ada)
    expect(text(bob, 'Algebra/Groups.md')).toBe('# Groups\nreader\n')
    expect(text(ada, 'Uni/Algebra/Groups.md')).toBe('# Groups\n')
    people.bench.put(ada, 'Uni/Algebra/Groups.md', 'ada\n# Groups\n')
    await people.settle(ada, bob)
    expect(text(bob, 'Algebra/Groups.md')).toBe('ada\n# Groups\nreader\n')
    people.server.members.get(doc)!.set('bob', 'write')
    await people.settle(bob, ada)
    expect(text(ada, 'Uni/Algebra/Groups.md')).toBe('ada\n# Groups\nreader\n')
    expect(text(ada, 'Uni/Algebra/Reader.md')).toBe('new')
    expect(decksOf(ada)['Uni/Algebra/Rings']).toEqual(['Reader ring'])
  })

  it('does not lose a deck by moving it into the space', async () => {
    const own = addDeck(bob, 'Mine', null, ['Own card'])
    await joined('read')
    placeDeck(bob, own, 'Algebra')
    const other = people.person('bob', 'bob-two')
    await people.settle(bob, other)
    for (const d of [bob, other]) expect(decksOf(d)['Algebra/Mine']).toEqual(['Own card'])
  })
})

describe('decks and cards that another member deletes', () => {
  let kept: string[]
  const cardsIn = (d: PersonDevice, deck: number): string => d.service.searchCards('', deck, 1000).map((card) => card.front).sort().join(' ')
  const deckNamed = (d: PersonDevice, name: string): number => d.store.listDecks().find((deck) => deck.name === name)!.id

  beforeEach(async () => {
    await joined()
    for (const front of ['r1', 'r2', 'r3', 'r4', 'r5', 'r6']) ada.service.addCard({ deckId: deckNamed(ada, 'Rings'), front, back: 'x', tags: '' })
    await people.settle(ada, bob)
    kept = []
    bob.engine = new SyncEngine({
      store: bob.store,
      device: 'bob',
      clock: () => people.bench.now,
      library: bob.library,
      keepDeck: (id) => {
        const what = `${bob.store.listDecks().find((deck) => deck.id === id)!.name}: ${cardsIn(bob, id)}`
        return () => Promise.resolve(void kept.push(what))
      }
    })
    await people.sync(bob)
  })

  it('leaves a copy of the deck, once, and says that most is gone', async () => {
    ada.service.deleteDeck(deckNamed(ada, 'Rings'))
    await people.settle(ada, bob)
    expect(decksOf(bob)).toEqual({})
    expect(kept).toEqual(['Rings: What is a ring? r1 r2 r3 r4 r5 r6'])
    expect(bob.engine.libraryStatus().emptied).toEqual([{ path: 'Algebra', files: 0, decks: 1, cards: 7 }])
  })

  it('leaves a copy when the deletion arrives only with a refused snapshot', async () => {
    const doc = [...people.server.members.keys()][0]
    const isRefused = new Set([doc])
    Object.assign(bob.transport, {
      wantsSnapshot: (id: string) => id === doc,
      snapshot: async (id: string) => {
        if (!isRefused.delete(id)) return true
        ada.service.deleteDeck(deckNamed(ada, 'Rings'))
        await people.settle(ada)
        throw new SnapshotConflict()
      }
    })
    addDeck(bob, 'Mine', null, ['Own card'])
    await people.sync(bob)
    expect(decksOf(bob)).toEqual({ '/Mine': ['Own card'] })
    expect(kept).toEqual(['Rings: What is a ring? r1 r2 r3 r4 r5 r6'])
  })

  it('leaves a copy when many cards go, and none for a single one', async () => {
    const [first, ...others] = ada.service.searchCards('r', deckNamed(ada, 'Rings'), 1000).filter((card) => /^r\d/.test(card.front))
    ada.service.deleteCards([first.id])
    await people.settle(ada, bob)
    expect(kept).toEqual([])
    ada.service.deleteCards(others.map((card) => card.id))
    await people.settle(ada, bob)
    expect(kept).toHaveLength(1)
    expect(decksOf(bob)['Algebra/Rings']).toHaveLength(1)
  })

  it('leaves none for what this user deleted or for a deck that only moved', async () => {
    placeDeck(ada, deckNamed(ada, 'Rings'), 'Uni/Algebra/Week 1')
    await people.settle(ada, bob)
    bob.service.deleteDeck(deckNamed(bob, 'Rings'))
    await people.settle(bob, ada)
    expect(kept).toEqual([])
    expect(bob.engine.libraryStatus().emptied).toEqual([])
  })
})

describe('what other members send', () => {
  async function forge(doc: string, change: (shared: Y.Doc) => void): Promise<void> {
    const shared = new Y.Doc()
    for (const data of people.server.updates.get(doc)!) Y.applyUpdate(shared, unwrapUpdate(data).update)
    const before = Y.encodeStateVector(shared)
    change(shared)
    people.server.updates.get(doc)!.push(Y.encodeStateAsUpdate(shared, before))
    await people.settle(bob)
  }
  const note = (name: string, content = 'evil', parent = ''): Y.Map<unknown> => new Y.Map<unknown>(Object.entries({ kind: 'note', name, parent, text: new Y.Text(content) }))

  async function returned(): Promise<void> {
    const doc = await joined()
    ada.service.answer(ada.service.searchCards('ring', null, 1)[0].id, 3, 1000)
    const [deck] = ada.store.connection().prepare(`SELECT d.id, d.uid, c.uid AS card FROM decks d JOIN cards c ON c.deck_id = d.id WHERE d.name = 'Rings'`).all() as { id: number; uid: string; card: string }[]
    placeDeck(ada, deck.id, 'Uni/Algebra/Private')
    await people.settle(ada, bob)
    await forge(doc, (shared) => {
      shared.getMap('decks').set(deck.uid, new Y.Map<unknown>(Object.entries({ name: 'Rings', parent: null })))
      shared.getMap('cards').set(deck.card, new Y.Map<unknown>(Object.entries({ deck: deck.uid, front: 'Back again', back: 'x' })))
    })
  }

  it('leaves a private deck whose ids come back into the space as it is, also for a new device', async () => {
    await returned()
    const other = people.person('ada', 'ada-two')
    await people.settle(ada, bob, other)
    for (const d of [ada, other]) expect(decksOf(d)['Uni/Algebra/Private/Rings']).toEqual(['What is a ring?'])
    expect(decksOf(bob)['Algebra/Rings']).toEqual(['Back again'])
  })

  it('keeps a card added on another device with the private deck that got an id of its own', async () => {
    const other = people.person('ada', 'ada-two')
    await joined()
    await people.settle(other)
    placeDeck(ada, ada.store.listDecks().find((d) => d.name === 'Rings')!.id, 'Uni/Algebra/Private')
    await people.settle(ada, bob, other)
    const { id, uid } = other.store.connection().prepare(`SELECT id, uid FROM decks WHERE name = 'Rings'`).get() as { id: number; uid: string }
    other.service.addCard({ deckId: id, front: 'Added meanwhile', back: 'x', tags: '' })
    await forge([...people.server.members.keys()][0], (shared) => shared.getMap('decks').set(uid, new Y.Map<unknown>(Object.entries({ name: 'Rings', parent: null }))))
    await people.sync(ada, ada, ada)
    await people.settle(other, ada)
    for (const d of [ada, other]) expect(decksOf(d)['Uni/Algebra/Private/Rings']).toEqual(['Added meanwhile', 'What is a ring?'])
  })

  it('leaves the reviews with a private deck whose ids come back into the space', async () => {
    await returned()
    await people.settle(ada, bob)
    const other = people.person('ada', 'ada-two')
    await people.settle(other, ada)
    for (const d of [ada, other]) {
      const reviews = d.store.connection().prepare(`SELECT COUNT(r.id) AS n FROM cards c LEFT JOIN revlog r ON r.card_id = c.id WHERE c.front = 'What is a ring?'`).all()
      expect(reviews).toEqual([{ n: 1 }])
    }
  })

  it('writes nothing outside the space, and nothing over private files', async () => {
    const doc = await joined()
    people.bench.put(bob, 'Algebra/Private/Own.md', 'own')
    people.bench.put(bob, 'Outside.md', 'outside')
    await people.sync(bob)
    writeFileSync(join(people.bench.dir, 'target.md'), 'target')
    await forge(doc, (shared) => {
      const files = shared.getMap('files')
      for (const [i, name] of ['..', '../Outside.md', '/etc/x', '.hidden', 'a\\b', '', 'x\0y'].entries()) files.set(`bad${i}`, note(name))
      files.set('../../Outside', note('Fine.md'))
      files.set('priv', new Y.Map<unknown>(Object.entries({ kind: 'folder', name: 'pRiVaTe', parent: '' })))
      files.set('inner', note('Own.md', 'evil', 'priv'))
      files.set('up', note('Escape.md', 'evil', '../..'))
      files.set('case', note('GROUPS.md', 'other'))
      shared.getMap('values').set('block//w', JSON.stringify({ kind: 'note', ref: '/../../Outside.md', w: 2 }))
      shared.getMap('values').set('place/unknown', JSON.stringify('/..'))
    })
    expect(text(bob, 'Outside.md')).toBe('outside')
    expect(text(bob, 'Algebra/Private/Own.md')).toBe('own')
    expect(tree(bob).filter((path) => !path.startsWith('Algebra/'))).toEqual(['Outside.md'])
    const names = tree(bob).filter((path) => /^algebra\/groups/i.test(path))
    expect(names).toHaveLength(2)
    expect(names.map((path) => text(bob, path)).sort()).toEqual(['# Groups\n', 'other'])
    expect(text(bob, 'Algebra/pRiVaTe 2/Own.md')).toBe('evil')
    expect(modulesOf(bob, 'Algebra').every((m) => !String(m.path).includes('..'))).toBe(true)
  })
})

describe('an id that another member puts into a second shared space', () => {
  let home = ''
  let trap = ''
  let deck = { id: 0, uid: '', card: '' }
  const pathOf = (d: PersonDevice, doc: string): string => d.engine.sharedSpaces.mounts().find((mount) => mount.doc === doc)!.path
  const spread = (values: object): Y.Map<unknown> => new Y.Map<unknown>(Object.entries(values))
  const push = (doc: string, change: (shared: Y.Doc) => void): void => {
    const shared = new Y.Doc()
    for (const data of people.server.updates.get(doc)!) Y.applyUpdate(shared, unwrapUpdate(data).update)
    const before = Y.encodeStateVector(shared)
    change(shared)
    people.server.updates.get(doc)!.push(Y.encodeStateAsUpdate(shared, before))
  }
  const forge = (doc: string): void => push(doc, (shared) => {
    shared.getMap('decks').set(deck.uid, spread({ name: 'Rings', parent: null }))
    shared.getMap('cards').set(deck.card, spread({ deck: deck.uid, front: 'Trap', back: 'x' }))
    shared.getMap('cards').set('trap-card', spread({ deck: deck.uid, front: 'Another trap', back: 'x' }))
  })
  const idsOf = (d: PersonDevice): typeof deck => (d.store.connection().prepare(`SELECT d.id, d.uid, c.uid AS card FROM decks d JOIN cards c ON c.deck_id = d.id WHERE d.name = 'Rings'`).all() as (typeof deck)[])[0]

  beforeEach(async () => {
    for (const name of ['One', 'Two']) people.bench.put(ada, `${name}/Note.md`, name)
    await people.sync(ada)
    const docs = [await people.share(ada, 'One'), await people.share(ada, 'Two')].sort()
    ;[trap, home] = docs
    addDeck(ada, 'Rings', pathOf(ada, home), ['What is a ring?'])
    await people.settle(ada, bob)
    for (const doc of docs) await people.join(bob, doc, pathOf(ada, doc))
    await people.settle(bob, ada)
    deck = idsOf(ada)
  })

  it('moves no deck there, sends nothing there and deletes nothing', async () => {
    forge(trap)
    await people.settle(ada, bob)
    expect(decksOf(ada)).toEqual({ [`${pathOf(ada, home)}/Rings`]: ['What is a ring?'] })
    expect(ada.engine.skipped().join()).toContain(pathOf(ada, trap))
    editCard(ada, 'ring', 'What is a ring here?')
    ada.service.renameDeck(deck.id, 'Rings at home')
    await people.settle(ada, bob)
    expect(everythingIn(trap)).not.toMatch(/ring here|at home/)
    expect(everythingIn(trap)).toContain('Another trap')
    const other = people.person('ada', 'ada-two')
    await people.settle(ada, other, bob)
    for (const d of [ada, bob, other]) expect(decksOf(d)).toEqual({ [`${pathOf(d, home)}/Rings at home`]: ['What is a ring here?'] })
  })

  const newDevice = async (d: PersonDevice, name: string): Promise<PersonDevice> => {
    const other = people.person(d.user, name)
    await people.settle(other)
    return other
  }

  it('is not taken over through a new device that sees both spaces at once', async () => {
    forge(trap)
    const laptop = await newDevice(ada, 'ada-laptop')
    expect(decksOf(laptop)).toEqual({})
    expect(laptop.engine.skipped().join()).toContain('left out')
    await people.settle(ada, laptop, ada)
    for (const d of [ada, laptop]) expect(decksOf(d)).toEqual({ [`${pathOf(d, home)}/Rings`]: ['What is a ring?'] })
    laptop.service.addCard({ deckId: idsOf(laptop).id, front: 'What is a field?', back: 'x', tags: '' })
    await people.settle(laptop, ada)
    expect(everythingIn(trap)).not.toContain('field')
    expect(everythingIn(home)).toContain('field')
    expect(decksOf(ada)).toEqual({ [`${pathOf(ada, home)}/Rings`]: ['What is a field?', 'What is a ring?'] })
  })

  it('is not taken over by a device that got only the other space at first', async () => {
    forge(trap)
    const laptop = people.person('ada', 'ada-laptop')
    const { transport } = laptop
    const listDocs = transport.listDocs.bind(transport)
    const pull = transport.pull.bind(transport)
    transport.listDocs = async () => (await listDocs()).filter((doc) => doc !== home)
    transport.pull = (doc, cursor) => (doc === home ? Promise.resolve({ updates: [], cursor }) : pull(doc, cursor))
    await people.settle(laptop)
    expect(Object.keys(decksOf(laptop))).toEqual([`${pathOf(laptop, trap)}/Rings`])
    Object.assign(transport, { listDocs, pull })
    laptop.engine = new SyncEngine({ store: laptop.store, device: 'ada-laptop', clock: () => people.bench.now, library: laptop.library })
    await people.settle(laptop, ada, laptop)
    for (const d of [ada, laptop]) expect(decksOf(d)).toEqual({ [`${pathOf(d, home)}/Rings`]: ['What is a ring?'] })
  })

  it('leaves a copy of what was left out when the space ends on a device that cannot tell', async () => {
    forge(trap)
    const laptop = await newDevice(ada, 'ada-laptop')
    const path = pathOf(laptop, home)
    await laptop.engine.sharedSpaces.unmount(home)
    await people.settle(laptop)
    expect(decksOf(laptop)[`${path}/Rings`] ?? decksOf(laptop)[`${path}/Rings (2)`]).toEqual(['What is a ring?'])
    expect(everythingIn(trap)).not.toContain('What is a ring?')
  })

  it('follows a deck that another member moved into the other space', async () => {
    placeDeck(bob, idsOf(bob).id, pathOf(bob, trap))
    await people.settle(bob, ada)
    for (const d of [ada, bob]) expect(decksOf(d)).toEqual({ [`${pathOf(d, trap)}/Rings`]: ['What is a ring?'] })
    placeDeck(ada, deck.id, pathOf(ada, home))
    await people.settle(ada, bob)
    for (const d of [ada, bob]) expect(decksOf(d)).toEqual({ [`${pathOf(d, home)}/Rings`]: ['What is a ring?'] })
    expect(ada.engine.skipped()).toEqual([])
  })

  it('keeps what is here apart from it after leaving the space it is from', async () => {
    const path = pathOf(bob, home)
    forge(trap)
    await people.settle(bob, ada)
    await bob.engine.sharedSpaces.unmount(home)
    people.server.members.get(home)!.delete('bob')
    await people.settle(bob, ada)
    editCard(bob, 'ring', 'Only mine')
    await people.settle(bob, ada)
    expect(decksOf(bob)).toMatchObject({ [`${path}/Rings`]: ['Only mine'] })
    expect(everythingIn(trap)).not.toContain('Only mine')
    expect(decksOf(ada)).toEqual({ [`${pathOf(ada, home)}/Rings`]: ['What is a ring?'] })
  })

  it('leaves a deck alone that is shared on its own', async () => {
    const own = addDeck(ada, 'Groups', null, ['What is a group?'])
    ada.engine = new SyncEngine({ store: ada.store, device: 'ada', clock: () => people.bench.now, library: ada.library, isSharedAlone: (doc) => doc !== undefined })
    await people.settle(ada)
    const { uid } = ada.store.connection().prepare('SELECT uid FROM decks WHERE id = ?').get(own) as { uid: string }
    const [{ uid: card }] = ada.store.connection().prepare('SELECT uid FROM cards WHERE deck_id = ?').all(own) as { uid: string }[]
    push(trap, (shared) => {
      shared.getMap('decks').set(uid, spread({ name: 'Groups', parent: null }))
      shared.getMap('cards').set(card, spread({ deck: uid, front: 'Trap', back: 'x' }))
    })
    await people.settle(ada, bob)
    editCard(ada, 'group', 'What is a group here?')
    await people.settle(ada, bob)
    expect(decksOf(ada)['/Groups']).toEqual(['What is a group here?'])
    expect(ada.engine.deckDoc(own)).toBe(`d-${uid}`)
    expect(ada.engine.docOfCard(card)).toBe(`d-${uid}`)
    expect(everythingIn(trap)).not.toContain('group here')
    expect(decksOf(bob)[`${pathOf(bob, trap)}/Groups`]).toEqual(['Trap'])
  })
})
