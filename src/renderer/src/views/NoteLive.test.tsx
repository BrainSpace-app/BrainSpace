// @vitest-environment happy-dom
import { Transaction } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BrainSpaceApi } from '../../../shared/api'
import { ignoreSelectionChange } from '../components/codeMirrorTesting'
import { noteKey, notesChangedElsewhere, saveOpenNote, takeUnsaved } from '../noteSession'
import { knowWorkers } from '../spaceActivityStore'
import { Note } from './Note'

const loaded = vi.hoisted((): string[] => [])
const connection = vi.hoisted(() => ({ save: vi.fn<() => Promise<boolean>>(), leave: vi.fn<() => Promise<void>>(), baseFor: vi.fn<(onDisk: string) => string>() }))
const joinLive = vi.hoisted(() => vi.fn<(path: string, view: unknown, base: string, onEnd: (ended: unknown) => void) => Promise<typeof connection | null>>())
vi.mock('../liveNote', () => {
  loaded.push('live')
  return { joinLive }
})
vi.mock('../components/shadcn/button', async () => (await import('../plugins/shadcnTesting')).button)

ignoreSelectionChange()
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const PATH = 'Algebra/A.md'
let host: HTMLElement
let root: Root
let onDisk: string
const writeNote = vi.fn((_path: string, text: string, _base?: string) => {
  onDisk = text
  return Promise.resolve(text)
})

const later = (ms = 20): Promise<void> => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))))
const editor = (): EditorView => EditorView.findFromDOM(host.querySelector('.cm-editor')!)!
const type = (insert: string): void => act(() => editor().dispatch({ changes: { from: 0, insert }, userEvent: 'input.type' }))
const fromOthers = (insert: string): void => act(() => editor().dispatch({ changes: { from: 0, insert }, annotations: Transaction.remote.of(true) }))
const status = (): string => host.querySelector('[role=status]')!.textContent

async function show(): Promise<void> {
  act(() => root.render(<Note path={PATH} name="A" notify={vi.fn()} onOpenNote={() => {}} />))
  await later()
}

const end = (): void => act(() => joinLive.mock.calls[0][3](connection))

async function together(): Promise<void> {
  act(() => knowWorkers([{ name: 'bob', path: PATH, deckId: null }]))
  await vi.waitFor(() => expect(joinLive).toHaveBeenCalled())
  await later()
}

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  onDisk = 'first'
  vi.clearAllMocks()
  connection.save.mockResolvedValue(true)
  connection.leave.mockResolvedValue()
  connection.baseFor.mockReturnValue('first')
  joinLive.mockResolvedValue(connection)
  knowWorkers([])
  window.api = {
    readNote: () => Promise.resolve(onDisk),
    noteTree: () => Promise.resolve([]),
    noteBacklinks: () => Promise.resolve([]),
    pdfList: () => Promise.resolve([]),
    noteDates: () => Promise.resolve({ created: null, modified: 0 }),
    writeNote,
    notesFolder: () => Promise.resolve('/Notes')
  } as unknown as BrainSpaceApi
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

it('loads nothing of it while no one else has the note open', async () => {
  await show()
  act(() => knowWorkers([{ name: 'bob', path: 'Algebra/B.md', deckId: null }]))
  await later()
  type('x')
  await later(700)
  expect(loaded).toEqual([])
  expect(writeNote).toHaveBeenCalledWith(PATH, 'xfirst', 'first')
})

it('saves typing before it joins, and through the live note from then on', async () => {
  await show()
  type('early ')
  await together()
  expect(writeNote).toHaveBeenCalledExactlyOnceWith(PATH, 'early first', 'first')
  type('x')
  await later(700)
  expect(connection.save).toHaveBeenCalledOnce()
  expect(writeNote).toHaveBeenCalledOnce()
  expect(status()).toContain('Saved')
})

it('does not save what only others typed, and does not go back to the older file', async () => {
  await show()
  await together()
  fromOthers('theirs ')
  await act(async () => {
    notesChangedElsewhere()
    await Promise.resolve()
  })
  await later(700)
  expect(editor().state.doc.toString()).toBe('theirs first')
  expect(status()).toContain('Saved')
  expect(connection.save).not.toHaveBeenCalled()
  expect(writeNote).not.toHaveBeenCalled()
})

it('saves as usual again when the live note ends', async () => {
  await show()
  await together()
  type('mine ')
  onDisk = 'other first'
  connection.save.mockResolvedValue(false)
  end()
  await later()
  expect(joinLive.mock.calls[0][2]).toBe('first')
  expect(connection.baseFor).toHaveBeenCalledWith('other first')
  expect(writeNote).toHaveBeenLastCalledWith(PATH, 'mine first', 'first')
})

it('saves and then leaves when the note is closed', async () => {
  await show()
  await together()
  type('last ')
  act(() => root.render(<></>))
  await later()
  expect(connection.save).toHaveBeenCalledOnce()
  expect(connection.leave).toHaveBeenCalledOnce()
  expect(connection.save.mock.invocationCallOrder[0]).toBeLessThan(connection.leave.mock.invocationCallOrder[0])
  expect(writeNote).not.toHaveBeenCalled()
})

it('tries again later when it cannot join', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  try {
    joinLive.mockResolvedValueOnce(null)
    await show()
    await together()
    act(() => void vi.advanceTimersByTime(15_000))
    await later()
    expect(joinLive).toHaveBeenCalledTimes(2)
    act(() => void vi.advanceTimersByTime(15_000))
    await later()
    expect(joinLive).toHaveBeenCalledTimes(2)
  } finally {
    vi.useRealTimers()
  }
})

it('keeps typing for the next time when the live note ends while the note closes and saving fails', async () => {
  await show()
  await together()
  type('last ')
  connection.save.mockImplementation(() => {
    joinLive.mock.calls[0][3](connection)
    return Promise.resolve(false)
  })
  writeNote.mockRejectedValueOnce(new Error('The disk is full'))
  act(() => root.render(<></>))
  await later(50)
  expect(takeUnsaved(noteKey('/Notes', PATH))).toEqual({ text: 'last first', base: 'first' })
})

it('stops a rename while the live note cannot save', async () => {
  await show()
  await together()
  type('x')
  connection.save.mockResolvedValue(false)
  await act(async () => {
    await expect(saveOpenNote()).rejects.toThrow(/could not be saved/)
  })
  connection.save.mockResolvedValue(true)
  await act(async () => {
    await expect(saveOpenNote()).resolves.toBeUndefined()
  })
})
