// @vitest-environment happy-dom
import { EditorView } from '@codemirror/view'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BrainSpaceApi } from '../../../shared/api'
import { ignoreSelectionChange } from './codeMirrorTesting'
import { notesChangedElsewhere, saveOpenNote } from '../noteSession'
import { PdfSplitNote } from './PdfSplitNote'

ignoreSelectionChange()

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLElement
let readNote: ReturnType<typeof vi.fn<(path: string) => Promise<string>>>

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  readNote = vi.fn(() => Promise.resolve('my note'))
  window.api = {
    noteTree: () => Promise.resolve([]),
    noteBacklinks: () => Promise.resolve([]),
    pdfList: () => Promise.resolve([]),
    readNote,
    writeNote: vi.fn(() => Promise.resolve())
  } as unknown as BrainSpaceApi
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const show = (onSelectNote: (path: string | null) => void) =>
  act(() => {
    root.render(<PdfSplitNote pdfPath="Book.pdf" notePath="Book Notes.md" onSelectNote={onSelectNote} onOpenFullNote={() => {}} onClose={() => {}} notify={() => {}} />)
    return Promise.resolve()
  })

it('keeps the note loaded when the PDF viewer renders it again with a new callback', async () => {
  await show(() => {})
  await vi.waitFor(() => expect(host.querySelector('.cm-content')).not.toBeNull())
  const editor = host.querySelector('.cm-content')
  await show(() => {})
  await show(() => {})
  expect(readNote).toHaveBeenCalledOnce()
  expect(host.querySelector('.cm-content')).toBe(editor)
})

it('shows a change made to the note elsewhere, unless there is unsaved typing', async () => {
  await show(() => {})
  await vi.waitFor(() => expect(host.querySelector('.cm-content')).not.toBeNull())
  const view = () => EditorView.findFromDOM(host.querySelector('.cm-editor')!)!
  readNote.mockImplementation(() => Promise.resolve('changed by a plug-in'))
  await act(async () => {
    notesChangedElsewhere()
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
  expect(view().state.doc.toString()).toBe('changed by a plug-in')

  act(() => view().dispatch({ changes: { from: 0, insert: 'typed ' } }))
  readNote.mockImplementation(() => Promise.resolve('changed again'))
  await act(async () => {
    window.dispatchEvent(new Event('focus'))
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
  expect(view().state.doc.toString()).toBe('typed changed by a plug-in')
})

it('shows the note name before its folder in the selector', async () => {
  const note = { kind: 'note' as const, path: 'Semester 3/Algorithmen/Bellman-Ford.md', name: 'Bellman-Ford' }
  const folder = { kind: 'folder' as const, path: 'Semester 3/Algorithmen', name: 'Algorithmen', children: [note] }
  window.api.noteTree = () =>
    Promise.resolve([
      { kind: 'folder', path: 'Semester 3', name: 'Semester 3', children: [folder] },
      { kind: 'note', path: 'Inbox.md', name: 'Inbox' }
    ])
  await show(() => {})
  const labels = () => [...host.querySelectorAll('select option')].map((option) => option.textContent)
  await vi.waitFor(() => expect(labels()).toEqual(['Choose a note…', 'Bellman-Ford (Semester 3/Algorithmen)', 'Inbox']))
})

it('does not take a text read while newer typing was saved', async () => {
  await show(() => {})
  await vi.waitFor(() => expect(host.querySelector('.cm-content')).not.toBeNull())
  const view = () => EditorView.findFromDOM(host.querySelector('.cm-editor')!)!
  let read!: () => void
  readNote.mockImplementation(() => new Promise((resolve) => (read = () => resolve('my note'))))
  await act(async () => {
    window.dispatchEvent(new Event('focus'))
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
  act(() => view().dispatch({ changes: { from: 0, insert: 'typed ' } }))
  await act(() => saveOpenNote())
  await act(async () => {
    read()
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
  expect(view().state.doc.toString()).toBe('typed my note')
})
