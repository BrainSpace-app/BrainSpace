import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import type { ActivityEntry } from '../../shared/spaceActivity'
import { SyncEngine, unwrapUpdate } from '../engine'
import { contents, remove, rename, text, tree } from './libraryHarness'
import { addDeck, decksOf, PeopleBench, placeDeck, type PersonDevice } from './spacesHarness'

const SEEDS = Number(process.env.SPACE_SEEDS ?? 12)
const FROM = Number(process.env.SPACE_FROM ?? 1)
const STEPS = Number(process.env.SPACE_STEPS ?? 60)

function random(seed: number): () => number {
  let a = seed * 2654435761
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

class Play {
  readonly people = new PeopleBench()
  readonly ada = this.people.person('ada')
  readonly bob = this.people.person('bob')
  readonly mate: PersonDevice
  readonly laptop: PersonDevice
  readonly eve = this.people.person('eve')
  readonly all: PersonDevice[]
  readonly writers: PersonDevice[]
  readonly kept: { d: PersonDevice; words: string[] }[] = []
  readonly written = new Set<string>()
  readonly cards = new Set<string>()
  readonly taken = new Set<string>()
  readonly history: string[] = []
  private readonly next: () => number
  private count = 0
  doc = ''

  constructor(seed: number, withActivity = true) {
    this.next = random(seed)
    this.mate = seed % 2 ? this.ada : this.bob
    this.laptop = this.people.person(this.mate.user, 'laptop')
    this.all = [this.ada, this.laptop, this.bob, this.eve]
    this.writers = [this.ada, this.laptop, this.bob]
    if (!withActivity) for (const { engine } of this.all) Object.defineProperty(engine, 'isQuiet', { get: () => true, set: () => {} })
  }

  private pick<T>(from: readonly T[]): T | undefined {
    return from[Math.floor(this.next() * from.length)]
  }

  spaceOf(d: PersonDevice): string | null {
    const path = d.engine.sharedSpaces.mounts().find((mount) => mount.doc === this.doc)?.path
    return path !== undefined && existsSync(join(d.root, path)) ? path : null
  }

  private inside(d: PersonDevice, kind: 'note' | 'folder', secret = false): string[] {
    const space = this.spaceOf(d)
    if (space === null) return []
    return tree(d).filter((path) => {
      const at = path.startsWith(`${space}/`) ? path.slice(space.length + 1) : ''
      return at !== '' && at !== 'Private/' && at.startsWith('Private/') === secret && path.endsWith('/') === (kind === 'folder') && !at.includes('Secret')
    })
  }

  private word(): string {
    const word = `T${++this.count};`
    this.written.add(word)
    return word
  }

  private folderFor(d: PersonDevice): string {
    return this.pick([`${this.spaceOf(d)!}/`, ...this.inside(d, 'folder')])!
  }

  async start(): Promise<void> {
    this.people.bench.put(this.ada, 'Algebra/Start.md', `${this.word()}\n`)
    this.people.bench.put(this.ada, 'Algebra/Private/Secret0.md', 'Secret text\n')
    this.ada.service.setSetting('spaces', { Algebra: { color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'All', collapsed: false, modules: [] }] } })
    addDeck(this.ada, 'Deck0', 'Algebra', [this.card(this.ada, 'Algebra')])
    await this.people.settle(this.ada)
    this.doc = await this.people.share(this.ada, 'Algebra')
    await this.people.sync(this.bob, this.eve)
    await this.people.join(this.bob, this.doc, 'Algebra')
    await this.people.join(this.eve, this.doc, 'Algebra', 'read')
    await this.people.settle(this.mate, this.laptop)
  }

  private isShared(d: PersonDevice, folder: string): boolean {
    const space = this.spaceOf(d)
    return space !== null && `${folder}/`.startsWith(`${space}/`) && !`${folder}/`.startsWith(`${space}/Private/`)
  }

  private folderOf(d: PersonDevice, deck: number): string {
    return ((d.service.settings().deckFolders ?? {}) as Record<string, string>)[String(deck)] ?? ''
  }

  private card(d: PersonDevice, folder: string): string {
    const card = `C${++this.count};`
    this.cards.add(card)
    if (!this.isShared(d, folder)) this.taken.add(card)
    return card
  }

  private async comeAndGo(d: PersonDevice, note: (what: string) => void): Promise<void> {
    const members = this.people.server.members.get(this.doc)!
    if (!members.has(d.user)) {
      note('join again')
      await this.people.join(d, this.doc, 'Algebra', d === this.eve ? 'read' : 'write')
    } else if (this.next() < 0.5) {
      note('is removed')
      members.delete(d.user)
    } else if (this.spaceOf(d) !== null) {
      note('leave')
      members.delete(d.user)
      const { path } = await d.engine.sharedSpaces.unmount(this.doc)
      const files = Object.entries(contents(d)).filter(([at]) => path !== null && at.startsWith(`${path}/`))
      this.kept.push({ d, words: files.flatMap(([, content]) => content.match(/T\d+;/g) ?? []) })
    }
  }

  async joinAll(): Promise<void> {
    await this.people.settle(...this.all)
    for (const d of [this.bob, this.eve]) {
      const role = d === this.eve ? 'read' : 'write'
      if (this.spaceOf(d) === null) await this.people.join(d, this.doc, 'Algebra', role)
      else this.people.server.members.get(this.doc)!.set(d.user, role)
      await this.people.settle(...this.all)
    }
  }

  async step(): Promise<void> {
    this.people.bench.now += 7 * 60_000
    const d = this.pick(this.all)!
    const roll = Math.floor(this.next() * 21)
    const note = (what: string): void => void this.history.push(`${d.name}: ${what}`)
    const put = (path: string, content: string): void => this.people.bench.saveAsNewFile(d, path, content)
    const space = this.spaceOf(d)
    if (roll === 20) return d.user === 'ada' ? undefined : this.comeAndGo(d, note)
    if (roll < 6 || space === null) {
      note('sync')
      return this.people.sync(d)
    }
    if (roll === 6) {
      note('secret')
      put(`${space}/Private/Secret${++this.count}.md`, 'Secret text\n')
      addDeck(d, `Secret deck ${this.count}`, `${space}/Private`, ['Secret card'])
      const pages = d.service.settings().spaces as Record<string, { groups: { modules: object[] }[] }>
      if (d !== this.eve && pages?.[space]) {
        const page = structuredClone(pages[space])
        page.groups[0]?.modules.push({ kind: 'note', path: `${space}/Private/Secret${this.count}.md`, id: `auto:note:${space}/Private/Secret${this.count}.md`, w: 2, collapsed: false })
        d.service.setSetting('spaces', { ...pages, [space]: page })
      }
      return
    }
    if (roll === 7) {
      const to = this.pick(['Algebra', 'Maths', 'School/Algebra', 'Old/Maths'])!
      if (existsSync(join(d.root, to)) || to.startsWith(`${space}/`)) return
      note(`move the space to ${to}`)
      rename(d, space, to)
      if (this.next() < 0.5) d.library.relocate(space, to)
      return
    }
    if (!this.writers.includes(d)) return
    const file = this.pick(this.inside(d, 'note'))
    if (roll < 10 && file) {
      const old = text(d, file)
      note(`edit ${file}`)
      return put(file, this.next() < 0.5 ? `${old}${this.word()}\n` : `${this.word()}\n${old}`)
    }
    if (roll < 12) {
      const path = `${this.folderFor(d)}${this.pick(['A', 'B', 'b', 'C'])}.md`
      if (existsSync(join(d.root, path))) return
      note(`new ${path}`)
      return put(path, `${this.word()}\n`)
    }
    if (roll === 12) {
      const path = `${this.folderFor(d)}${this.pick(['F', 'G', 'H'])}/N${++this.count}.md`
      note(`new folder ${path}`)
      return put(path, `${this.word()}\n`)
    }
    if (roll < 15) {
      const from = this.pick([...this.inside(d, 'note'), ...this.inside(d, 'folder').map((path) => path.slice(0, -1))])
      const into = this.folderFor(d)
      if (!from || into.startsWith(`${from}/`)) return
      const to = `${into}${this.pick(['A', 'B', 'X', 'Y'])}${from.endsWith('.md') ? '.md' : ''}`
      if (existsSync(join(d.root, to))) return
      note(`move ${from} to ${to}`)
      return rename(d, from, to)
    }
    if (roll === 15 && file) {
      note(`delete ${file}`)
      for (const word of text(d, file).match(/T\d+;/g) ?? []) this.written.delete(word)
      return remove(d, file)
    }
    if (roll === 16) {
      const hidden = this.pick(this.inside(d, 'note', true))
      const from = this.next() < 0.5 && hidden ? hidden : file
      if (!from) return
      const to = from === hidden ? `${space}/Out${++this.count}.md` : `${space}/Private/In${++this.count}.md`
      if (from !== hidden && !existsSync(join(d.root, `${space}/Private`))) return
      note(`move ${from} to ${to}`)
      return rename(d, from, to)
    }
    const decks = d.store.listDecks().filter((deck) => /^Deck/.test(deck.name))
    const deck = this.pick(decks)
    if (roll === 17) {
      note('new deck')
      const name = `Deck${++this.count}`
      const folder = this.folderFor(d).slice(0, -1)
      addDeck(d, name, folder, [this.card(d, folder)])
    } else if (roll === 18 && deck) {
      note(`card into ${deck.name}`)
      d.service.addCard({ deckId: deck.id, front: this.card(d, this.folderOf(d, deck.id)), back: 'x', tags: '' })
    } else if (deck) {
      const to = this.next() < 0.3 && existsSync(join(d.root, `${space}/Private`)) ? `${space}/Private` : this.folderFor(d).slice(0, -1)
      note(`deck ${deck.name} to ${to}`)
      if (!this.isShared(d, to)) for (const card of d.service.searchCards('', deck.id, 1000)) this.taken.add(card.front)
      placeDeck(d, deck.id, to)
    }
  }

  activity(): Record<string, unknown> {
    const read = new Y.Doc()
    for (const data of this.people.server.updates.get(this.doc) ?? []) Y.applyUpdate(read, unwrapUpdate(data).update)
    return read.getMap('activity').toJSON()
  }

  async entries(d: PersonDevice): Promise<Omit<ActivityEntry, 'me' | 'isNew' | 'path' | 'deckId' | 'name' | 'from'>[]> {
    const mount = d.engine.sharedSpaces.mounts().find((one) => one.doc === this.doc)!
    const { entries } = (await d.engine.spaceActivity())!.list({ ...mount, events: [], members: [] }, { limit: 500 })
    return entries.map(({ id, at, by, action, kind, count }) => ({ id, at, by, action, kind, count }))
  }

  sharedText(): string {
    const read = new Y.Doc()
    let raw = ''
    for (const data of this.people.server.updates.get(this.doc) ?? []) {
      const { update } = unwrapUpdate(data)
      Y.applyUpdate(read, update)
      raw += Buffer.from(update).toString('latin1')
    }
    return raw + JSON.stringify([...read.share.keys()].map((name) => read.getMap(name).toJSON()))
  }

  shared(d: PersonDevice): Record<string, string> {
    const space = this.spaceOf(d)!
    return Object.fromEntries(
      Object.entries(contents(d)).flatMap(([path, content]) => {
        const at = path.startsWith(`${space}/`) ? path.slice(space.length + 1) : ''
        return at === '' || at.startsWith('Private/') ? [] : [[at, content]]
      })
    )
  }

  everywhere(): string {
    const read = (folder: string): string =>
      readdirSync(folder).map((name) => {
        const path = join(folder, name)
        return statSync(path).isDirectory() ? read(path) : name.endsWith('.db') ? '' : readFileSync(path, 'utf8')
      }).join('\n')
    return read(this.people.bench.dir)
  }
}

