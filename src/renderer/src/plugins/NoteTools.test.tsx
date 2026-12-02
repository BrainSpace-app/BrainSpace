// @vitest-environment happy-dom
import { undo } from '@codemirror/commands'
import { EditorView } from '@codemirror/view'
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { BrainSpaceApi } from '../../../shared/api'
import type { NoteEditorHandle } from '../../../shared/pluginUi'
import { MarkdownEditor } from '../components/MarkdownEditor'
import { ignoreSelectionChange } from '../components/codeMirrorTesting'
import type { Notify } from '../util'
import { setPluginInfos } from './info'
import { PluginNoteTools } from './NoteTools'
import { registrationsFor, registry } from './registry'

vi.mock('../components/shadcn/button', async () => (await import('./shadcnTesting')).button)

ignoreSelectionChange()

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLElement
let root: Root
let notify: Mock<Notify>
let saved: ReturnType<typeof vi.fn<(text: string) => void>>

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  notify = vi.fn<Notify>()
  saved = vi.fn()
  window.api = { pluginUiReport: vi.fn(() => Promise.resolve()), openExternal: vi.fn() } as unknown as BrainSpaceApi
  setPluginInfos([])
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  registry.clear()
  vi.restoreAllMocks()
})

function Notes({ text }: { text: string }) {
  const [value, setValue] = useState(text)
  const [editor, setEditor] = useState<EditorView | null>(null)
  return (
    <>
      <PluginNoteTools editor={editor} path="Biology/Cells.md" notify={notify} />
      <MarkdownEditor text={value} onChange={(next) => { saved(next); setValue(next) }} onBlur={() => {}} onEditor={setEditor} />
    </>
  )
}

const show = (text: string): EditorView => {
  act(() => root.render(<Notes text={text} />))
  return EditorView.findFromDOM(host.querySelector('.cm-editor')!)!
}
const buttons = (): HTMLButtonElement[] => [...host.querySelectorAll<HTMLButtonElement>('[role="toolbar"] button')]
const click = async (label: string): Promise<void> => {
  const button = buttons().find((b) => b.getAttribute('aria-label') === label)!
  await act(() => Promise.resolve(button.click()))
}
const registerTool = (run: (editor: NoteEditorHandle) => void | Promise<void>, id = 'tool', label = 'Tool') =>
  act(() => registrationsFor('a', ['note.toolbar'], registry).noteTool({ id, label, icon: <b>i</b>, run }))

describe('the notes editor tools', () => {
  it('show nothing without a tool and one button per registered tool', () => {
    show('text')
    expect(buttons()).toHaveLength(0)
    registerTool(() => {})
    registerTool(() => {}, 'other', 'Other')
    expect(buttons().map((b) => b.getAttribute('aria-label'))).toEqual(['Tool', 'Other'])
    expect(buttons()[0].textContent).toBe('i')
  })

  it('give the tool the note’s path, its Markdown and its selection', async () => {
    const view = show('# Cells\nthe **nucleus**')
    act(() => view.dispatch({ selection: { anchor: 8, head: 11 } }))
    const seen = vi.fn<(...seen: string[]) => void>()
    registerTool((editor) => seen(editor.path, editor.text(), editor.selectedText()))
    await click('Tool')
    expect(seen).toHaveBeenCalledWith('Biology/Cells.md', '# Cells\nthe **nucleus**', 'the')
  })

  it('replace the selection through the editor, so the note is saved and the change can be undone', async () => {
    const view = show('one two three')
    act(() => view.dispatch({ selection: { anchor: 4, head: 7 } }))
    registerTool((editor) => editor.replaceSelection('2'))
    await click('Tool')
    expect(view.state.doc.toString()).toBe('one 2 three')
    expect(saved).toHaveBeenLastCalledWith('one 2 three')
    act(() => void undo(view))
    expect(view.state.doc.toString()).toBe('one two three')
  })

  it('insert at the cursor and leave the cursor after the text', async () => {
    const view = show('ab')
    act(() => view.dispatch({ selection: { anchor: 1 } }))
    registerTool((editor) => {
      editor.insertText('X')
      editor.insertText('Y')
    })
    await click('Tool')
    expect(view.state.doc.toString()).toBe('aXYb')
    expect(view.state.selection.main.head).toBe(3)
    expect(saved).toHaveBeenLastCalledWith('aXYb')
    act(() => void undo(view))
    act(() => void undo(view))
    expect(view.state.doc.toString()).toBe('ab')
  })

  it('turn a throwing or rejecting tool into a notice and leave the editor working', async () => {
    const view = show('keep')
    registerTool(() => { throw new Error('broke') }, 'throws', 'Throws')
    registerTool(() => Promise.reject(new Error('refused')), 'rejects', 'Rejects')
    await click('Throws')
    await click('Rejects')
    expect(notify).toHaveBeenCalledWith('a: broke', 'error')
    expect(notify).toHaveBeenCalledWith('a: refused', 'error')
    act(() => view.dispatch({ changes: { from: 4, insert: ' going' } }))
    expect(saved).toHaveBeenLastCalledWith('keep going')
    expect(buttons()).toHaveLength(2)
  })

  it('leave out an icon that throws while rendering, keeping the button and the editor', () => {
    const Boom = (): never => { throw new Error('icon failed') }
    act(() => registrationsFor('a', ['note.toolbar'], registry).noteTool({ id: 'x', label: 'Icon', icon: <Boom />, run: () => {} }))
    show('still here')
    expect(buttons()).toHaveLength(1)
    expect(host.querySelector('.cm-content')?.textContent).toContain('still here')
  })
})
