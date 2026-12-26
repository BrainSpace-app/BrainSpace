// @vitest-environment happy-dom
import { history, undo } from '@codemirror/commands'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import type { LiveStep } from '../../shared/liveNotes'
import { LiveNote, readLiveMessage } from '../../sync/liveNote'
import { Tree } from '../../sync/libraryTree'
import { joinLive, type LiveConnection } from './liveNote'

const UID = 'note-1'
const START = '# Rings\n\nA ring is a set.\n'

let listeners: ((session: string) => void)[]
let sessions: Map<string, { note: LiveNote; mayWrite: boolean }>
let saves: string[]
let views: EditorView[]
let state: Uint8Array
const left = vi.fn(() => Promise.resolve())
const pause = (ms = 0): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

beforeEach(() => {
  listeners = []
  sessions = new Map()
  saves = []
  views = []
  const doc = new Y.Doc()
  new Tree(doc).add(UID, 'note', '', 'Week 1.md', { text: START })
  state = Y.encodeStateAsUpdate(doc)
  window.api = {
    liveNoteJoin: vi.fn(async (name: string, text: string, base: string) => {
      await pause()
      const note = LiveNote.open(UID, { state, synced: START }, () => 0)!
      if (name === 'refused' || !note.join(name, { shown: text, base, onDisk: START, synced: START }, name !== 'reader')) return null
      sessions.set(name, { note, mayWrite: name !== 'reader' })
      return name
    }),
    liveNoteSync: async (session: string, step: LiveStep) => {
      await pause(Math.random() * 3)
      const at = sessions.get(session)
      const answer = at?.note.step(session, step, at.mayWrite) ?? null
      if (answer?.accepted && step.save) saves.push(at!.note.content())
      await pause(Math.random() * 3)
      return answer && { ...answer, saved: answer.accepted && step.save === true }
    },
    liveNoteLeave: left,
    onLiveNote: (listener: (session: string) => void) => {
      listeners.push(listener)
      return () => void (listeners = listeners.filter((one) => one !== listener))
    }
  } as unknown as typeof window.api
})
afterEach(() => views.forEach((view) => view.destroy()))

function editor(): EditorView {
  const view = new EditorView({ parent: document.body, state: EditorState.create({ doc: START, extensions: [history()] }) })
  views.push(view)
  return view
}

function relay(): void {
  for (let busy = true; busy; ) {
    busy = false
    for (const [from, { note, mayWrite }] of sessions) {
      const message = note.next(mayWrite)
      if (!message) continue
      busy = true
      for (const [to, other] of sessions) if (to !== from) other.note.receive(from, readLiveMessage(message)!, mayWrite)
    }
  }
  for (const session of sessions.keys()) for (const listener of listeners) listener(session)
}

async function settled(): Promise<void> {
  for (let round = 0; round < 6; round++) {
    relay()
    await pause(70)
  }
}

const shown = (view: EditorView): string => view.state.doc.toString()

it('brings two editors to the same text though both type all the time', async () => {
  const [ada, bob] = [editor(), editor()]
  await Promise.all([joinLive('ada', ada, START, () => {}), joinLive('bob', bob, START, () => {})])
  for (let round = 0; round < 150; round++) {
    const view = Math.random() < 0.5 ? ada : bob
    const from = Math.floor(Math.random() * (view.state.doc.length + 1))
    const to = Math.min(view.state.doc.length, from + (Math.random() < 0.3 ? 3 : 0))
    view.dispatch({ changes: { from, to, insert: Math.random() < 0.8 ? `${round}\n`.slice(0, 1 + Math.floor(Math.random() * 4)) : '' }, userEvent: 'input' })
    if (Math.random() < 0.3) relay()
    await pause(Math.random() * 12)
  }
  await settled()
  expect(shown(ada)).toBe(shown(bob))
  expect(shown(ada)).toBe(sessions.get('ada')!.note.content())
})

