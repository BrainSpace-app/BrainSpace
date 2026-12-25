// @vitest-environment happy-dom
import { EditorView } from '@codemirror/view'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BrainSpaceApi } from '../../../shared/api'
import { ignoreSelectionChange } from '../components/codeMirrorTesting'
import { notesChangedElsewhere, onNotesChanged, saveOpenNote } from '../noteSession'
import { setPluginInfos } from '../plugins/info'
import { registrationsFor, registry } from '../plugins/registry'
import { Note } from './Note'

vi.mock('../components/shadcn/button', async () => (await import('../plugins/shadcnTesting')).button)

ignoreSelectionChange()

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLElement
let root: Root
let onDisk: string
let writeNote: ReturnType<typeof vi.fn<(path: string, text: string, base?: string) => Promise<string>>>

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  onDisk = 'first'
  writeNote = vi.fn((path, text) => {
    if (path === 'A.md') onDisk = text
    return Promise.resolve(text)
  })
  window.api = {
    readNote: () => Promise.resolve(onDisk),
    noteTree: () => Promise.resolve([]),
    noteBacklinks: () => Promise.resolve([]),
    pdfList: () => Promise.resolve([]),
    noteDates: () => Promise.resolve({ created: null, modified: 0 }),
    writeNote,
    notesFolder: () => Promise.resolve('/Notes'),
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
    expect(writeNote).toHaveBeenCalledWith('A.md', 'first\nmore', 'first')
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

const showNote = (notify = vi.fn()) =>
  act(() => {
    root.render(<Note path="A.md" name="A" notify={notify} onOpenNote={() => {}} />)
    return Promise.resolve()
  })
const leave = () =>
  act(async () => {
    root.render(<></>)
    await Promise.resolve()
  })
const editorText = (): string => EditorView.findFromDOM(host.querySelector('.cm-editor')!)!.state.doc.toString()

it('brings kept typing back only to the note of the same notes folder', async () => {
  const notify = vi.fn()
  await showNote(notify)
  writeNote.mockRejectedValueOnce(new Error('The folder is read-only.'))
  act(() => EditorView.findFromDOM(host.querySelector('.cm-editor')!)!.dispatch({ changes: { from: 5, insert: ' kept' } }))
  await leave()
  await vi.waitFor(() => expect(notify).toHaveBeenCalled())

  window.api.notesFolder = () => Promise.resolve('/Other notes')
  await showNote()
  expect(editorText()).toBe('first')
  await leave()
  expect(onDisk).toBe('first')

  window.api.notesFolder = () => Promise.resolve('/Notes')
  await showNote()
  await vi.waitFor(() => expect(onDisk).toBe('first kept'))
})

it('does not bring back typing from a failed save once newer text was saved', async () => {
  const notify = vi.fn()
  await showNote(notify)
  let fail!: () => void
  writeNote.mockImplementationOnce(() => new Promise<string>((_resolve, reject) => (fail = () => reject(new Error('Disk full.')))))
  act(() => EditorView.findFromDOM(host.querySelector('.cm-editor')!)!.dispatch({ changes: { from: 5, insert: ' old' } }))
  await leave()

  await showNote()
  act(() => EditorView.findFromDOM(host.querySelector('.cm-editor')!)!.dispatch({ changes: { from: 5, insert: ' newer' } }))
  await leave()
  await vi.waitFor(() => expect(onDisk).toBe('first newer'))
  await act(async () => {
    fail()
    await Promise.resolve()
  })

  await showNote()
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50))
  })
  expect(editorText()).toBe('first newer')
  expect(onDisk).toBe('first newer')
})

