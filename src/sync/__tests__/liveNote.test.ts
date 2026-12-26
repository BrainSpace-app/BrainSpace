import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import type { TextChange } from '../../shared/liveNotes'
import { fingerprintOf, JOINED, LiveNote, readLiveMessage, type LiveMessage } from '../liveNote'
import { Tree } from '../libraryTree'

const UID = 'note-1'

function random(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 2 ** 32
  }
}

function sharedDoc(text: string): Y.Doc {
  const doc = new Y.Doc()
  new Tree(doc).add(UID, 'note', '', 'Week 1.md', { text })
  return doc
}

const copyOf = (doc: Y.Doc): Y.Doc => {
  const copy = new Y.Doc()
  Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc))
  return copy
}

const textOf = (doc: Y.Doc): string => new Tree(doc).nodes.get(UID)!.text!.toJSON()
const applied = (text: string, changes: readonly TextChange[]): string => [...changes].reverse().reduce((now, { from, to, insert }) => now.slice(0, from) + insert + now.slice(to), text)

class Person {
  readonly note: LiveNote
  shown: string
  version = JOINED

  constructor(readonly name: string, readonly shared: Y.Doc, now: () => number, shown = textOf(shared), synced: string | null = textOf(shared), readonly mayWrite = true) {
    this.note = LiveNote.open(UID, { state: Y.encodeStateAsUpdate(shared), synced }, now)!
    this.shown = shown
    expect(this.note.join('view', { shown, base: shown, onDisk: shown, synced }, mayWrite)).toBe(true)
    this.look()
  }

  look(changes: TextChange[] = []): void {
    const answer = this.note.step('view', { version: this.version, changes, selection: { anchor: 0, head: 1 } }, this.mayWrite)!
    if (answer.accepted) this.shown = applied(this.shown, changes)
    for (const missed of answer.changes) this.shown = applied(this.shown, missed)
    this.version = answer.version
  }

  type(from: number, to: number, insert: string): void {
    this.look()
    this.look([{ from, to, insert }])
  }
}

function exchangeAll(people: Person[], isLost: () => boolean = () => false): void {
  for (let busy = true; busy; ) {
    busy = false
    for (const from of people) {
      const message = from.note.next(from.mayWrite)
      if (!message) continue
      busy = true
      const sent = readLiveMessage(JSON.parse(JSON.stringify(message)))!
      expect(JSON.stringify(sent).length).toBeLessThan(3900)
      for (const to of people) if (to !== from && !isLost()) to.note.receive(from.name, sent, from.mayWrite)
    }
  }
}

