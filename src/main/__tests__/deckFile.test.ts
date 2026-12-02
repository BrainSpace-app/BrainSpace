import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, unzipSync, zipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DeckFileChoices, ImportProgress } from '../../shared/api'
import { Store } from '../db'
import { planImport, readDeckFile, writeDeckFile, type DeckFile } from '../deckFile'
import { MediaStore } from '../media'
import { Service } from '../service'

const DAY = 86_400_000
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4])
const FIXTURES = join(__dirname, 'fixtures', 'deck-files')

/** A BrainSpace of its own: the sharer's or the receiver's. */
interface App {
  store: Store
  media: MediaStore
  service: Service
}

let dir: string
let now: number
let sharer: App
let receiver: App

const app = (name: string): App => {
  const store = new Store(join(dir, `${name}.db`))
  return { store, media: new MediaStore(join(dir, `${name}-media`)), service: new Service(store, () => now) }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-deckfile-'))
  now = new Date(2026, 2, 10, 12).getTime()
  sharer = app('sharer')
  receiver = app('receiver')
})
afterEach(() => {
  sharer.store.close()
  receiver.store.close()
  rmSync(dir, { recursive: true, force: true })
})

const NONE: DeckFileChoices = { progress: false, deleteRemoved: [], takeTheirs: [] }

/** Exports through a real file's bytes, as sharing does. */
const exportDeck = (from: App, deckId: number, progress = false, cardIds?: number[]): DeckFile =>
  readDeckFile(writeDeckFile(from.service.packDeck(from.media, deckId, { progress, author: 'Ada', cardIds }, '0.1.0'))).file

const cardsOf = (to: App, deckId: number) => to.service.listCards(deckId, 0, 1000).cards

/** A deck "Biology" with a subdeck "Cells", options, a look, a dashboard with an image, and cards with an image. */
function biology(): { top: number; cells: number } {
  const { service, media } = sharer
  const top = service.createDeck('Biology').id
  const cells = service.createDeck('Cells', top).id
  const image = media.saveImage('mitochondria.png', PNG)
  service.setDeckLook(top, { icon: '🧬', cover: image, description: 'All of biology' })
  // a layout of the old deck dashboards, which deck files still carry
  sharer.store.setDeckDashboard(top, JSON.stringify([{ id: 'img1', kind: 'image', w: 2, collapsed: false, hidden: false, image }]))
  service.setDeckOptions(top, { ...service.getDeckOptions(top), newPerDay: 7 })
  service.addCard({ deckId: top, front: 'What is DNA?', back: 'The genome', tags: 'basics' })
  service.addCard({ deckId: cells, front: 'Powerhouse?', back: `<img src="${image}"> Mitochondria`, tags: '' })
  return { top, cells }
}