it('keeps kept typing for the next time when the note is left before it has loaded', async () => {
  const notify = vi.fn()
  await showNote(notify)
  writeNote.mockRejectedValueOnce(new Error('The folder is read-only.'))
  act(() => EditorView.findFromDOM(host.querySelector('.cm-editor')!)!.dispatch({ changes: { from: 5, insert: ' kept' } }))
  await leave()
  await vi.waitFor(() => expect(notify).toHaveBeenCalled())

  let read!: () => void
  window.api.readNote = () => new Promise<string>((resolve) => (read = () => resolve(onDisk)))
  await showNote()
  await leave()
  await act(async () => {
    read()
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
  expect(onDisk).toBe('first')

  window.api.readNote = () => Promise.resolve(onDisk)
  await showNote()
  await vi.waitFor(() => expect(onDisk).toBe('first kept'))
})

const keepTyping = async (): Promise<void> => {
  const notify = vi.fn()
  await showNote(notify)
  writeNote.mockRejectedValueOnce(new Error('The folder is read-only.'))
  act(() => EditorView.findFromDOM(host.querySelector('.cm-editor')!)!.dispatch({ changes: { from: 5, insert: ' kept' } }))
  await leave()
  await vi.waitFor(() => expect(notify).toHaveBeenCalled())
  writeNote.mockClear()
}
const makesNotes = () => vi.fn((folder: string, name: string) => Promise.resolve(folder ? `${folder}/${name}.md` : `${name}.md`))

it('saves kept typing as a note of its own when the note changed since, and shows the note as it is', async () => {
  await keepTyping()
  onDisk = 'changed elsewhere'
  const createNote = makesNotes()
  window.api.createNote = createNote
  const listed = vi.fn()
  const stop = onNotesChanged(listed)
  const notify = vi.fn()
  await showNote(notify)
  await vi.waitFor(() => expect(writeNote).toHaveBeenCalledWith('A (not saved).md', 'first kept'))
  stop()
  expect(createNote).toHaveBeenCalledWith('', 'A (not saved)')
  expect(writeNote).not.toHaveBeenCalledWith('A.md', expect.anything(), expect.anything())
  expect(onDisk).toBe('changed elsewhere')
  expect(editorText()).toBe('changed elsewhere')
  expect(listed).toHaveBeenCalled()
  expect(notify).toHaveBeenCalledWith('“A” changed elsewhere, so your unsaved typing is in “A (not saved)”.')
})

it('numbers the note for kept typing when one of that name is there', async () => {
  await keepTyping()
  onDisk = 'changed elsewhere'
  const createNote = makesNotes()
  window.api.createNote = createNote
  window.api.noteTree = () => Promise.resolve([{ kind: 'note', path: 'A (not saved).md', name: 'A (not saved)' }])
  await showNote()
  await vi.waitFor(() => expect(writeNote).toHaveBeenCalledWith('A (not saved 2).md', 'first kept'))
  expect(createNote).toHaveBeenCalledWith('', 'A (not saved 2)')
})

it('keeps the kept typing for the next time when its own note cannot be made either', async () => {
  await keepTyping()
  onDisk = 'changed elsewhere'
  window.api.createNote = vi.fn(() => Promise.reject(new Error('The folder is read-only.')))
  const notify = vi.fn()
  await showNote(notify)
  await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(expect.stringContaining('The folder is read-only.'), 'error'))
  expect(editorText()).toBe('changed elsewhere')
  await leave()

  const createNote = makesNotes()
  window.api.createNote = createNote
  await showNote()
  await vi.waitFor(() => expect(writeNote).toHaveBeenCalledWith('A (not saved).md', 'first kept'))
  expect(onDisk).toBe('changed elsewhere')
})

it('keeps set-aside typing when the note is typed in and saved before it opens again', async () => {
  await keepTyping()
  onDisk = 'changed elsewhere'
  window.api.createNote = vi.fn(() => Promise.reject(new Error('Disk full.')))
  const notify = vi.fn()
  await showNote(notify)
  await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(expect.stringContaining('Disk full.'), 'error'))
  act(() => EditorView.findFromDOM(host.querySelector('.cm-editor')!)!.dispatch({ changes: { from: 17, insert: ' more' } }))
  await expect(saveOpenNote()).resolves.toBeUndefined()
  expect(onDisk).toBe('changed elsewhere more')
  await leave()

  window.api.createNote = makesNotes()
  await showNote()
  await vi.waitFor(() => expect(writeNote).toHaveBeenCalledWith('A (not saved).md', 'first kept'))
  expect(onDisk).toBe('changed elsewhere more')
})

