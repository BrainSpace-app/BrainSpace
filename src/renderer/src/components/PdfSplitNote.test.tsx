// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BrainSpaceApi } from '../../../shared/api'
import { ignoreSelectionChange } from './codeMirrorTesting'
import { PdfSplitNote } from './PdfSplitNote'

ignoreSelectionChange()

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLElement
let readNote: ReturnType<typeof vi.fn>

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  readNote = vi.fn(() => Promise.resolve('my note'))
  window.api = {
    noteTree: () => Promise.resolve([]),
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