describe('deck files', () => {
  it('carry a deck with its subdecks, content, look, layout, options and images', async () => {
    const { top } = biology()
    const file = exportDeck(sharer, top)
    expect(file.manifest).toMatchObject({ name: 'Biology', decks: 2, cards: 2, author: 'Ada', progress: false })
    // one image, used three times, stored once under its content hash
    expect(file.images.size).toBe(1)

    const r = await receiver.service.importDeckFile(receiver.media, file, NONE)
    expect(r).toMatchObject({ decksAdded: 2, added: 2, updated: 0 })
    const decks = receiver.service.decks()
    const imported = decks.find((d) => d.id === r.deckId)!
    expect(imported).toMatchObject({ name: 'Biology', icon: '🧬', description: 'All of biology', parentId: null })
    expect(decks.find((d) => d.parentId === r.deckId)?.name).toBe('Cells')
    expect(receiver.service.getDeckOptions(r.deckId).newPerDay).toBe(7)

    const [imageName] = file.images.keys()
    expect(imported.cover).toBe(imageName)
    expect((imported.dashboard as { image: string }[])[0].image).toBe(imageName)
    expect(readFileSync(receiver.media.path(imageName)!)).toEqual(Buffer.from(PNG))
    const cards = cardsOf(receiver, r.deckId)
    expect(cards.map((c) => c.front).sort()).toEqual(['Powerhouse?', 'What is DNA?'])
    expect(cards.find((c) => c.front === 'Powerhouse?')!.back).toBe(`<img src="${imageName}"> Mitochondria`)
    expect(cards.find((c) => c.front === 'What is DNA?')!.tags).toBe('basics')
  })

  it('leave the progress out unless asked to include it', async () => {
    const { top } = biology()
    const [card] = cardsOf(sharer, top)
    sharer.service.answer(card.id, 3)
    const bytes = writeDeckFile(sharer.service.packDeck(sharer.media, top, { progress: false }, '0.1.0'))
    expect(Object.keys(unzipSync(bytes))).not.toContain('progress.json')

    const r = await receiver.service.importDeckFile(receiver.media, readDeckFile(bytes).file, { ...NONE, progress: true })
    expect(r.progress).toBe(0)
    expect(cardsOf(receiver, r.deckId).every((c) => c.kind === 'new' && c.reps === 0)).toBe(true)
  })

  it('carry the progress when asked, which the receiver may take over', async () => {
    const { top } = biology()
    const card = cardsOf(sharer, top).find((c) => c.front === 'What is DNA?')!
    sharer.service.answer(card.id, 3)
    now += DAY
    sharer.service.answer(card.id, 3)
    sharer.service.setSuspended([cardsOf(sharer, top).find((c) => c.front === 'Powerhouse?')!.id], true)
    const file = exportDeck(sharer, top, true)
    expect(file.manifest.progress).toBe(true)

    const withProgress = await receiver.service.importDeckFile(receiver.media, file, { ...NONE, progress: true })
    expect(withProgress.progress).toBe(2)
    const cards = cardsOf(receiver, withProgress.deckId)
    const dna = cards.find((c) => c.front === 'What is DNA?')!
    const theirs = sharer.service.getCard(card.id)
    expect(dna).toMatchObject({ kind: theirs.kind, reps: 2, due: theirs.due, lapses: theirs.lapses })
    expect(cards.find((c) => c.front === 'Powerhouse?')!.suspended).toBe(true)
    expect(receiver.service.heatmap(withProgress.deckId).days.length).toBeGreaterThan(0)
  })

  it('leave out the bookmarks, with or without progress', async () => {
    const { top } = biology()
    const [card] = cardsOf(sharer, top)
    sharer.service.setBookmarked([card.id], true)
    sharer.service.answer(card.id, 3)
    for (const progress of [false, true]) {
      const file = exportDeck(sharer, top, progress)
      const r = await receiver.service.importDeckFile(receiver.media, file, { ...NONE, progress })
      expect(cardsOf(receiver, r.deckId).some((c) => c.bookmarked)).toBe(false)
    }
    expect(sharer.service.getCard(card.id).bookmarked).toBe(true)
  })

  it('never replace progress the receiver has', async () => {
    const { top } = biology()
    const file = exportDeck(sharer, top)
    const r = await receiver.service.importDeckFile(receiver.media, file, NONE)
    const mine = cardsOf(receiver, r.deckId).find((c) => c.front === 'What is DNA?')!
    receiver.service.answer(mine.id, 1)
    const before = receiver.service.getCard(mine.id)

    const card = cardsOf(sharer, top).find((c) => c.front === 'What is DNA?')!
    for (let i = 0; i < 3; i++) sharer.service.answer(card.id, 4)
    const again = await receiver.service.importDeckFile(receiver.media, exportDeck(sharer, top, true), { ...NONE, progress: true })
    // the other card was never studied here: it takes the file's (empty) progress, this one keeps its own
    expect(receiver.service.getCard(mine.id)).toEqual(before)
    expect(again.decksAdded).toBe(0)
  })

  it('update a deck imported before and keep the receiver’s progress and edits', async () => {
    const { top, cells } = biology()
    const sharedCard = (front: string) => cardsOf(sharer, top).find((c) => c.front === front)!
    sharer.service.addCard({ deckId: top, front: 'Edited by both', back: 'v1', tags: '' })
    sharer.service.addCard({ deckId: top, front: 'Edited here', back: 'v1', tags: '' })
    sharer.service.addCard({ deckId: top, front: 'Dropped', back: 'v1', tags: '' })
    const first = await receiver.service.importDeckFile(receiver.media, exportDeck(sharer, top), NONE)
    const local = (front: string) => cardsOf(receiver, first.deckId).find((c) => c.front === front)!

    // the receiver studies a card, edits two and adds one of their own
    const dna = local('What is DNA?')
    receiver.service.answer(dna.id, 3)
    const studied = receiver.service.getCard(dna.id)
    const both = local('Edited by both')
    receiver.service.updateCard(both.id, { deckId: both.deckId, front: 'Edited by both', back: 'receiver', tags: '' })
    const here = local('Edited here')
    receiver.service.updateCard(here.id, { deckId: here.deckId, front: 'Edited here', back: 'receiver', tags: '' })
    receiver.service.addCard({ deckId: first.deckId, front: 'My own', back: 'card', tags: '' })

    // the sharer changes the content, adds a card and a subdeck, and drops a card
    const s = sharedCard('What is DNA?')
    sharer.service.updateCard(s.id, { deckId: s.deckId, front: 'What is DNA?', back: 'Deoxyribonucleic acid', tags: 'basics' })
    const b = sharedCard('Edited by both')
    sharer.service.updateCard(b.id, { deckId: b.deckId, front: 'Edited by both', back: 'sharer', tags: '' })
    sharer.service.deleteCards([sharedCard('Dropped').id])
    sharer.service.addCard({ deckId: cells, front: 'Nucleus?', back: 'Holds the DNA', tags: '' })
    sharer.service.createDeck('Genetics', top)
    sharer.service.setDeckLook(top, { icon: '🔬', cover: null, description: 'Updated' })

    const update = exportDeck(sharer, top)
    const plan = planImport(receiver.store, receiver.media, update)
    expect(plan).toMatchObject({ update: true, decks: { add: 1, update: 1 }, cards: { add: 1, update: 1, unchanged: 2 } })
    expect(plan.removed.map((r) => r.front)).toEqual(['Dropped'])
    expect(plan.conflicts.map((c) => [c.mine.back, c.theirs.back])).toEqual([['receiver', 'sharer']])

    const r = await receiver.service.importDeckFile(receiver.media, update, NONE)
    expect(r).toMatchObject({ deckId: first.deckId, decksAdded: 1, decksUpdated: 1, added: 1, updated: 1, removed: 0 })
    // the content is new, the schedule is the receiver's
    expect(receiver.service.getCard(dna.id)).toEqual({ ...studied, back: 'Deoxyribonucleic acid' })
    expect(local('Edited by both').back).toBe('receiver')
    expect(local('Edited here').back).toBe('receiver')
    expect(local('My own')).toBeDefined()
    expect(local('Dropped')).toBeDefined()
    expect(local('Nucleus?').kind).toBe('new')
    expect(receiver.service.decks().find((d) => d.id === first.deckId)).toMatchObject({ icon: '🔬', description: 'Updated' })

    // the same file again, now taking the sharer's version and deleting the dropped card
    const choices = { ...NONE, takeTheirs: plan.conflicts.map((c) => c.uid), deleteRemoved: plan.removed.map((c) => c.id) }
    const again = await receiver.service.importDeckFile(receiver.media, update, choices)
    expect(again).toMatchObject({ added: 0, updated: 1, removed: 1 })
    expect(local('Edited by both').back).toBe('sharer')
    expect(local('Dropped')).toBeUndefined()
    expect(planImport(receiver.store, receiver.media, update)).toMatchObject({ cards: { add: 0, update: 0, unchanged: 5 }, removed: [], conflicts: [] })
  })

  it('leaves out only the card type this version cannot read, not all of the card\'s', () => {
    const top = sharer.service.createDeck('Cells').id
    const quiz = { type: 'trueFalse' as const, statement: 'Ribosomes make ATP', correct: false }
    const card = sharer.service.addCard({ deckId: top, front: 'What makes ATP?', back: 'Mitochondria', tags: '', variants: [quiz] })
    const stored = JSON.stringify([{ type: 'sketch', strokes: [] }, quiz])
    sharer.store.connection().prepare('UPDATE cards SET variants = ? WHERE id = ?').run(stored, card.id)
    expect(exportDeck(sharer, top).cards[0].variants).toEqual([quiz])
  })

  it('carry card types, and bring changes to them', async () => {
    const top = sharer.service.createDeck('Cells').id
    const quiz = { type: 'trueFalse' as const, statement: 'Ribosomes make ATP', correct: false }
    const card = sharer.service.addCard({ deckId: top, front: 'What makes ATP?', back: 'Mitochondria', tags: '', variants: [quiz] })
    sharer.service.addCard({ deckId: top, front: 'Plain', back: 'card', tags: '' })
    const file = exportDeck(sharer, top)
    expect(file.cards.find((c) => c.front === 'Plain')).not.toHaveProperty('variants')

    const r = await receiver.service.importDeckFile(receiver.media, file, NONE)
    const local = () => cardsOf(receiver, r.deckId).find((c) => c.front === 'What makes ATP?')!
    expect(local().variants).toEqual([quiz])

    // a change to the types alone is an update
    const cloze = { type: 'cloze' as const, text: 'The {{mitochondrion}} makes ATP.' }
    sharer.service.setCardVariants(card.id, [quiz, cloze])
    const update = exportDeck(sharer, top)
    expect(planImport(receiver.store, receiver.media, update)).toMatchObject({ cards: { update: 1, unchanged: 1 } })
    await receiver.service.importDeckFile(receiver.media, update, NONE)
    expect(local().variants).toEqual([quiz, cloze])
  })

  it('keep deck options the receiver changed', async () => {
    const { top } = biology()
    const first = await receiver.service.importDeckFile(receiver.media, exportDeck(sharer, top), NONE)
    receiver.service.setDeckOptions(first.deckId, { ...receiver.service.getDeckOptions(first.deckId), newPerDay: 50 })
    sharer.service.setDeckOptions(top, { ...sharer.service.getDeckOptions(top), newPerDay: 3 })
    await receiver.service.importDeckFile(receiver.media, exportDeck(sharer, top), NONE)
    expect(receiver.service.getDeckOptions(first.deckId).newPerDay).toBe(50)
  })

  it('can be imported and taken back as a whole', async () => {
    const { top } = biology()
    const first = await receiver.service.importDeckFile(receiver.media, exportDeck(sharer, top), NONE)
    const before = { decks: receiver.service.decks(), cards: cardsOf(receiver, first.deckId) }
    const s = cardsOf(sharer, top).find((c) => c.front === 'What is DNA?')!
    sharer.service.updateCard(s.id, { deckId: s.deckId, front: s.front, back: 'Changed', tags: '' })
    sharer.service.createDeck('Genetics', top)
    sharer.service.addCard({ deckId: top, front: 'New', back: 'card', tags: '' })

    const update = await receiver.service.importDeckFile(receiver.media, exportDeck(sharer, top), NONE)
    expect(cardsOf(receiver, first.deckId)).toHaveLength(3)
    receiver.service.undoChange(update.undoToken)
    expect(receiver.service.decks()).toEqual(before.decks)
    expect(cardsOf(receiver, first.deckId)).toEqual(before.cards)

    receiver.service.undoChange(first.undoToken)
    expect(receiver.service.decks().some((d) => d.name === 'Biology')).toBe(false)
  })

  it('give an imported deck a free name next to one of the same name', async () => {
    const { top } = biology()
    receiver.service.createDeck('Biology')
    const r = await receiver.service.importDeckFile(receiver.media, exportDeck(sharer, top), NONE)
    expect(receiver.service.decks().find((d) => d.id === r.deckId)?.name).toBe('Biology (2)')
  })

  it('share single cards', async () => {
    const { top } = biology()
    const card = cardsOf(sharer, top).find((c) => c.front === 'What is DNA?')!
    const file = exportDeck(sharer, top, false, [card.id])
    expect(file.manifest).toMatchObject({ decks: 1, cards: 1 })
    expect(file.images.size).toBe(1) // the deck's cover and dashboard image
    const r = await receiver.service.importDeckFile(receiver.media, file, NONE)
    expect(cardsOf(receiver, r.deckId).map((c) => c.front)).toEqual(['What is DNA?'])
  })

  it('of single cards remove no others, and leave the cards here in their decks', async () => {
    const { top } = biology()
    const first = await receiver.service.importDeckFile(receiver.media, exportDeck(sharer, top), NONE)
    const powerhouse = cardsOf(sharer, top).find((c) => c.front === 'Powerhouse?')!
    sharer.service.updateCard(powerhouse.id, { deckId: powerhouse.deckId, front: 'Powerhouse of the cell?', back: powerhouse.back, tags: '' })

    const file = exportDeck(sharer, top, false, [powerhouse.id])
    expect(file.manifest.partial).toBe(true)
    expect(planImport(receiver.store, receiver.media, file)).toMatchObject({ removed: [], cards: { update: 1 } })
    await receiver.service.importDeckFile(receiver.media, file, NONE)
    const cells = receiver.service.decks().find((d) => d.name === 'Cells')!
    expect(cardsOf(receiver, cells.id).map((c) => c.front)).toEqual(['Powerhouse of the cell?'])
    expect(cardsOf(receiver, first.deckId)).toHaveLength(2)
  })

  it('keep updating a deck that got a free name, until the receiver edits it', async () => {
    const { top } = biology()
    receiver.service.createDeck('Biology')
    const r = await receiver.service.importDeckFile(receiver.media, exportDeck(sharer, top), NONE)
    const deckOf = () => receiver.service.decks().find((d) => d.id === r.deckId)!
    expect(deckOf().name).toBe('Biology (2)')

    sharer.service.setDeckLook(top, { icon: '🧬', cover: null, description: 'Biology, updated' })
    await receiver.service.importDeckFile(receiver.media, exportDeck(sharer, top), NONE)
    expect(deckOf()).toMatchObject({ name: 'Biology (2)', description: 'Biology, updated' })

    receiver.service.setDeckLook(r.deckId, { icon: '🧬', cover: null, description: 'Mine' })
    sharer.service.setDeckLook(top, { icon: '🧬', cover: null, description: 'Biology, updated again' })
    await receiver.service.importDeckFile(receiver.media, exportDeck(sharer, top), NONE)
    expect(deckOf().description).toBe('Mine')
  })

  it('go into the deck the receiver chooses; an update leaves the deck where it is', async () => {
    const { top } = biology()
    const semester = receiver.service.createDeck('Semester').id
    const other = receiver.service.createDeck('Other').id
    const r = await receiver.service.importDeckFile(receiver.media, exportDeck(sharer, top), { ...NONE, parentId: semester })
    const deckOf = (id: number) => receiver.service.decks().find((d) => d.id === id)!
    expect(deckOf(r.deckId)).toMatchObject({ parentId: semester, path: 'Semester::Biology' })

    const file = exportDeck(sharer, top)
    expect(planImport(receiver.store, receiver.media, file).deckId).toBe(r.deckId)
    await receiver.service.importDeckFile(receiver.media, file, { ...NONE, parentId: other })
    expect(deckOf(r.deckId).parentId).toBe(semester)

    await expect(receiver.service.importDeckFile(receiver.media, file, { ...NONE, parentId: 999 })).rejects.toThrow()
  })

  it('tell how far they are, and take everything back when a part fails', async () => {
    const { top } = biology()
    const file = exportDeck(sharer, top)
    const steps: ImportProgress[] = []
    const r = await receiver.service.importDeckFile(receiver.media, file, NONE, (p) => steps.push(p))
    expect(r).toMatchObject({ added: 2, images: 1 })
    expect(steps[0]).toEqual({ phase: 'images', done: 0, total: 1 })
    expect(steps.at(-1)).toEqual({ phase: 'cards', done: 2, total: 2 })

    const other = app('other')
    const insert = other.store.insertCard.bind(other.store)
    let calls = 0
    other.store.insertCard = (...args) => {
      if (++calls === 2) throw new Error('disk full')
      return insert(...args)
    }
    const before = other.service.decks()
    await expect(other.service.importDeckFile(other.media, file, NONE)).rejects.toThrow('disk full')
    expect(other.service.decks()).toEqual(before)
    other.store.close()
  })
})