it('gives each piece of set-aside typing a note of its own', async () => {
  await keepTyping()
  onDisk = 'changed elsewhere'
  window.api.createNote = vi.fn(() => Promise.reject(new Error('Disk full.')))
  const notify = vi.fn()
  await showNote(notify)
  await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(expect.stringContaining('Disk full.'), 'error'))
  writeNote.mockRejectedValueOnce(new Error('The folder is read-only.'))
  act(() => EditorView.findFromDOM(host.querySelector('.cm-editor')!)!.dispatch({ changes: { from: 17, insert: ' again' } }))
  await leave()
  await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(expect.stringContaining('could not be saved: The folder is read-only.'), 'error'))

  onDisk = 'changed twice'
  const createNote = makesNotes()
  window.api.createNote = createNote
  await showNote()
  await vi.waitFor(() => expect(createNote).toHaveBeenCalledTimes(2))
  await vi.waitFor(() => expect(writeNote).toHaveBeenCalledWith('A (not saved 2).md', expect.anything()))
  expect(createNote.mock.calls.map(([, name]) => name)).toEqual(['A (not saved)', 'A (not saved 2)'])
  expect(writeNote.mock.calls.filter(([path]) => path !== 'A.md').map(([, text]) => text).sort()).toEqual(['changed elsewhere again', 'first kept'])
  expect(onDisk).toBe('changed twice')
})

it('has the notes listed again when a link makes a new note', async () => {
  onDisk = 'first\n\n[[New one]]'
  const createNote = vi.fn(() => Promise.resolve('New one.md'))
  window.api.createNote = createNote
  const listed = vi.fn()
  const stop = onNotesChanged(listed)
  await open()
  listed.mockClear()
  act(() => void host.querySelector('[data-note]')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })))
  await vi.waitFor(() => expect(listed).toHaveBeenCalledOnce())
  stop()
  expect(createNote).toHaveBeenCalledWith('', 'New one')
})

it('stops a move of the open note when its typing cannot be saved', async () => {
  await showNote()
  writeNote.mockRejectedValueOnce(new Error('The folder is read-only.'))
  act(() => EditorView.findFromDOM(host.querySelector('.cm-editor')!)!.dispatch({ changes: { from: 5, insert: ' typed' } }))
  await expect(saveOpenNote()).rejects.toThrow('could not be saved')
  await expect(saveOpenNote()).resolves.toBeUndefined()
  expect(onDisk).toBe('first typed')
})

it('lets the open note be moved again once its unsaved typing is undone after a failed save', async () => {
  await showNote()
  const view = EditorView.findFromDOM(host.querySelector('.cm-editor')!)!
  writeNote.mockRejectedValue(new Error('The folder is read-only.'))
  act(() => view.dispatch({ changes: { from: 5, insert: ' typed' } }))
  await expect(saveOpenNote()).rejects.toThrow('could not be saved')
  act(() => view.dispatch({ changes: { from: 5, to: 11 } }))
  await expect(saveOpenNote()).resolves.toBeUndefined()
  expect(onDisk).toBe('first')
  expect(writeNote).toHaveBeenCalledOnce()
})

it('writes the note again when a failed save damaged the file and the typing is undone', async () => {
  await showNote()
  const view = EditorView.findFromDOM(host.querySelector('.cm-editor')!)!
  writeNote.mockImplementationOnce(() => {
    onDisk = 'fir'
    return Promise.reject(new Error('Disk full.'))
  })
  act(() => view.dispatch({ changes: { from: 5, insert: ' typed' } }))
  await expect(saveOpenNote()).rejects.toThrow('could not be saved')
  act(() => view.dispatch({ changes: { from: 5, to: 11 } }))
  await expect(saveOpenNote()).resolves.toBeUndefined()
  expect(writeNote).toHaveBeenLastCalledWith('A.md', 'first', undefined)
  expect(onDisk).toBe('first')
})

it('saves one text after another, so an older one never lands after a newer one', async () => {
  await showNote()
  const view = EditorView.findFromDOM(host.querySelector('.cm-editor')!)!
  let finish!: () => void
  writeNote.mockImplementationOnce((_path, text) => new Promise<string>((resolve) => (finish = () => {
    onDisk = text
    resolve(text)
  })))
  act(() => view.dispatch({ changes: { from: 5, insert: ' one' } }))
  const first = saveOpenNote()
  act(() => view.dispatch({ changes: { from: 9, insert: ' two' } }))
  const second = saveOpenNote()
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)))
  expect(writeNote).toHaveBeenCalledOnce()
  finish()
  await act(() => Promise.all([first, second]).then(() => {}))
  expect(onDisk).toBe('first one two')
})

