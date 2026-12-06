// @vitest-environment happy-dom
import { EditorView } from '@codemirror/view'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BrainSpaceApi } from '../../../shared/api'
import { ignoreSelectionChange } from '../components/codeMirrorTesting'
import { notesChangedElsewhere } from '../noteSession'
import { setPluginInfos } from '../plugins/info'
import { registrationsFor, registry } from '../plugins/registry'
import { Note } from './Note'

vi.mock('../components/shadcn/button', async () => (await import('../plugins/shadcnTesting')).button)

ignoreSelectionChange()

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLElement
let root: Root
let onDisk: string
let writeNote: ReturnType<typeof vi.fn<(path: string, text: string) => Promise<void>>>

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  onDisk = 'first'
  writeNote = vi.fn((_path, text) => {
    onDisk = text
    return Promise.resolve()
  })
  window.api = {
    readNote: () => Promise.resolve(onDisk),
    noteTree: () => Promise.resolve([]),
    noteBacklinks: () => Promise.resolve([]),
    pdfList: () => Promise.resolve([]),
    noteDates: () => Promise.resolve({ created: null, modified: 0 }),
    writeNote,
    pluginUiReport: () => Promise.resolve(),
    openExternal: () => Promise.resolve()
  } as unknown as BrainSpaceApi
  setPluginInfos([])
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  registry.clear()
  vi.restoreAllMocks()
})

const open = async (): Promise<EditorView> => {
  await act(() => {
    root.render(<Note path="A.md" name="A" notify={vi.fn()} onOpenNote={() => {}} />)
    return Promise.resolve()
  })
  return EditorView.findFromDOM(host.querySelector('.cm-editor')!)!
}

it('shows the plug-ins’ tools above the note, and what a tool inserts is saved like typing', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    registrationsFor('a', ['note.toolbar'], registry).noteTool({ id: 't', label: 'Add line', icon: null, run: (editor) => editor.insertText('\nmore') })
    const view = await open()
    view.dispatch({ selection: { anchor: 5 } })
    await act(() => Promise.resolve(host.querySelector<HTMLButtonElement>('[role="toolbar"] button')!.click()))
    expect(view.state.doc.toString()).toBe('first\nmore')
    await act(async () => { await vi.advanceTimersByTimeAsync(700) })
    expect(writeNote).toHaveBeenCalledWith('A.md', 'first\nmore')
  } finally {
    vi.useRealTimers()
  }
})

it('shows a change made to the file by a plug-in while the note is open', async () => {
  const view = await open()
  onDisk = 'first, changed by a plug-in'
  await act(async () => {
    notesChangedElsewhere()
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
  expect(view.state.doc.toString()).toBe('first, changed by a plug-in')
})

it('keeps what the user typed when a plug-in changes the file under unsaved typing', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const view = await open()
    act(() => view.dispatch({ changes: { from: 5, insert: ' typed' }, userEvent: 'input.type' }))
    onDisk = 'changed by a plug-in'
    await act(() => {
      notesChangedElsewhere()
      return Promise.resolve()
    })
    expect(view.state.doc.toString()).toBe('first typed')
  } finally {
    vi.useRealTimers()
  }
})

it('says so when a note cannot be saved on leaving it, and shows the typing again when it opens', async () => {
  const notify = vi.fn()
  const show = () =>
    act(() => {
      root.render(<Note path="A.md" name="A" notify={notify} onOpenNote={() => {}} />)
      return Promise.resolve()
    })
  await show()
  const view = EditorView.findFromDOM(host.querySelector('.cm-editor')!)!
  writeNote.mockRejectedValueOnce(new Error('The folder is read-only.'))
  act(() => view.dispatch({ changes: { from: 5, insert: ' typed' } }))
  await act(async () => {
    root.render(<></>)
    await Promise.resolve()
  })
  await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(expect.stringContaining('could not be saved: The folder is read-only.'), 'error'))
  expect(onDisk).toBe('first')

  await show()
  await vi.waitFor(() => expect(onDisk).toBe('first typed'))
  expect(EditorView.findFromDOM(host.querySelector('.cm-editor')!)!.state.doc.toString()).toBe('first typed')
})
