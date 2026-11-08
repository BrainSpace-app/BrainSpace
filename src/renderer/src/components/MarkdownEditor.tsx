import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { indentUnit, syntaxHighlighting } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import { EditorSelection, EditorState, Transaction } from '@codemirror/state'
import { drawSelection, dropCursor, EditorView, keymap, placeholder, type Command } from '@codemirror/view'
import { classHighlighter } from '@lezer/highlight'
import { useEffect, useRef } from 'react'
import { livePreview, wikiLinks } from './livePreview'
import styles from '../css/MarkdownEditor.module.css'

const wrap = (mark: string, toggle = true): Command => (view) => {
  view.dispatch(view.state.changeByRange((range) => {
    const n = mark.length
    if (toggle && view.state.sliceDoc(range.from - n, range.from) === mark && view.state.sliceDoc(range.to, range.to + n) === mark) {
      return {
        changes: [{ from: range.from - n, to: range.from }, { from: range.to, to: range.to + n }],
        range: EditorSelection.range(range.anchor - n, range.head - n)
      }
    }
    return {
      changes: [{ from: range.from, insert: mark }, { from: range.to, insert: mark }],
      range: EditorSelection.range(range.anchor + n, range.head + n)
    }
  }), { scrollIntoView: true, userEvent: 'input' })
  return true
}

/** `[selection]()`, with the caret where the address goes; `[]()` with the caret in the text when nothing is selected. */
const insertLink: Command = (view) => {
  view.dispatch(view.state.changeByRange((range) => {
    const text = view.state.sliceDoc(range.from, range.to)
    const caret = range.empty ? range.from + 1 : range.from + text.length + 3
    return { changes: { from: range.from, to: range.to, insert: `[${text}]()` }, range: EditorSelection.cursor(caret) }
  }), { scrollIntoView: true, userEvent: 'input' })
  return true
}

const WRAPPING = new Set(['*', '_', '`', '~', '='])

const noteLinks = (names: () => string[]) => (cx: CompletionContext): CompletionResult | null => {
  const typed = cx.matchBefore(/\[\[[^[\]|\n]*/)
  if (!typed) return null
  return {
    from: typed.from + 2,
    validFor: /^[^[\]|\n]*$/,
    options: names().map((name) => ({
      label: name,
      type: 'text',
      apply: (view: EditorView, _: unknown, from: number, to: number) => {
        const closed = view.state.sliceDoc(to, to + 2) === ']]'
        view.dispatch({ changes: { from, to, insert: closed ? name : `${name}]]` }, selection: { anchor: from + name.length + 2 } })
      }
    }))
  }
}

export function MarkdownEditor({ text, onChange, onBlur, noteNames = [], onOpenNote = () => {} }: {
  text: string
  onChange: (text: string) => void
  onBlur: () => void
  noteNames?: string[]
  onOpenNote?: (name: string) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const latest = useRef({ text, onChange, onBlur, noteNames, onOpenNote })
  latest.current = { text, onChange, onBlur, noteNames, onOpenNote }

  useEffect(() => {
    const editor = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: latest.current.text,
        extensions: [
          history(),
          drawSelection(),
          dropCursor(),
          EditorView.lineWrapping,
          EditorState.allowMultipleSelections.of(true),
          EditorState.tabSize.of(4),
          indentUnit.of('\t'),
          markdown({ base: markdownLanguage, codeLanguages: languages, extensions: [wikiLinks] }),
          syntaxHighlighting(classHighlighter),
          closeBrackets(),
          autocompletion({ override: [noteLinks(() => latest.current.noteNames)], icons: false }),
          search({ top: true }),
          highlightSelectionMatches(),
          placeholder('Start writing…'),
          EditorView.contentAttributes.of({ 'aria-label': 'Note content', spellcheck: 'true', autocorrect: 'on' }),
          livePreview((name) => latest.current.onOpenNote(name)),
          EditorView.inputHandler.of((v, _from, _to, typed) =>
            WRAPPING.has(typed) && v.state.selection.ranges.some((r) => !r.empty) ? wrap(typed, false)(v) : false),
          EditorView.domEventHandlers({
            paste(e, v) {
              const pasted = e.clipboardData?.getData('text/plain').trim() ?? ''
              const { main } = v.state.selection
              if (main.empty || !/^https?:\/\/\S+$/.test(pasted)) return false
              e.preventDefault()
              v.dispatch({ changes: { from: main.from, to: main.to, insert: `[${v.state.sliceDoc(main.from, main.to)}](${pasted})` }, userEvent: 'input.paste' })
              return true
            }
          }),
          keymap.of([
            { key: 'Mod-b', run: wrap('**') },
            { key: 'Mod-i', run: wrap('*') },
            { key: 'Mod-Shift-x', run: wrap('~~') },
            { key: 'Mod-e', run: wrap('`') },
            { key: 'Mod-k', run: insertLink },
            { key: 'Escape', run: (v) => { v.contentDOM.blur(); return true } },
            ...closeBracketsKeymap,
            ...completionKeymap,
            ...searchKeymap,
            ...historyKeymap,
            indentWithTab,
            ...defaultKeymap
          ]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              const value = update.state.doc.toString()
              latest.current.text = value
              latest.current.onChange(value)
            }
            if (update.focusChanged && !update.view.hasFocus) latest.current.onBlur()
          })
        ]
      })
    })
    view.current = editor
    if (!latest.current.text) editor.focus()
    return () => editor.destroy()
  }, [])

  // the note was read again from disk: show what it holds now
  useEffect(() => {
    const editor = view.current
    if (!editor || editor.state.doc.toString() === text) return
    const anchor = Math.min(editor.state.selection.main.anchor, text.length)
    editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: text }, selection: { anchor }, annotations: Transaction.addToHistory.of(false) })
  }, [text])

  return <div ref={host} className={styles.editor} />
}