function repeatable(seed: number): void {
  const next = random(seed + 0.5)
  vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
    const hex = Array.from({ length: 32 }, () => Math.floor(next() * 16).toString(16)).join('')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
  })
}

function repeatableWinners(seed: number): void {
  const next = random(seed + 0.25)
  const engine = SyncEngine.prototype as unknown as { attach: (this: SyncEngine, loaded: { doc: Y.Doc }) => void }
  const attach = engine.attach
  vi.spyOn(engine, 'attach').mockImplementation(function (this: SyncEngine, loaded) {
    loaded.doc.clientID = Math.floor(next() * 2 ** 32)
    attach.call(this, loaded)
  })
}

function repeatableUids(seed: number): void {
  const next = random(seed + 0.75)
  const connection = Database.prototype as { pragma: (this: Database.Database, source: string, options?: Database.PragmaOptions) => unknown }
  const { pragma } = connection
  vi.spyOn(connection, 'pragma').mockImplementation(function (this: Database.Database, source, options) {
    if (source.startsWith('journal_mode')) {
      this.function('randomblob', (size) => Buffer.from(Array.from({ length: Number(size) }, () => Math.floor(next() * 256))))
      this.function('random', () => Math.floor(next() * 2 ** 32))
    }
    return pragma.call(this, source, options)
  })
}