describe('a note several people write in at the same time', () => {
  it('shows what the others type and where they are', () => {
    const now = (): number => 0
    const doc = sharedDoc('one\ntwo\n')
    const [ada, bob] = [new Person('ada', copyOf(doc), now), new Person('bob', copyOf(doc), now)]
    exchangeAll([ada, bob])
    ada.type(3, 3, ' and a half')
    bob.type(7, 8, '!\n')
    exchangeAll([ada, bob])
    ada.look()
    bob.look()
    expect(ada.shown).toBe('one and a half\ntwo!\n')
    expect(bob.shown).toBe(ada.shown)
    expect(ada.note.cursors()).toEqual([{ id: `bob/${bob.note.id}`, name: 'bob', anchor: 0, head: 1 }])
  })

  it('takes typing that was not synced yet along, once', () => {
    const doc = sharedDoc('one\n')
    const ada = new Person('ada', copyOf(doc), () => 0, 'one\nfrom ada\n', 'one\n')
    const bob = new Person('bob', copyOf(doc), () => 0)
    exchangeAll([ada, bob])
    bob.look()
    expect(bob.shown).toBe('one\nfrom ada\n')
    ada.note.exchange(ada.shared, true)
    expect(textOf(ada.shared)).toBe('one\nfrom ada\n')
  })

  it('never puts text in twice when the sync brings the same changes', () => {
    const doc = sharedDoc('one\n')
    const people = ['ada', 'bob', 'eve'].map((name) => new Person(name, copyOf(doc), () => 0))
    const [ada, bob] = people
    exchangeAll(people)
    ada.type(0, 0, 'A')
    exchangeAll(people)
    bob.type(1, 1, 'B')
    exchangeAll(people)
    for (const one of people) one.note.exchange(one.shared, true)
    for (const one of people) for (const other of people) Y.applyUpdate(one.shared, Y.encodeStateAsUpdate(other.shared))
    for (const one of people) one.note.exchange(one.shared, true)
    for (const one of people) one.look()
    expect(people.map((one) => [one.shown, textOf(one.shared)])).toEqual(people.map(() => ['ABone\n', 'ABone\n']))
  })

  it('takes nothing from someone who may only read, and lets them follow', () => {
    const doc = sharedDoc('one\n')
    const ada = new Person('ada', copyOf(doc), () => 0)
    const bob = new Person('bob', copyOf(doc), () => 0, 'one\n', 'one\n', false)
    exchangeAll([ada, bob])
    const forger = new Person('eve', copyOf(doc), () => 0)
    ada.note.askForCheck()
    exchangeAll([ada, forger])
    forger.type(0, 0, 'forged ')
    const message = forger.note.next(true)!
    expect(message.u).toBeDefined()
    ada.note.receive('bob', message, false)
    ada.type(0, 0, 'real ')
    bob.look([{ from: 0, to: 0, insert: 'x' }])
    exchangeAll([ada, bob])
    bob.look()
    expect([ada.shown, bob.shown]).toEqual(['real one\n', 'real one\n'])
    bob.note.exchange(bob.shared, false)
    expect(textOf(bob.shared)).toBe('one\n')
  })

  it('ends when a message changes anything but the text, and keeps it out of the space', () => {
    const doc = sharedDoc('one\n')
    const ada = new Person('ada', copyOf(doc), () => 0)
    const evil = copyOf(doc)
    let update = new Uint8Array()
    evil.on('update', (made: Uint8Array) => (update = made as Uint8Array<ArrayBuffer>))
    evil.getMap('decks').set('x', new Y.Map())
    ada.note.receive('bob', { i: 'z', u: Buffer.from(update).toString('base64') }, true)
    expect(ada.note.isOver).toBe(true)
    ada.note.exchange(ada.shared, true)
    expect(ada.shared.getMap('decks').size).toBe(0)
  })

  it('survives nonsense', () => {
    const ada = new Person('ada', sharedDoc('one\n'), () => 0)
    for (const bad of [null, 1, 'x', {}, { i: '' }, { i: 'x'.repeat(30) }]) expect(readLiveMessage(bad)).toBeNull()
    const odd = [{ i: 'a', u: '%%%' }, { i: 'a', u: 'AAEC/w==' }, { i: 'a', c: ['AA==', '%'] }, { i: 'a', p: ['x', 3, 2], u: 'AA==' }, { i: 'a', s: [[1, -1]] }, { i: 'a', s: [[5, 7]], h: 'z' }]
    for (const message of odd) ada.note.receive('bob', readLiveMessage(message)!, true)
    ada.look()
    expect([ada.shown, ada.note.isOver, ada.note.cursors()]).toEqual(['one\n', false, []])
  })

  it('refuses changes that do not fit, and ends for a view that fell behind', () => {
    const ada = new Person('ada', sharedDoc('one\n'), () => 0)
    ada.look([{ from: 3, to: 99, insert: 'x' }])
    ada.look([{ from: 3, to: 2, insert: 'x' }])
    expect(ada.shown).toBe('one\n')
    expect(ada.note.step('view', { version: 7, changes: [], selection: null }, true)).toBeNull()
    expect(ada.note.step('other', { version: 0, changes: [], selection: null }, true)).toBeNull()
  })

  it('is not live for a note with Windows line ends, which the editor would rewrite', () => {
    expect(LiveNote.open(UID, { state: Y.encodeStateAsUpdate(sharedDoc('a\r\nb')), synced: null }, () => 0)).toBeNull()
  })

  it('sends a long paste in parts, and leaves a very long one to the sync', () => {
    const doc = sharedDoc('')
    const [ada, bob] = [new Person('ada', copyOf(doc), () => 0), new Person('bob', copyOf(doc), () => 0)]
    exchangeAll([ada, bob])
    ada.type(0, 0, 'ä1'.repeat(4000))
    exchangeAll([ada, bob])
    bob.look()
    expect(bob.shown).toBe(ada.shown)
    ada.type(0, 0, 'b'.repeat(100_000))
    const sent: LiveMessage[] = []
    for (let message = ada.note.next(true); message; message = ada.note.next(true)) sent.push(message)
    expect(sent.some(({ u }) => u !== undefined)).toBe(false)
  })

  it.each(Array.from({ length: 40 }, (_, seed) => seed))('brings everyone to the same text though messages get lost (%i)', (seed) => {
    const next = random(seed + 1)
    let time = 0
    const doc = sharedDoc('# Rings\n\nA ring is a set.\n')
    const people = ['ada', 'bob', 'eve'].map((name) => new Person(name, copyOf(doc), () => time))
    const pick = (): Person => people[Math.floor(next() * people.length)]
    for (let round = 0; round < 60; round++) {
      time += 700
      const one = pick()
      one.look()
      const from = Math.floor(next() * (one.shown.length + 1))
      const to = Math.min(one.shown.length, from + (next() < 0.4 ? Math.floor(next() * 6) : 0))
      one.look([{ from, to, insert: next() < 0.7 ? `${seed}${round}\n`.slice(0, 1 + Math.floor(next() * 4)) : '' }])
      if (next() < 0.5) exchangeAll(people, () => next() < 0.3)
      if (next() < 0.15) {
        const synced = pick()
        synced.note.exchange(synced.shared, true)
        const other = pick()
        Y.applyUpdate(other.shared, Y.encodeStateAsUpdate(synced.shared))
        other.note.exchange(other.shared, true)
      }
    }
    for (let round = 0; round < 6; round++) {
      time += 10_000
      for (const one of people) one.note.askForCheck()
      exchangeAll(people)
    }
    for (const one of people) one.look()
    expect(new Set(people.map((one) => one.shown)).size).toBe(1)
    for (const one of people) expect(one.shown).toBe(one.note.content())
    for (const one of people) one.note.exchange(one.shared, true)
    expect(new Set(people.map((one) => fingerprintOf(textOf(one.shared)))).size).toBe(1)
  })
})

