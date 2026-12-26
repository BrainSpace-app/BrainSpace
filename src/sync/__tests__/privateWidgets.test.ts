import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { readSpaces, withPrivate, type Space, type SpaceGroup, type SpaceModule } from '../../shared/spaces'
import { unwrapUpdate } from '../engine'
import { sha256 } from '../transport'
import { rename, text } from './libraryHarness'
import { addDeck, PeopleBench, placeDeck, spacesOf, type PersonDevice } from './spacesHarness'

const ADA = 'Uni/Algebra'
const BOB = 'Algebra'
const SECRET = 'MARKERsecret'

let people: PeopleBench
let ada: PersonDevice
let bob: PersonDevice

beforeEach(() => {
  people = new PeopleBench()
  ada = people.person('ada')
  bob = people.person('bob')
})
afterEach(() => people.close())

const textWidget = (id: string, html: string, isPrivate = false): SpaceModule => ({ kind: 'text', html, id, w: 2, collapsed: false, ...(isPrivate && { private: true }) })
const group = (id: string, modules: SpaceModule[], isPrivate = false, title = id): SpaceGroup => ({ id, title, collapsed: false, ...(isPrivate && { private: true }), modules })

const pageOf = (d: PersonDevice, path: string): Space => readSpaces(d.service.settings().spaces)[path]
const layout = (d: PersonDevice, path: string): string[] => (pageOf(d, path)?.groups ?? []).map((one) => `${one.private ? '*' : ''}${one.id}: ${one.modules.map((m) => `${m.private ? '*' : ''}${m.id}`).join(' ')}`.trimEnd())
const setGroups = (d: PersonDevice, path: string, groups: SpaceGroup[]): void =>
  d.service.setSetting('spaces', { ...(d.service.settings().spaces as object), [path]: { ...(pageOf(d, path) ?? { color: 'sky', pattern: 'dots' }), groups } })
const change = (d: PersonDevice, path: string, update: (groups: SpaceGroup[]) => SpaceGroup[]): void => setGroups(d, path, update(pageOf(d, path).groups))
const changeWidget = (d: PersonDevice, path: string, id: string, update: (module: SpaceModule) => SpaceModule): void =>
  change(d, path, (groups) => groups.map((one) => ({ ...one, modules: one.modules.map((m) => (m.id === id ? update(m) : m)) })))
const markWidget = (d: PersonDevice, path: string, id: string, isPrivate: boolean): void => changeWidget(d, path, id, (m) => withPrivate(m, isPrivate))
const markGroup = (d: PersonDevice, path: string, id: string, isPrivate: boolean): void => change(d, path, (groups) => groups.map((one) => (one.id === id ? withPrivate(one, isPrivate) : one)))
const write = (d: PersonDevice, path: string, id: string, html: string): void => changeWidget(d, path, id, (m) => ({ ...m, html }) as SpaceModule)
const htmlOf = (d: PersonDevice, path: string, id: string): unknown => pageOf(d, path).groups.flatMap((one) => one.modules).flatMap((m) => (m.id === id && m.kind === 'text' ? [m.html] : []))[0]

function sharedDoc(doc: string): { bytes: string; now: string } {
  const read = new Y.Doc()
  let bytes = ''
  for (const data of people.server.updates.get(doc) ?? []) {
    const { update } = unwrapUpdate(data)
    Y.applyUpdate(read, update)
    bytes += Buffer.from(update).toString('utf8')
  }
  bytes += Buffer.from(Y.encodeStateAsUpdate(read)).toString('utf8')
  return { bytes, now: JSON.stringify([...read.share.keys()].map((name) => read.getMap(name).toJSON())) }
}

async function joined(groups: SpaceGroup[], role: 'write' | 'read' = 'write'): Promise<string> {
  people.bench.put(ada, `${ADA}/Groups.md`, '# Groups\n')
  setGroups(ada, ADA, groups)
  await people.sync(ada)
  const doc = await people.share(ada, ADA)
  await people.sync(bob)
  await people.join(bob, doc, BOB, role)
  await people.settle(bob, ada)
  return doc
}

const open = (): SpaceGroup[] => [group('g', [textWidget('a', 'one'), textWidget('b', 'two'), textWidget('c', 'three')])]