it('shows what a sync wrote under unsaved typing together with the typing', async () => {
  onDisk = 'one\ntwo'
  const view = await open()
  writeNote.mockImplementationOnce((_path, text, base) => {
    expect([text, base]).toEqual(['one typed\ntwo', 'one\ntwo'])
    onDisk = 'one typed\ntwo synced'
    return Promise.resolve(onDisk)
  })
  act(() => view.dispatch({ changes: { from: 3, insert: ' typed' }, userEvent: 'input.type' }))
  await act(() => saveOpenNote())
  expect(view.state.doc.toString()).toBe('one typed\ntwo synced')
  act(() => view.dispatch({ changes: { from: 0, insert: 'x' }, userEvent: 'input.type' }))
  await act(() => saveOpenNote())
  expect(writeNote).toHaveBeenLastCalledWith('A.md', 'xone typed\ntwo synced', 'one typed\ntwo synced')
})

it('lists the notes that link here with their line as plain text', async () => {
  window.api.noteBacklinks = () => Promise.resolve([{ path: 'B.md', name: 'B', line: '- needs **non-negative** weights, see [[A]]' }])
  await open()
  expect(host.querySelector('[aria-label="Linked from"]')?.textContent).toContain('needs non-negative weights, see A')
  expect(host.querySelector('[aria-label="Linked from"]')?.textContent).not.toContain('*')
})

const treeOf = (...names: string[]): unknown => names.map((name) => ({ kind: 'note', name, path: `${name}.md` }))
const linkTo = (note: string): HTMLElement => host.querySelector<HTMLElement>(`[data-note="${note}"]`)!

it('shows which links lead to no note, and follows the notes that come and go', async () => {
  onDisk = 'See [[B]], [[C#Part]] and [[#Part]].'
  let tree = treeOf('A', 'B')
  Object.assign(window.api, { noteTree: () => Promise.resolve(tree) })
  await open()
  const missing = (): (string | undefined)[] => [...host.querySelectorAll<HTMLElement>('[data-note][title]')].map((link) => link.dataset.note)
  expect(missing()).toEqual(['C'])
  expect(linkTo('C').title).toBe('There is no note “C” yet')
  tree = treeOf('A', 'C')
  await act(() => {
    notesChangedElsewhere()
    return Promise.resolve()
  })
  expect(missing()).toEqual(['B'])
})

const followLinkToMissingNote = async (readNew: () => Promise<string>) => {
  onDisk = 'See [[C]].'
  const deleteNote = vi.fn(() => Promise.resolve(1))
  const readNote = (path: string): Promise<string> => (path === 'C.md' ? readNew() : Promise.resolve(onDisk))
  Object.assign(window.api, { noteTree: () => Promise.resolve(treeOf('A')), createNote: () => Promise.resolve('C.md'), readNote, deleteNote })
  const notify = vi.fn<(message: string, kind?: string, undo?: () => Promise<void>) => void>()
  const onOpenNote = vi.fn()
  const onMoved = vi.fn()
  await act(() => Promise.resolve(root.render(<Note path="A.md" name="A" notify={notify} onOpenNote={onOpenNote} onMoved={onMoved} />)))
  await act(async () => {
    linkTo('C').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }))
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
  const [message, , undo] = notify.mock.lastCall!
  return { message, undo: undo!, deleteNote, onOpenNote, onMoved }
}

it('makes the note of a link, and undo puts it in the Trash and goes back', async () => {
  const { message, undo, deleteNote, onOpenNote, onMoved } = await followLinkToMissingNote(() => Promise.resolve(''))
  expect(onOpenNote).toHaveBeenCalledExactlyOnceWith('C.md')
  expect(message).toBe('Created the note “C”')
  await act(() => undo())
  expect(deleteNote).toHaveBeenCalledExactlyOnceWith('C.md')
  expect(onMoved).toHaveBeenCalledExactlyOnceWith('C.md', null)
  expect(onOpenNote).toHaveBeenLastCalledWith('A.md')
})

it('keeps the note of a link on undo once something is written in it', async () => {
  const { undo, deleteNote, onOpenNote, onMoved } = await followLinkToMissingNote(() => Promise.resolve('My text'))
  await expect(undo()).rejects.toThrow('“C” has text in it now, so it stays')
  expect(deleteNote).not.toHaveBeenCalled()
  expect(onMoved).not.toHaveBeenCalled()
  expect(onOpenNote).toHaveBeenCalledExactlyOnceWith('C.md')
})