const outcome = (play: Play): object => play.all.map((d) => [contents(d), decksOf(d), d.service.settings().spaces])

describe('several people in one space, at random', () => {
  afterEach(() => vi.restoreAllMocks())

  for (let seed = FROM; seed < FROM + SEEDS; seed++) {
    it(`converges, loses nothing and shares nothing private (${seed})`, async () => {
      repeatable(seed)
      const play = new Play(seed)
      try {
        await play.start()
        for (let i = 0; i < STEPS; i++) await play.step()
        await play.joinAll()
        const now = play.shared(play.ada)
        const about = play.history.join('\n')
        for (const d of [play.laptop, play.bob, play.eve]) expect(play.shared(d), `${d.name}\n${about}`).toEqual(now)
        expect(contents(play.laptop), about).toEqual(contents(play.mate))
        const all = play.everywhere()
        for (const word of play.written) expect(all.includes(word), `${word} is gone\n${about}`).toBe(true)
        const decks = JSON.stringify(play.all.map(decksOf))
        for (const card of play.cards) expect(decks.includes(card), `${card} is gone\n${about}`).toBe(true)
        const plain = (d: PersonDevice): string[] => Object.entries(decksOf(d)).map(([path, cards]) => `${path.replace(/ \(\d+\)$/, '')} ${cards.join(' ')}`).sort()
        expect(plain(play.laptop), about).toEqual(plain(play.mate))
        for (const { d, words } of play.kept) {
          const own = JSON.stringify(contents(d))
          for (const word of words) if (play.written.has(word)) expect(own.includes(word), `${word}, kept by ${d.name}, is gone\n${about}`).toBe(true)
        }
        const sharedDecks = (d: PersonDevice): string[] => Object.entries(decksOf(d)).filter(([path]) => path.startsWith(`${play.spaceOf(d)}/`) && !path.includes('/Private/')).map(([path, cards]) => `${path.split('/').at(-1)!.replace(/ \(\d+\)$/, '')} ${cards.join(' ')}`).sort()
        for (const d of [play.bob, play.eve]) expect(sharedDecks(d), `${d.name}\n${about}`).toEqual(sharedDecks(play.ada))
        const [visible, sent] = [sharedDecks(play.ada).join(), play.sharedText()]
        for (const card of play.cards) if (sent.includes(card) && !play.taken.has(card)) expect(visible.includes(card), `${card} is not shared any more\n${about}`).toBe(true)
        expect(play.sharedText()).not.toContain('Secret')
        const activity = Object.values(play.activity()) as { n: string; f?: string; b: string }[]
        expect(activity.length, about).toBeLessThanOrEqual(500)
        for (const { n, f = '', b } of activity) {
          expect(`${n}\n${f}`, about).not.toMatch(/Secret|Private|^In\d/m)
          expect(['ada', 'bob'], about).toContain(b)
        }
        const seen = await play.entries(play.ada)
        expect(seen, about).toHaveLength(activity.length)
        for (const d of [play.laptop, play.bob, play.eve]) expect(await play.entries(d), about).toEqual(seen)
        expect(play.all.flatMap((d) => d.engine.skipped())).toEqual([])
      } finally {
        play.people.close()
      }
    }, 60_000)
  }

  for (let seed = FROM; seed < FROM + SEEDS; seed += 3) {
    it(`changes nothing but the activity itself (${seed})`, async () => {
      const outcomes: object[] = []
      for (const withActivity of [true, false]) {
        vi.restoreAllMocks()
        repeatable(seed)
        repeatableWinners(seed)
        repeatableUids(seed)
        const play = new Play(seed, withActivity)
        try {
          await play.start()
          for (let i = 0; i < STEPS; i++) await play.step()
          await play.joinAll()
          expect(Object.keys(play.activity()).length > 0).toBe(withActivity)
          outcomes.push(outcome(play))
        } finally {
          play.people.close()
        }
      }
      expect(outcomes[0]).toEqual(outcomes[1])
    }, 120_000)
  }
})
