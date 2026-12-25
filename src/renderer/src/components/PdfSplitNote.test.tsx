// @vitest-environment happy-dom
import { EditorView } from '@codemirror/view'
import { act, createRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BrainSpaceApi } from '../../../shared/api'
import { ignoreSelectionChange } from './codeMirrorTesting'
import { notesChangedElsewhere, saveOpenNote } from '../noteSession'
import { mergeText } from '../../../shared/mergeText'
import { PdfSplitNote, type PdfSplitNoteHandle } from './PdfSplitNote'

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
    writeNote: vi.fn((_path: string, text: string) => Promise.resolve(text))
  } as unknown as BrainSpaceApi
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const show = (onSelectNote: (path: string | null) => void) =>
  act(() => {
    root.render(<PdfSplitNote pdfPath="Book.pdf" notePath="Book Notes.md" onSelectNote={onSelectNote} onOpenFullNote={() => {}} notify={() => {}} />)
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

it('keeps typing that could not be saved, and typing during the write, when a quote is inserted', async () => {
  let onDisk = 'my note'
  readNote.mockImplementation(() => Promise.resolve(onDisk))
  const ref = createRef<PdfSplitNoteHandle>()
  await act(() => {
    root.render(<PdfSplitNote ref={ref} pdfPath="Book.pdf" notePath="Book Notes.md" onSelectNote={() => {}} onOpenFullNote={() => {}} notify={() => {}} />)
    return Promise.resolve()
  })
  await vi.waitFor(() => expect(host.querySelector('.cm-content')).not.toBeNull())
  const view = () => EditorView.findFromDOM(host.querySelector('.cm-editor')!)!
  const store = (text: string, base?: string): Promise<string> => {
    onDisk = mergeText(base!, text, onDisk) ?? text
    return Promise.resolve(onDisk)
  }
  const writeNote = vi.fn((_path: string, text: string, base?: string) => store(text, base))
  window.api.writeNote = writeNote
  writeNote.mockImplementationOnce(() => Promise.reject(new Error('disk full')))
  writeNote.mockImplementationOnce(async (_path, text, base) => {
    const written = await store(text, base)
    act(() => view().dispatch({ changes: { from: 0, insert: 'later ' } }))
    return written
  })
  act(() => view().dispatch({ changes: { from: 7, insert: '\ntyped' } }))
  await act(async () => void (await ref.current!.insertSnippet({ pdfPath: 'Book.pdf', page: 1, annotationId: 'a', quote: 'the quote', comment: '' })))
  expect(onDisk).toMatch(/^my note\ntyped\n\n[^]*the quote/)
  await act(() => saveOpenNote())
  expect(onDisk).toMatch(/^later my note\ntyped\n\n[^]*the quote/)
  expect(onDisk.split('the quote')).toHaveLength(2)
  expect(view().state.doc.toString()).toBe(onDisk)
})
