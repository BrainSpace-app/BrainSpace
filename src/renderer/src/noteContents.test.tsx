// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { NoteEntry } from '../../shared/notes'
import { notesFolderChanged, reloadNoteContents, useNoteContents, type NoteContents } from './noteContents'
import { notesChanged } from './noteSession'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let notes: NoteEntry[]
let noteTree: ReturnType<typeof vi.fn>
let pdfList: ReturnType<typeof vi.fn>
let noteFiles: ReturnType<typeof vi.fn>
let root: Root
let host: HTMLElement
const seen: (NoteContents | null)[][] = [[], []]

function Reader({ index }: { index: number }) {
  seen[index].push(useNoteContents())
  return null
}

const settle = () =>
  act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve()
  })

beforeEach(() => {
  notes = [{ kind: 'note', path: 'A.md', name: 'A' }]
  noteTree = vi.fn(() => Promise.resolve(notes))
  pdfList = vi.fn(() => Promise.resolve([]))
  noteFiles = vi.fn(() => Promise.resolve([{ path: 'x.txt', name: 'x.txt', bytes: 1 }, { path: 'attachments/a.png', name: 'a.png', bytes: 1 }]))
  ;(window as unknown as { api: object }).api = {
    noteTree,
    pdfList,
    noteFiles
  }
  seen[0] = []
  seen[1] = []
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

it('reads the folder once for all components that show it, without attachments', async () => {
  act(() => root.render(<><Reader index={0} /><Reader index={1} /></>))
  await settle()
  expect(noteTree).toHaveBeenCalledTimes(1)
  expect(pdfList).toHaveBeenCalledTimes(1)
  expect(noteFiles).toHaveBeenCalledTimes(1)
  expect(seen[0].at(-1)?.notes).toEqual(notes)
  expect(seen[1].at(-1)).toBe(seen[0].at(-1))
  expect(seen[0].at(-1)?.files.map((f) => f.path)).toEqual(['x.txt'])
})

it('reads again when notes change, and keeps what did not change', async () => {
  act(() => root.render(<Reader index={0} />))
  await settle()
  const first = seen[0].at(-1)!
  act(() => notesChanged())
  await settle()
  expect(noteTree).toHaveBeenCalledTimes(2)
  expect(seen[0].at(-1)).toBe(first)
  notes = [...notes, { kind: 'note', path: 'B.md', name: 'B' }]
  act(() => notesChanged())
  await settle()
  expect(seen[0].at(-1)?.notes).toHaveLength(2)
  expect(seen[0].at(-1)?.files).toBe(first.files)
})

it('reads once more after a running read when asked meanwhile', async () => {
  act(() => root.render(<Reader index={0} />))
  await settle()
  noteTree.mockClear()
  await act(async () => {
    const a = reloadNoteContents()
    const b = reloadNoteContents()
    const c = reloadNoteContents()
    await Promise.all([a, b, c])
  })
  expect(noteTree).toHaveBeenCalledTimes(2)
})

it('a component shown later gets what was read without reading again', async () => {
  act(() => root.render(<Reader index={0} />))
  await settle()
  act(() => root.render(<><Reader index={0} /><Reader index={1} /></>))
  await settle()
  expect(noteTree).toHaveBeenCalledTimes(1)
  expect(seen[1][0]).toBe(seen[0].at(-1))
})

it('keeps files during a failed refresh but accepts an empty listing', async () => {
  pdfList.mockResolvedValueOnce([{ kind: 'pdf', name: 'A', path: 'A.pdf' }])
  act(() => root.render(<Reader index={0} />))
  await settle()
  const first = seen[0].at(-1)
  pdfList.mockRejectedValueOnce(new Error('unavailable'))
  noteFiles.mockRejectedValueOnce(new Error('unavailable'))
  await act(reloadNoteContents)
  expect(seen[0].at(-1)).toBe(first)
  noteFiles.mockResolvedValueOnce([])
  await act(reloadNoteContents)
  expect(seen[0].at(-1)).toMatchObject({ pdfs: [], files: [] })
})

it('never falls back to the previous folder when a new listing fails', async () => {
  pdfList.mockResolvedValueOnce([{ name: 'A', path: 'A.pdf' }])
  act(() => root.render(<Reader index={0} />))
  await settle()
  expect(seen[0].at(-1)?.files[0].path).toBe('x.txt')

  notes = [{ kind: 'note', path: 'B.md', name: 'B' }]
  pdfList.mockRejectedValueOnce(new Error('unavailable'))
  noteFiles.mockRejectedValueOnce(new Error('unavailable'))
  act(() => notesFolderChanged())
  expect(seen[0].at(-1)).toBeNull()
  await settle()
  expect(seen[0].at(-1)).toEqual({ notes, pdfs: [], files: [] })
})

it('loads the new folder immediately and ignores late and queued reads from the old folder', async () => {
  act(() => root.render(<Reader index={0} />))
  await settle()
  const old = notes
  let finish!: (value: NoteEntry[]) => void
  noteTree.mockReturnValueOnce(new Promise<NoteEntry[]>((resolve) => { finish = resolve }))
  const pending = reloadNoteContents()
  const queued = reloadNoteContents()
  await settle()

  notes = [{ kind: 'note', path: 'B.md', name: 'B' }]
  act(() => notesFolderChanged())
  await settle()
  expect(seen[0].at(-1)?.notes).toEqual(notes)
  await act(async () => {
    finish(old)
    await Promise.all([pending, queued])
  })
  expect(seen[0].at(-1)?.notes).toEqual(notes)
  expect(noteTree).toHaveBeenCalledTimes(3)
})