describe('what was private from the start', () => {
  it('never gets into the shared document when an existing space is shared', async () => {
    ada.media.set(`${SECRET}.png`, new Uint8Array([4, 2]))
    const doc = await joined([
      group('g', [textWidget('a', 'one'), textWidget(`${SECRET}-id`, `<p>${SECRET}</p>`, true), { kind: 'image', image: `${SECRET}.png`, size: 'medium', id: 'i', w: 2, collapsed: false, private: true }]),
      group(`${SECRET}-group`, [textWidget('x', `${SECRET} in a group`), { kind: 'todo', title: SECRET, items: [{ id: 't', text: SECRET, done: false }], id: 'y', w: 1, collapsed: false }], true, SECRET)
    ])
    expect(layout(bob, BOB)).toEqual(['g: a'])
    expect(layout(ada, ADA)).toEqual([`g: a *${SECRET}-id *i`, `*${SECRET}-group: x y`])
    expect(sharedDoc(doc).bytes).not.toContain(SECRET)
    const hash = await sha256(new Uint8Array([4, 2]))
    expect([...people.server.media.keys()].filter((key) => key.endsWith(hash))).toEqual([`ada/user/${hash}`])
    expect(bob.media.size).toBe(0)
  })

  it('never gets into it when it is added, typed and moved later', async () => {
    const doc = await joined(open())
    change(ada, ADA, ([first]) => [{ ...first, modules: [first.modules[0], textWidget('p', '', true), ...first.modules.slice(1)] }, group('mine', [], true, SECRET)])
    await people.settle(ada, bob)
    write(ada, ADA, 'p', SECRET)
    await people.settle(ada, bob)
    change(ada, ADA, ([first, mine]) => [first, { ...mine, modules: [textWidget('q', `${SECRET} two`)] }])
    await people.settle(ada, bob)
    expect(layout(ada, ADA)).toEqual(['g: a *p b c', '*mine: q'])
    expect(layout(bob, BOB)).toEqual(['g: a b c'])
    expect(sharedDoc(doc).bytes).not.toContain(SECRET)
    expect(sharedDoc(doc).bytes).not.toContain('"q"')
  })

  it('says nothing about it in the activity', async () => {
    const doc = await joined(open())
    const before = sharedDoc(doc).now
    change(ada, ADA, (groups) => [...groups, group('mine', [textWidget('q', SECRET)], true, SECRET)])
    markWidget(ada, ADA, 'none', true)
    await people.settle(ada, bob)
    expect(sharedDoc(doc).now).toBe(before)
  })
})