it('keeps what is typed while it joins, and undoes only one’s own typing', async () => {
  const [ada, bob] = [editor(), editor()]
  const joining = joinLive('ada', ada, START, () => {})
  ada.dispatch({ changes: { from: 0, insert: 'mine ' }, userEvent: 'input' })
  await joining
  await joinLive('bob', bob, START, () => {})
  await settled()
  bob.dispatch({ changes: { from: bob.state.doc.length, insert: 'theirs' }, userEvent: 'input' })
  await settled()
  expect(shown(ada)).toBe(`mine ${START}theirs`)
  undo(ada)
  await settled()
  expect([shown(ada), shown(bob)]).toEqual([`${START}theirs`, `${START}theirs`])
})

it('shows where the others are, and keeps the own caret in its place', async () => {
  const [ada, bob] = [editor(), editor()]
  await Promise.all([joinLive('ada', ada, START, () => {}), joinLive('bob', bob, START, () => {})])
  await settled()
  ada.dispatch({ selection: { anchor: 9 } })
  vi.spyOn(bob, 'hasFocus', 'get').mockReturnValue(true)
  bob.dispatch({ changes: { from: 0, insert: '12345' }, selection: { anchor: 2, head: 5 }, userEvent: 'input' })
  await settled()
  expect(ada.state.selection.main.head).toBe(14)
  const caret = ada.contentDOM.querySelector('[class*=caret]')
  expect(caret?.textContent).toBe('bob')
  expect(bob.contentDOM.querySelector('[class*=caret]')).toBeNull()
})

it('saves only when everything typed has arrived', async () => {
  const ada = editor()
  const live = (await joinLive('ada', ada, START, () => {})) as LiveConnection
  ada.dispatch({ changes: { from: 0, insert: 'new ' }, userEvent: 'input' })
  expect(await live.save()).toBe(true)
  expect(saves).toEqual([`new ${START}`])
  ada.dispatch({ changes: { from: 0, insert: 'last ' }, userEvent: 'input' })
  await live.leave()
  expect(sessions.get('ada')!.note.content()).toBe(`last new ${START}`)
  expect(left).toHaveBeenCalledWith('ada')
  expect(listeners).toEqual([])
})

it('lets a reader follow without typing', async () => {
  const [ada, reader] = [editor(), editor()]
  await Promise.all([joinLive('ada', ada, START, () => {}), joinLive('reader', reader, START, () => {})])
  await settled()
  expect(reader.state.readOnly).toBe(true)
  ada.dispatch({ changes: { from: 0, insert: 'new ' }, userEvent: 'input' })
  await settled()
  expect(shown(reader)).toBe(`new ${START}`)
})

it('leaves the editor as it was when it cannot join, or when the session ends', async () => {
  const [ada, bob] = [editor(), editor()]
  expect(await joinLive('refused', bob, START, () => {})).toBeNull()
  const ended = vi.fn()
  const live = await joinLive('ada', ada, START, ended)
  await settled()
  sessions.clear()
  ada.dispatch({ changes: { from: 0, insert: 'new ' }, userEvent: 'input' })
  await pause(100)
  expect(ended).toHaveBeenCalledOnce()
  expect(await live!.save()).toBe(false)
  expect(shown(ada)).toBe(`new ${START}`)
  expect(listeners).toEqual([])
})

it('names the text to merge with after the end: what was saved, or what it agreed on when that is on the disk', async () => {
  const ada = editor()
  const ended = vi.fn<(connection: LiveConnection) => void>()
  const live = (await joinLive('ada', ada, START, ended))!
  await settled()
  expect(live.baseFor('elsewhere')).toBe(START)
  ada.dispatch({ changes: { from: 0, insert: 'new ' }, userEvent: 'input' })
  await live.save()
  expect(live.baseFor('elsewhere')).toBe(`new ${START}`)
  ada.dispatch({ changes: { from: 0, insert: 'more ' }, userEvent: 'input' })
  await settled()
  expect(live.baseFor(`more new ${START}`)).toBe(`more new ${START}`)
  expect(live.baseFor('elsewhere')).toBe(`new ${START}`)
  sessions.clear()
  ada.dispatch({ changes: { from: 0, insert: 'last ' }, userEvent: 'input' })
  await pause(100)
  expect(ended).toHaveBeenCalledExactlyOnceWith(live)
})