describe('reading deck files', () => {
  const zip = (manifest: object, deck: object): Uint8Array =>
    zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest)), 'deck.json': strToU8(JSON.stringify(deck)) })
  const manifest = { format: 'brainspace-deck', version: 1, compatible: 1, name: 'X' }

  it('refuses other files and files that need a newer BrainSpace', () => {
    expect(() => readDeckFile(new Uint8Array([1, 2, 3]))).toThrow('not a BrainSpace deck file')
    expect(() => readDeckFile(zip({ format: 'other' }, {}))).toThrow('not a BrainSpace deck file')
    expect(() => readDeckFile(zip({ ...manifest, version: 7, compatible: 5 }, { decks: [], cards: [] }))).toThrow('newer version')
  })

  it('reads what it knows of a newer file and names what it skips', async () => {
    const { file, skipped } = readDeckFile(
      zip(
        { ...manifest, version: 3, compatible: 1, rating: 5 },
        {
          decks: [{ uid: 'd1', parent: null, name: 'Top', color: 'red' }],
          cards: [{ uid: 'c1', deck: 'd1', front: 'Q', back: 'A', tags: '', audio: 'x.mp3' }],
          notes: []
        }
      )
    )
    expect(skipped).toEqual(['card.audio', 'deck.color', 'deck.json.notes', 'manifest.rating'])
    expect(file.cards).toEqual([{ uid: 'c1', deck: 'd1', front: 'Q', back: 'A', tags: '' }])
    const r = await receiver.service.importDeckFile(receiver.media, file, NONE)
    expect(r.added).toBe(1)
  })

  it('puts decks whose parent is missing or loops below the top deck, and cards without a deck into it', () => {
    const { file } = readDeckFile(
      zip(manifest, {
        decks: [
          { uid: 'b', parent: 'a', name: 'B' },
          { uid: 'a', parent: null, name: 'A' },
          { uid: 'c', parent: 'gone', name: 'C' },
          { uid: 'x', parent: 'y', name: 'X' },
          { uid: 'y', parent: 'x', name: 'Y' }
        ],
        cards: [{ uid: 'c1', deck: 'nowhere', front: 'Q', back: 'A' }]
      })
    )
    expect(file.decks.map((d) => [d.uid, d.parent])).toEqual([['a', null], ['b', 'a'], ['c', 'a'], ['x', 'a'], ['y', 'a']])
    expect(file.cards[0].deck).toBe('a')
  })

  it('leaves out decks whose uid could name a path', () => {
    const { file } = readDeckFile(
      zip(manifest, {
        decks: [
          { uid: '/../../../tmp/pwn', parent: null, name: 'Evil' },
          { uid: 'fine', parent: null, name: 'Fine' }
        ],
        cards: [{ uid: 'c1', deck: '/../../../tmp/pwn', front: 'Q', back: 'A' }]
      })
    )
    expect(file.decks.map((d) => d.uid)).toEqual(['fine'])
    expect(file.cards[0].deck).toBe('fine')
  })

  it('imports a file of every format version', async () => {
    const files = readdirSync(FIXTURES).filter((f) => f.endsWith('.bsdeck'))
    expect(files.length).toBeGreaterThan(0)
    for (const name of files) {
      const { file } = readDeckFile(readFileSync(join(FIXTURES, name)))
      const r = await receiver.service.importDeckFile(receiver.media, file, { ...NONE, progress: true })
      expect(r.added, name).toBe(file.cards.length)
      expect(r.decksAdded, name).toBe(file.decks.length)
    }
  })
})
