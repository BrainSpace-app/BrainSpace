// @vitest-environment happy-dom
import { EditorView } from '@codemirror/view'
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ignoreSelectionChange } from './codeMirrorTesting'
import { CompletionContext } from '@codemirror/autocomplete'
import { MarkdownEditor, slashCommands } from './MarkdownEditor'
import styles from '../css/MarkdownEditor.module.css'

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

it('styles inline marks and code blocks in a note with a heading', async () => {
  show('# Cells\n**bold** *italic* `code`\n```js\nconst a = 1\n```')
  const styled = (name: string): string[] => [...host.querySelectorAll(`.tok-${name}`)].map((part) => part.textContent ?? '')
  expect(styled('heading')).toContain('Cells')
  expect(styled('strong')).toEqual(['bold'])
  expect(styled('emphasis')).toEqual(['italic'])
  expect(host.querySelector(`.${styles.inlineCode}`)?.textContent).toBe('code')
  await vi.waitFor(() => expect(styled('keyword')).toEqual(['const']))
})

it.each(['', '# Cells\n'])('strikes text through after %j', (before) => {
  show(`${before}Some ~~struck~~ text`)
  expect(host.querySelector('.tok-strikethrough')?.textContent).toBe('struck')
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

it('makes headings and tasks from the keyboard', async () => {
  const view = show('Title\n- item\nplain')
  await caret(view, 2)
  key(view, '2', { ...mod, altKey: true })
  expect(view.state.doc.toString()).toBe('## Title\n- item\nplain')
  key(view, '1', { ...mod, altKey: true })
  expect(view.state.doc.toString()).toBe('# Title\n- item\nplain')
  key(view, '1', { ...mod, altKey: true })
  expect(view.state.doc.toString()).toBe('Title\n- item\nplain')
  await caret(view, 'Title\n- it'.length, view.state.doc.length)
  key(view, 'Enter', mod)
  expect(view.state.doc.toString()).toBe('Title\n- [ ] item\n- [ ] plain')
  key(view, 'Enter', mod)
  expect(view.state.doc.toString()).toBe('Title\n- [x] item\n- [x] plain')
})

it('offers blocks after a / at the start of a line only', () => {
  const view = show('/ta\nnot here /ta\n```\n/ta\n```')
  const at = (pos: number) => slashCommands(new CompletionContext(view.state, pos, false))
  expect(at('/ta\nnot here /ta'.length)).toBeNull()
  expect(at(view.state.doc.length - 4)).toBeNull()
  const offered = at(3)!
  expect(offered.options.map((o) => o.displayLabel)).toContain('Table')
  const table = offered.options.find((o) => o.displayLabel === 'Task')!
  act(() => { (table.apply as (view: EditorView, completion: unknown, from: number, to: number) => void)(view, table, offered.from, 3) })
  expect(view.state.doc.line(1).text).toBe('- [ ] ')
  expect(view.state.selection.main.head).toBe(6)
})

it('shows formulas set, and their source around the caret', async () => {
  const view = show('Energy $E = mc^2$ costs $5 and $10.\n\n$$\n\\int x\n$$')
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
  const formulas = [...host.querySelectorAll<HTMLElement>('[data-math]')]
  expect(formulas.map((f) => f.title)).toEqual(['E = mc^2', '\\int x'])
  expect(formulas[1].className).toContain('display')
  expect(shown()[0]).toContain('costs $5 and $10.')
  await caret(view, 10)
  expect(shown()[0]).toContain('$E = mc^2$')
  expect(host.querySelectorAll('[data-math]')).toHaveLength(1)
  await caret(view, view.state.doc.length - 3)
  expect(shown().join('\n')).toContain('\\int x')
  expect(host.querySelectorAll('[data-math]')).toHaveLength(2)
})

it('keeps an image in view while its source is edited', async () => {
  function Editor() {
    return <MarkdownEditor text={'![a](pic.png)'} onChange={changed} onBlur={blurred} imageSrc={() => 'http://media/notes/pic.png'} />
  }
  act(() => root.render(<Editor />))
  const view = EditorView.findFromDOM(host.querySelector('.cm-editor')!)!
  expect(shown()).toEqual([''])
  await caret(view, 3)
  expect(shown()).toEqual(['![a](pic.png)'])
  expect(host.querySelectorAll('img[alt="a"]')).toHaveLength(1)
})

it('loads images only from where the note says they may', () => {
  function Editor() {
    return <MarkdownEditor text={'![a](pic.png) ![b](javascript:alert(1))'} onChange={changed} onBlur={blurred}
      imageSrc={(address) => (address === 'pic.png' ? 'http://media/notes/pic.png' : '')} />
  }
  act(() => root.render(<Editor />))
  expect([...host.querySelectorAll('img[alt]')].map((image) => image.getAttribute('src'))).toEqual(['http://media/notes/pic.png'])
})

it('highlights ==text== and shows its marks around the caret', async () => {
  const view = show('a ==marked **word**== here')
  expect(shown()).toEqual(['a marked word here'])
  expect(host.querySelector('[class*="highlight"]')?.textContent).toBe('marked word')
  await caret(view, 5)
  expect(shown()).toEqual(['a ==marked word== here'])
})

it('pairs backticks and brackets as they are typed', async () => {
  const view = show('')
  await caret(view, 0)
  type(view, '`')
  expect(view.state.doc.toString()).toBe('``')
  type(view, 'x')
  type(view, '`')
  expect(view.state.doc.toString()).toBe('`x`')
  expect(view.state.selection.main.head).toBe(3)
  type(view, ' ')
  type(view, '(')
  expect(view.state.doc.toString()).toBe('`x` ()')
})

it('starts a code block from three backticks', async () => {
  const view = show('')
  await caret(view, 0)
  type(view, '`')
  type(view, '`')
  type(view, '`')
  expect(view.state.doc.toString()).toBe('```')
  expect(view.state.selection.main.head).toBe(3)
})

it('shows callouts as boxes with their type as title', async () => {
  const view = show('> [!warning]\n> Mind the gap\n\n> [!tip] Short way\n> Take the bridge')
  await act(async () => {})
  expect(shown()).toEqual(['Warning', 'Mind the gap', '', 'Short way', 'Take the bridge'])
  expect([...host.querySelectorAll('[data-tone]')].map((line) => line.getAttribute('data-tone'))).toEqual(['hard', 'hard', 'good', 'good'])
  expect(host.querySelectorAll('svg')).toHaveLength(2)
  await caret(view, 3)
  expect(shown()[0]).toBe('> [!warning]')
})


it('does not take runs of three = for highlight marks', () => {
  show('===foo=== and x===y and a===b')
  expect(host.querySelector('[class*="highlight"]')).toBeNull()
})


it('closes a code block with three backticks', async () => {
  const view = show('```\ncode\n')
  await caret(view, view.state.doc.length)
  type(view, '`')
  type(view, '`')
  type(view, '`')
  expect(view.state.doc.toString()).toBe('```\ncode\n```')
})


it('takes only [!type] followed by a space or the line end as a callout', async () => {
  show('> [!note](https://x.org)\n\n> [!note]Title\n\n> [!a*b*] odd')
  await act(async () => {})
  expect(host.querySelectorAll('[data-tone]')).toHaveLength(0)
})


it('finds callouts inside lists and quotes, and hides all spaces before the type', async () => {
  show('- > [!warning]\n\n> > [!tip] Inner\n\n>   [!bug] Spaced')
  await act(async () => {})
  expect([...host.querySelectorAll('[data-tone]')].map((line) => line.getAttribute('data-tone'))).toEqual(['hard', 'good', 'again'])
  expect(shown()[4]).toBe('Spaced')
})

it('keeps a keystroke that comes before the window has taken the one before it', () => {
  const editorOf = (text: string) => <MarkdownEditor text={text} onChange={changed} onBlur={blurred} />
  act(() => root.render(editorOf('a')))
  const view = EditorView.findFromDOM(host.querySelector('.cm-editor')!)!
  view.dispatch({ changes: { from: 1, insert: 'b' } })
  view.dispatch({ changes: { from: 2, insert: 'c' } })
  act(() => root.render(editorOf('ab')))
  expect(view.state.doc.toString()).toBe('abc')
  act(() => root.render(editorOf('read again')))
  expect(view.state.doc.toString()).toBe('read again')
})