describe('joining with an editor or a file that is not up to date', () => {
  const open = (synced: string): LiveNote => LiveNote.open(UID, { state: Y.encodeStateAsUpdate(sharedDoc(synced)), synced }, () => 0)!

  it('keeps an edit saved on this device that the editor has not read yet', () => {
    const note = open('one\ntwo\n')
    expect(note.join('view', { shown: 'one\ntwo\n', base: 'one\ntwo\n', onDisk: 'one\ntwo\nthree\n', synced: 'one\ntwo\n' }, true)).toBe(true)
    expect(note.content()).toBe('one\ntwo\nthree\n')
  })

  it('keeps an edit of another member that arrived after the editor read the file', () => {
    const note = open('one\ntwo\ntheirs\n')
    expect(note.join('view', { shown: 'mine\none\ntwo\n', base: 'one\ntwo\n', onDisk: 'one\ntwo\ntheirs\n', synced: 'one\ntwo\ntheirs\n' }, true)).toBe(true)
    expect(note.content()).toBe('mine\none\ntwo\ntheirs\n')
  })

  it('does not join when the file and the copy cannot be merged', () => {
    const note = open('copy\n')
    expect(note.join('view', { shown: 'copy\n', base: 'copy\n', onDisk: 'disk\n', synced: 'before\n' }, true)).toBe(false)
    expect(note.holds('disk\n')).toBe(false)
  })
})