describe('the own other devices', () => {
  it('get the private parts at their place, and changes both ways', async () => {
    const doc = await joined(open())
    change(ada, ADA, ([first]) => [group('top', [textWidget('t', SECRET)], true, 'Mine'), { ...first, modules: [first.modules[0], textWidget('p', SECRET, true), ...first.modules.slice(1)] }])
    await people.settle(ada, bob)
    const laptop = people.person('ada', 'laptop')
    await people.settle(laptop, ada, bob)
    expect(layout(laptop, ADA)).toEqual(['*top: t', 'g: a *p b c'])
    expect(htmlOf(laptop, ADA, 'p')).toBe(SECRET)
    write(laptop, ADA, 'p', `${SECRET} changed`)
    await people.settle(laptop, ada, bob)
    expect(htmlOf(ada, ADA, 'p')).toBe(`${SECRET} changed`)
    change(laptop, ADA, ([top, first]) => [top, { ...first, modules: first.modules.filter((m) => m.id !== 'p') }])
    await people.settle(laptop, ada, bob)
    expect(layout(ada, ADA)).toEqual(['*top: t', 'g: a b c'])
    expect(sharedDoc(doc).bytes).not.toContain(SECRET)
  })

  it('take over that something became private, also with own changes on the way', async () => {
    const doc = await joined(open())
    const laptop = people.person('ada', 'laptop')
    await people.settle(laptop, ada, bob)
    markWidget(ada, ADA, 'b', true)
    write(laptop, ADA, 'b', SECRET)
    change(laptop, ADA, (groups) => [...groups, group('more', [textWidget('m', 'shared')])])
    await people.sync(ada)
    await people.settle(laptop, ada, bob)
    for (const d of [ada, laptop]) expect(layout(d, ADA), d.name).toEqual(['g: a *b c', 'more: m'])
    expect(layout(bob, BOB)).toEqual(['g: a c', 'more: m'])
    expect(sharedDoc(doc).bytes).not.toContain(SECRET)
  })

  it('keep private what one adds to a group that another made private', async () => {
    const doc = await joined([...open(), group('h', [textWidget('x', 'x')])])
    const laptop = people.person('ada', 'laptop')
    await people.settle(laptop, ada, bob)
    markGroup(ada, ADA, 'h', true)
    change(laptop, ADA, ([first, second]) => [first, { ...second, modules: [...second.modules, textWidget('late', SECRET)] }])
    await people.sync(ada)
    await people.settle(laptop, ada, bob)
    for (const d of [ada, laptop]) {
      expect(layout(d, ADA)[1], d.name).toMatch(/^\*h: /)
      expect(htmlOf(d, ADA, 'late'), d.name).toBe(SECRET)
      expect(htmlOf(d, ADA, 'x'), d.name).toBe('x')
    }
    expect(layout(bob, BOB)).toEqual(['g: a b c'])
    expect(sharedDoc(doc).bytes).not.toContain(SECRET)
  })

  it('keep private what one adds to a private group that another shares or deletes', async () => {
    const doc = await joined([...open(), group('h', [textWidget('x', 'x')], true), group('k', [textWidget('y', 'y')], true)])
    const laptop = people.person('ada', 'laptop')
    await people.settle(laptop, ada, bob)
    markGroup(ada, ADA, 'h', false)
    change(ada, ADA, (groups) => groups.filter((one) => one.id !== 'k'))
    change(laptop, ADA, ([first, h, k]) => [first, { ...h, modules: [...h.modules, textWidget('late', SECRET)] }, { ...k, modules: [...k.modules, textWidget('later', SECRET)] }])
    await people.sync(ada)
    await people.settle(laptop, ada, bob)
    for (const d of [ada, laptop]) {
      expect(htmlOf(d, ADA, 'late'), d.name).toBe(SECRET)
      expect(htmlOf(d, ADA, 'later'), d.name).toBe(SECRET)
      expect(layout(d, ADA).join(' '), d.name).toMatch(/\*late.*\*later|\*later.*\*late/)
    }
    expect(layout(bob, BOB)).toEqual(['g: a b c', 'h: x'])
    change(laptop, ADA, (groups) => groups.map((one) => ({ ...one, title: `${one.title}!` })))
    await people.settle(laptop, ada, bob)
    expect(sharedDoc(doc).bytes).not.toContain(SECRET)
  })

  it('do not take back what another one shares again, whichever of its documents arrives first', async () => {
    const doc = await joined(open())
    markWidget(ada, ADA, 'b', true)
    markGroup(ada, ADA, 'g', false)
    const laptop = people.person('ada', 'laptop')
    await people.settle(ada, laptop, bob)
    markWidget(ada, ADA, 'b', false)
    await people.sync(ada)
    const own = people.server.updates.get('ada/user')!
    const held = own.pop()!
    await people.sync(laptop)
    await people.sync(laptop)
    own.push(held)
    await people.settle(laptop, ada, bob)
    for (const [d, path] of [[ada, ADA], [laptop, ADA], [bob, BOB]] as const) expect(layout(d, path), d.name).toEqual(['g: a b c'])
    markWidget(laptop, ADA, 'b', true)
    await people.settle(laptop, ada, bob)
    expect(layout(ada, ADA)).toEqual(['g: a *b c'])
    expect(layout(bob, BOB)).toEqual(['g: a c'])
    expect(sharedDoc(doc).now).not.toContain('two')
  })

  it('get what points into the private folder', async () => {
    await joined(open())
    people.bench.put(ada, `${ADA}/Private/Draft.md`, SECRET)
    const deck = addDeck(ada, 'Hidden', `${ADA}/Private`, [SECRET])
    change(ada, ADA, ([first]) => [{ ...first, modules: [{ kind: 'note', path: `${ADA}/Private/Draft.md`, id: 'n', w: 2, collapsed: false }, { kind: 'deck', deckId: deck, id: 'd', w: 1, collapsed: false }, ...first.modules] }])
    await people.settle(ada, bob)
    const laptop = people.person('ada', 'laptop')
    await people.settle(laptop, ada, bob)
    for (const d of [ada, laptop]) expect(layout(d, ADA), d.name).toEqual(['g: n d a b c'])
    expect(layout(bob, BOB)).toEqual(['g: a b c'])
    rename(ada, `${ADA}/Private/Draft.md`, `${ADA}/Draft.md`)
    ada.library.relocate(`${ADA}/Private/Draft.md`, `${ADA}/Draft.md`)
    placeDeck(ada, deck, ADA)
    await people.settle(ada, laptop, bob)
    for (const [d, path] of [[ada, ADA], [laptop, ADA], [bob, BOB]] as const) expect(layout(d, path), d.name).toEqual(['g: n d a b c'])
    expect(text(bob, `${BOB}/Draft.md`)).toBe(SECRET)
  })
})

