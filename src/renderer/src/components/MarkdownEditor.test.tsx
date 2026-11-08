// @vitest-environment happy-dom
import { EditorView } from '@codemirror/view'
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ignoreSelectionChange } from './codeMirrorTesting'
import { MarkdownEditor } from './MarkdownEditor'

ignoreSelectionChange()

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let host: HTMLDivElement
let root: Root
let changed = vi.fn<(text: string) => void>()
let blurred = vi.fn<() => void>()
let opened = vi.fn<(name: string) => void>()
let openExternal = vi.fn<(url: string) => Promise<void>>()
beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  changed = vi.fn()
  blurred = vi.fn()
  opened = vi.fn()
  openExternal = vi.fn(() => Promise.resolve())
  Object.assign(window, { api: { openExternal } })
})
afterEach(() => { act(() => root.unmount()); host.remove() })

function show(initial: string): EditorView {
  function Editor() {
    const [text, setText] = useState(initial)
    return <MarkdownEditor text={text} onChange={(value) => { changed(value); setText(value) }} onBlur={blurred}
      noteNames={['Synapses', 'Week 1']} onOpenNote={opened} />
  }
  act(() => root.render(<Editor />))
  return EditorView.findFromDOM(host.querySelector('.cm-editor')!)!
}
const shown = (): string[] => [...host.querySelectorAll('.cm-line')].map((line) => line.textContent ?? '')
/** Focuses the editor (CodeMirror notices a little later) and puts the caret or selection there. */
const caret = async (view: EditorView, at: number, head = at): Promise<void> => {
  await act(async () => {
    view.focus()
    view.dispatch({ selection: { anchor: at, head } })
    await new Promise((resolve) => setTimeout(resolve, 30))
  })
}
const mod: KeyboardEventInit = /Mac/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true }
const key = (view: EditorView, key: string, options: KeyboardEventInit = {}): void => {
  act(() => { view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options })) })
}
const type = (view: EditorView, text: string): void => {
  act(() => {
    const { from, to } = view.state.selection.main
    if (!view.state.facet(EditorView.inputHandler).some((handle) => handle(view, from, to, text, () => view.state.update({ changes: { from, to, insert: text } })))) {
      view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: 'input.type' })
    }
  })
}

it('reads formatted and shows the Markdown only around the caret', async () => {
  const view = show('# Heading\nSome **bold** and *it*\n- item')
  expect(shown()).toEqual(['Heading', 'Some bold and it', '• item'])
  await caret(view, 3)
  expect(shown()).toEqual(['# Heading', 'Some bold and it', '• item'])
  await caret(view, 'Heading\nSome **b'.length + 2)
  expect(shown()).toEqual(['Heading', 'Some **bold** and it', '• item'])
})

it('keeps the whole note as one text and reports each change', async () => {
  const view = show('First\nSecond')
  await caret(view, 5)
  type(view, ' line')
  expect(changed).toHaveBeenLastCalledWith('First line\nSecond')
  await act(async () => {
    view.contentDOM.blur()
    await new Promise((resolve) => setTimeout(resolve, 30))
  })
  expect(blurred).toHaveBeenCalled()
})

it('continues lists and tasks on Enter', async () => {
  const view = show('- one')
  await caret(view, 5)
  key(view, 'Enter')
  expect(view.state.doc.toString()).toBe('- one\n- ')
  act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '- [ ] task' }, selection: { anchor: 10 } }))
  key(view, 'Enter')
  expect(view.state.doc.toString()).toBe('- [ ] task\n- [ ] ')
})

it('wraps the selection in formatting marks', async () => {
  const view = show('make it bold')
  await caret(view, 8, 12)
  key(view, 'b', mod)
  expect(view.state.doc.toString()).toBe('make it **bold**')
  key(view, 'b', mod)
  expect(view.state.doc.toString()).toBe('make it bold')
  await caret(view, 0, 4)
  type(view, '_')
  expect(view.state.doc.toString()).toBe('_make_ it bold')
})

it('checks a task with a click on its box', () => {
  const view = show('- [ ] buy milk')
  const box = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!
  expect(box.checked).toBe(false)
  act(() => { box.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })) })
  expect(view.state.doc.toString()).toBe('- [x] buy milk')
  expect(host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(true)
})

it('opens note links and web links on a click', () => {
  show('See [[Week 1|the first week]] and [docs](https://example.com).')
  expect(shown()).toEqual(['See the first week and docs.'])
  act(() => { host.querySelector('[data-note]')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })) })
  expect(opened).toHaveBeenCalledWith('Week 1')
  act(() => { host.querySelector('[data-href]')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })) })
  expect(openExternal).toHaveBeenCalledWith('https://example.com')
})

it('shows tables formatted and fences without their marks', async () => {
  show('| A | B |\n| - | - |\n| 1 | 2 |\n\n```js\nconst n = 1\n```')
  await act(async () => {})
  expect(host.querySelectorAll('table tbody tr')).toHaveLength(1)
  expect(shown().join('\n')).not.toContain('```')
  expect(shown().join('\n')).toContain('const n = 1')
})