describe('changing one\'s mind', () => {
  it('takes a widget away from the others and gives it back at its place', async () => {
    const doc = await joined(open())
    for (let round = 0; round < 3; round++) {
      markWidget(ada, ADA, 'b', true)
      await people.settle(ada, bob)
      expect(layout(bob, BOB)).toEqual(['g: a c'])
      expect(layout(ada, ADA)).toEqual(['g: a *b c'])
      expect(sharedDoc(doc).now).not.toContain('two')
      markWidget(ada, ADA, 'b', false)
      await people.settle(ada, bob)
      expect(layout(bob, BOB)).toEqual(['g: a b c'])
      expect(layout(ada, ADA)).toEqual(['g: a b c'])
    }
  })

  it('takes a group away with everything in it and gives it back', async () => {
    const doc = await joined([group('h', [textWidget('x', 'inside'), textWidget('own', SECRET, true)], false, 'Heading'), ...open()])
    markGroup(ada, ADA, 'h', true)
    await people.settle(ada, bob)
    expect(layout(bob, BOB)).toEqual(['g: a b c'])
    expect(sharedDoc(doc).now).not.toMatch(/Heading|inside/)
    markGroup(ada, ADA, 'h', false)
    await people.settle(ada, bob)
    expect(layout(bob, BOB)).toEqual(['h: x', 'g: a b c'])
    expect(layout(ada, ADA)).toEqual(['h: x *own', 'g: a b c'])
    expect(sharedDoc(doc).bytes).not.toContain(SECRET)
  })

  it('shares a widget that looks like one the others have already', async () => {
    await joined([group('g', [{ kind: 'calendar', id: 'one', w: 2, collapsed: false }, { kind: 'calendar', id: 'two', w: 2, collapsed: false, private: true }])])
    markWidget(ada, ADA, 'two', false)
    await people.settle(ada, bob)
    expect(layout(ada, ADA)).toEqual(['g: one two'])
    expect(layout(bob, BOB)).toEqual(['g: one two'])
  })

  it('sends the picture of a widget only once it is shared', async () => {
    ada.media.set('pic.png', new Uint8Array([7]))
    const doc = await joined([...open(), group('h', [{ kind: 'image', image: 'pic.png', size: 'medium', id: 'i', w: 2, collapsed: false }], true)])
    const hash = await sha256(new Uint8Array([7]))
    expect(people.server.media.has(`${doc}/${hash}`)).toBe(false)
    markGroup(ada, ADA, 'h', false)
    await people.settle(ada, bob)
    expect(people.server.media.has(`${doc}/${hash}`)).toBe(true)
    expect(bob.media.get('pic.png')).toEqual(new Uint8Array([7]))
  })
})

describe('a change of another member at the same time', () => {
  it('does not bring a widget or group back, and does not delete it here', async () => {
    const doc = await joined([...open(), group('h', [textWidget('x', 'inside')], false, 'Heading')])
    markWidget(ada, ADA, 'b', true)
    markGroup(ada, ADA, 'h', true)
    write(bob, BOB, 'b', 'two by bob')
    write(bob, BOB, 'x', 'inside by bob')
    change(bob, BOB, ([first, second]) => [{ ...first, title: 'New title' }, { ...second, title: 'Heading by bob' }])
    await people.sync(ada)
    await people.settle(bob, ada)
    expect(layout(bob, BOB)).toEqual(['g: a c'])
    expect(layout(ada, ADA)).toEqual(['g: a *b c', '*h: x'])
    expect(htmlOf(ada, ADA, 'b')).toBe('two')
    expect(sharedDoc(doc).now).not.toMatch(/two|inside|Heading/)
  })

  it('leaves private parts at their place when the others change the page', async () => {
    await joined([group('g', [textWidget('a', 'one'), textWidget('p', SECRET, true), textWidget('b', 'two')]), group('mine', [textWidget('q', SECRET)], true), group('z', [textWidget('c', 'three')])])
    change(bob, BOB, ([first, last]) => [{ ...first, modules: [textWidget('n', 'new'), ...first.modules] }, group('y', []), last])
    await people.settle(bob, ada)
    expect(layout(ada, ADA)).toEqual(['g: n a *p b', '*mine: q', 'y:', 'z: c'])
    change(bob, BOB, (groups) => groups.filter((one) => one.id !== 'g'))
    await people.settle(bob, ada)
    expect(layout(ada, ADA).join()).toContain('*p')
    expect(htmlOf(ada, ADA, 'p')).toBe(SECRET)
    expect(layout(bob, BOB)).toEqual(['y:', 'z: c'])
  })

  it('keeps each member\'s own private parts apart', async () => {
    const doc = await joined(open())
    change(ada, ADA, ([first]) => [{ ...first, modules: [...first.modules, textWidget('pa', `${SECRET} ada`, true)] }])
    change(bob, BOB, ([first]) => [{ ...first, modules: [textWidget('pb', `${SECRET} bob`, true), ...first.modules] }])
    await people.settle(ada, bob)
    expect(layout(ada, ADA)).toEqual(['g: a b c *pa'])
    expect(layout(bob, BOB)).toEqual(['g: *pb a b c'])
    expect(sharedDoc(doc).bytes).not.toContain(SECRET)
  })

  it('keeps them when another member makes a space inside a plain folder again', async () => {
    people.bench.put(ada, `${ADA}/Week 1/Notes.md`, 'x')
    setGroups(ada, `${ADA}/Week 1`, [group('w', [textWidget('p', SECRET, true)])])
    await joined(open())
    const { [`${BOB}/Week 1`]: _, ...others } = readSpaces(bob.service.settings().spaces)
    bob.service.setSetting('spaces', others)
    await people.settle(bob, ada)
    expect(htmlOf(ada, `${ADA}/Week 1`, 'p')).toBe(SECRET)
  })
})

describe('the end of the sharing', () => {
  const secret = (): SpaceGroup[] => [group('g', [textWidget('a', 'one'), textWidget('p', SECRET, true)]), group('mine', [textWidget('q', `${SECRET} two`)], true)]

  it('keeps the private parts of the owner on all devices, and leaves them out when it is shared again', async () => {
    await joined(secret())
    const laptop = people.person('ada', 'laptop')
    await people.settle(laptop, ada)
    const [doc] = ada.engine.sharedSpaces.mounts().map((mount) => mount.doc)
    await ada.engine.sharedSpaces.unmount(doc)
    people.server.members.delete(doc)
    await people.settle(ada, laptop)
    expect(spacesOf(laptop.engine)).toEqual([])
    for (const d of [ada, laptop]) expect(layout(d, ADA), d.name).toEqual(['g: a *p', '*mine: q'])
    write(ada, ADA, 'q', `${SECRET} three`)
    await people.settle(ada, laptop)
    expect(htmlOf(laptop, ADA, 'q')).toBe(`${SECRET} three`)
    const again = await people.share(ada, ADA)
    await people.settle(ada, laptop)
    for (const d of [ada, laptop]) expect(layout(d, ADA), d.name).toEqual(['g: a *p', '*mine: q'])
    expect(sharedDoc(again).bytes).not.toContain(SECRET)
  })

  it('keeps the private parts of who leaves or is removed', async () => {
    const doc = await joined(open())
    change(bob, BOB, (groups) => [...groups, ...secret().slice(1)])
    await people.settle(bob, ada)
    people.server.members.get(doc)!.delete('bob')
    await people.settle(ada, bob)
    expect(spacesOf(bob.engine)).toEqual([])
    expect(layout(bob, BOB)).toEqual(['g: a b c', '*mine: q'])
  })
})

describe('a reader', () => {
  it('has private widgets of their own on all their devices', async () => {
    const doc = await joined(open(), 'read')
    change(bob, BOB, ([first]) => [{ ...first, modules: [textWidget('p', SECRET, true), ...first.modules] }])
    const phone = people.person('bob', 'phone')
    await people.settle(bob, phone, ada)
    expect(layout(bob, BOB)).toEqual(['g: *p a b c'])
    expect(layout(phone, BOB)).toEqual(['g: *p a b c'])
    people.server.members.get(doc)!.set('bob', 'write')
    await people.settle(bob, phone, ada)
    expect(layout(ada, ADA)).toEqual(['g: a b c'])
    expect(sharedDoc(doc).bytes).not.toContain(SECRET)
  })
})

function random(seed: number): () => number {
  let a = seed * 2654435761
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('members and devices that change widgets at random', () => {
  const SEEDS = Number(process.env.WIDGET_SEEDS ?? 10)
  for (let seed = 1; seed <= SEEDS; seed++) {
    it(`converge, share nothing private and keep it (${seed})`, async () => {
      const next = random(seed)
      const pick = <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)]
      const doc = await joined([...open(), group('h', [textWidget('x', 'x')])])
      const laptop = people.person('ada', 'laptop')
      const phone = people.person('bob', 'phone')
      await people.settle(laptop, phone, ada, bob)
      const places = [[ada, ADA], [laptop, ADA], [bob, BOB], [phone, BOB]] as const
      const secrets = { ada: new Set<string>(), bob: new Set<string>() }
      const history: string[] = []
      for (let step = 0; step < 60; step++) {
        const [d, path] = pick(places)
        const mine = secrets[d.user as 'ada' | 'bob']
        const groups = pageOf(d, path).groups
        const widgets = groups.flatMap((one) => one.modules.map((m) => ({ ...m, isHidden: one.private === true || m.private === true })))
        const widget = widgets.length ? pick(widgets) : null
        const other = pick(groups)
        const roll = Math.floor(next() * 12)
        history.push(`${d.name} ${roll} ${widget?.id} ${other?.id}`)
        if (roll < 4) await people.sync(d)
        else if (roll === 4 && other) {
          const id = `s${step}`
          mine.add(id)
          change(d, path, (all) => all.map((one) => (one.id === other.id ? { ...one, modules: [textWidget(id, `${SECRET}-${id}`, true), ...one.modules] } : one)))
        } else if (roll === 5 && other) change(d, path, (all) => all.map((one) => (one.id === other.id ? { ...one, modules: [...one.modules, textWidget(`w${step}`, `word ${step}`)] } : one)))
        else if (roll === 6 && widget && !mine.has(widget.id)) markWidget(d, path, widget.id, !widget.private)
        else if (roll === 7 && other) markGroup(d, path, other.id, !other.private)
        else if (roll === 8 && widget && other) {
          change(d, path, (all) => {
            const { isHidden: _, ...moving } = widget
            return all.map((one) => ({ ...one, modules: [...one.modules.filter((m) => m.id !== widget.id), ...(one.id === other.id ? [moving] : [])] }))
          })
        } else if (roll === 9 && widget && !mine.has(widget.id)) write(d, path, widget.id, `text ${step}`)
        else if (roll === 10) change(d, path, (all) => [...all, group(`g${step}`, [], next() < 0.5)])
        else if (roll === 11 && other && !other.modules.some((m) => mine.has(m.id)) && groups.length > 1) change(d, path, (all) => all.filter((one) => one.id !== other.id))
      }
      await people.settle(ada, laptop, bob, phone)
      const about = history.join('\n')
      const whole = (d: PersonDevice, path: string): unknown => pageOf(d, path).groups
      expect(whole(laptop, ADA), about).toEqual(whole(ada, ADA))
      expect(whole(phone, BOB), about).toEqual(whole(bob, BOB))
      const visible = (d: PersonDevice, path: string): unknown => pageOf(d, path).groups.flatMap((one) => (one.private ? [] : [{ ...one, modules: one.modules.filter((m) => !m.private) }]))
      expect(visible(bob, BOB), about).toEqual(visible(ada, ADA))
      expect(sharedDoc(doc).bytes, about).not.toContain(SECRET)
      for (const [d, path] of places) for (const id of secrets[d.user as 'ada' | 'bob']) expect(htmlOf(d, path, id), `${d.name} ${id}\n${about}`).toBe(`${SECRET}-${id}`)
    })
  }
})
