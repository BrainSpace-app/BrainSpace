import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { indentUnit, syntaxHighlighting, syntaxTree } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import { EditorSelection, EditorState, Prec, Transaction } from '@codemirror/state'
import { drawSelection, dropCursor, EditorView, keymap, placeholder, type Command } from '@codemirror/view'
import { classHighlighter, tagHighlighter, tags } from '@lezer/highlight'
import { useEffect, useRef } from 'react'
import { safeHref } from '../markdown'
import { matchPdfClipboard } from '../pdfClipboard'
import { pdfSnippetMarkdown } from '../../../shared/pdfs'
import { highlightSyntax, livePreview, mathSyntax, notesListed, wikiLinks } from './livePreview'
import styles from '../css/MarkdownEditor.module.css'

// classHighlighter has no class for strikethrough
const strikethroughHighlighter = tagHighlighter([{ tag: tags.strikethrough, class: 'tok-strikethrough' }])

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

const WRAPPING = new Set(['*', '_', '`', '~', '=', '$'])

const inCodeBlock = (state: EditorState, pos: number): boolean => {
  for (let node: ReturnType<ReturnType<typeof syntaxTree>['resolveInner']> | null = syntaxTree(state).resolveInner(pos, -1); node; node = node.parent) {
    if (node.name === 'FencedCode' || node.name === 'CodeBlock') return true
  }
  return false
}

/** A backtick typed on a code block's fence line goes in alone, so the closing fence gets three, not a pair. */
const plainFenceBacktick = Prec.high(EditorView.inputHandler.of((view, from, to, typed) => {
  if (typed !== '`' || from !== to) return false
  const line = view.state.doc.lineAt(from)
  if (!/^\s*`*$/.test(view.state.sliceDoc(line.from, from)) || !inCodeBlock(view.state, from)) return false
  view.dispatch({ changes: { from, insert: typed }, selection: { anchor: from + 1 }, userEvent: 'input.type' })
  return true
}))

/** Rewrites the start of every line the selection touches; `prefix` gets the line's text after its indentation. */
const changeLines = (prefix: (text: string) => { remove: number; insert: string }): Command => (view) => {
  const { state } = view
  const seen = new Set<number>()
  const changes: { from: number; to: number; insert: string }[] = []
  for (const range of state.selection.ranges) {
    for (let pos = range.from; pos <= range.to;) {
      const line = state.doc.lineAt(pos)
      pos = line.to + 1
      if (seen.has(line.from)) continue
      seen.add(line.from)
      const indent = /^\s*/.exec(line.text)![0].length
      const { remove, insert } = prefix(line.text.slice(indent))
      changes.push({ from: line.from + indent, to: line.from + indent + remove, insert })
    }
  }
  const set = state.changes(changes)
  view.dispatch({ changes: set, selection: state.selection.map(set, 1), scrollIntoView: true, userEvent: 'input' })
  return true
}

/** Makes the lines headings of this level, or plain text again when they already are. */
const heading = (level: number): Command => changeLines((text) => {
  const marks = /^(#{1,6})\s+/.exec(text) ?? /^(#{1,6})$/.exec(text)
  return { remove: marks?.[0].length ?? 0, insert: marks?.[1].length === level ? '' : `${'#'.repeat(level)} ` }
})

/** A line becomes a task; a task is checked or unchecked. */
const toggleTask: Command = changeLines((text) => {
  const task = /^(?:[-*+]|\d+[.)]) \[([ xX])\]/.exec(text)
  if (task) return { remove: task[0].length, insert: `${task[0].slice(0, -3)}[${task[1] === ' ' ? 'x' : ' '}]` }
  const item = /^(?:[-*+]|\d+[.)]) /.exec(text)
  return item ? { remove: item[0].length, insert: `${item[0]}[ ] ` } : { remove: 0, insert: '- [ ] ' }
})

/** What `/` at the start of a line offers. `select` is the part of `insert` left selected, else the caret goes to its end. */
const BLOCKS: { label: string; insert: string; select?: [number, number] }[] = [
  { label: 'Heading 1', insert: '# ' },
  { label: 'Heading 2', insert: '## ' },
  { label: 'Heading 3', insert: '### ' },
  { label: 'Bullet list', insert: '- ' },
  { label: 'Numbered list', insert: '1. ' },
  { label: 'Task', insert: '- [ ] ' },
  { label: 'Quote', insert: '> ' },
  { label: 'Code block', insert: '```\n\n```', select: [4, 4] },
  { label: 'Table', insert: '| Column | Column |\n| --- | --- |\n|  |  |', select: [2, 8] },
  { label: 'Formula', insert: '$$\n\n$$', select: [3, 3] },
  { label: 'Divider', insert: '---\n' }
]

export function slashCommands(cx: CompletionContext): CompletionResult | null {
  const typed = cx.matchBefore(/\/[\w ]*/)
  if (!typed) return null
  const line = cx.state.doc.lineAt(cx.pos)
  if (cx.state.sliceDoc(line.from, typed.from).trim()) return null
  if (inCodeBlock(cx.state, cx.pos)) return null
  return {
    from: typed.from,
    validFor: /^\/[\w ]*$/,
    options: BLOCKS.map(({ label, insert, select }) => ({
      label: `/${label}`,
      displayLabel: label,
      type: 'text',
      apply: (view: EditorView, _: unknown, from: number, to: number) => {
        const [anchor, head] = select ?? [insert.length, insert.length]
        view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + anchor, head: from + head }, scrollIntoView: true, userEvent: 'input' })
      }
    }))
  }
}

const imagesOf = (data: DataTransfer | null): File[] => [...(data?.files ?? [])].filter((file) => file.type.startsWith('image/'))

const noteLinks = (names: () => string[], pdfs: () => string[]) => (cx: CompletionContext): CompletionResult | null => {
  const typed = cx.matchBefore(/\[\[[^[\]|\n]*/)
  if (!typed) return null
  const noteOptions = names().map((name) => ({
    label: name,
    type: 'text',
    apply: (view: EditorView, _: unknown, from: number, to: number) => {
      const closed = view.state.sliceDoc(to, to + 2) === ']]'
      view.dispatch({ changes: { from, to, insert: closed ? name : `${name}]]` }, selection: { anchor: from + name.length + 2 } })
    }
  }))
  const pdfOptions = pdfs().map((pdfPath) => {
    const base = pdfPath.split('/').at(-1)?.replace(/\.pdf$/i, '') ?? pdfPath
    const insertText = `pdf:${pdfPath}#page=1|${base} · p. 1`
    return {
      label: `pdf:${pdfPath}`,
      displayLabel: `PDF: ${base}`,
      type: 'text',
      apply: (view: EditorView, _: unknown, from: number, to: number) => {
        const closed = view.state.sliceDoc(to, to + 2) === ']]'
        view.dispatch({
          changes: { from, to, insert: closed ? insertText : `${insertText}]]` },
          selection: { anchor: from + insertText.length + 2 }
        })
      }
    }
  })
  return {
    from: typed.from + 2,
    validFor: /^[^[\]|\n]*$/,
    options: [...noteOptions, ...pdfOptions]
  }
}

const MAX_PENDING = 50
const anyNote = (): boolean => true

export function MarkdownEditor({ text, onChange, onBlur, onSave = () => {}, noteNames = [], pdfPaths = [], onOpenNote = () => {}, noteExists = anyNote, imageSrc = safeHref, onImage, line, onEditor }: {
  text: string
  onChange: (text: string, isRemote: boolean) => void
  onBlur: () => void
  /** ⌘S */
  onSave?: () => void
  noteNames?: string[]
  pdfPaths?: string[]
  onOpenNote?: (name: string) => void
  noteExists?: (link: string) => boolean
  /** Where an image's address in the note loads from; '' when it may not load. */
  imageSrc?: (address: string) => string
  /** Keeps a pasted or dropped image and gives its address for the note; null when it could not be kept. */
  onImage?: (file: File) => Promise<string | null>
  /** The line to show and put the caret on (from 1), e.g. a search result's. */
  line?: number | null
  /** The editor view once it exists, and null when it is gone. */
  onEditor?: (view: EditorView | null) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const latest = useRef({ text, onChange, onBlur, onSave, noteNames, pdfPaths, onOpenNote, noteExists, imageSrc, onImage, onEditor })
  latest.current = { text, onChange, onBlur, onSave, noteNames, pdfPaths, onOpenNote, noteExists, imageSrc, onImage, onEditor }
  // the texts sent but not yet back as `text`: a render can bring an older one of them while typing goes on (#207)
  const pending = useRef<string[]>([])

  const addImages = (editor: EditorView, files: File[], at: number): boolean => {
    const keep = latest.current.onImage
    if (!keep || !files.length) return false
    void (async () => {
      let pos = at
      for (const file of files) {
        const address = await keep(file)
        if (address === null || !editor.dom.isConnected) continue
        const insert = `![](${/\s/.test(address) ? `<${address}>` : address})\n`
        pos = Math.min(pos, editor.state.doc.length)
        editor.dispatch({ changes: { from: pos, insert }, selection: { anchor: pos + insert.length }, scrollIntoView: true, userEvent: 'input.paste' })
        pos += insert.length
      }
    })()
    return true
  }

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
          markdown({ base: markdownLanguage, codeLanguages: languages, extensions: [wikiLinks, mathSyntax, highlightSyntax] }),
          syntaxHighlighting(classHighlighter),
          syntaxHighlighting(strikethroughHighlighter),
          closeBrackets(),
          plainFenceBacktick,
          markdownLanguage.data.of({ closeBrackets: { brackets: ['(', '[', '{', "'", '"', '`'] } }),
          autocompletion({ override: [noteLinks(() => latest.current.noteNames, () => latest.current.pdfPaths), slashCommands], icons: false }),
          search({ top: true }),
          highlightSelectionMatches(),
          placeholder('Start writing…'),
          EditorView.contentAttributes.of({ 'aria-label': 'Note content', spellcheck: 'true', autocorrect: 'on' }),
          livePreview((name) => latest.current.onOpenNote(name), (address) => latest.current.imageSrc(address), (link) => latest.current.noteExists(link)),
          EditorView.inputHandler.of((v, _from, _to, typed) =>
            WRAPPING.has(typed) && v.state.selection.ranges.some((r) => !r.empty) ? wrap(typed, false)(v) : false),
          EditorView.domEventHandlers({
            drop(e, v) {
              const files = imagesOf(e.dataTransfer)
              if (!files.length || !latest.current.onImage) return false
              e.preventDefault()
              return addImages(v, files, v.posAtCoords({ x: e.clientX, y: e.clientY }) ?? v.state.selection.main.head)
            },
            paste(e, v) {
              const pasted = e.clipboardData?.getData('text/plain') ?? ''
              const pdfSnippet = matchPdfClipboard(pasted)
              if (pdfSnippet) {
                e.preventDefault()
                const at = v.state.selection.main.from
                const to = v.state.selection.main.to
                void (async () => {
                  let image: string | null = null
                  if (pdfSnippet.image && latest.current.onImage) {
                    const file = new File([new Uint8Array(pdfSnippet.image.bytes)], `pdf-p${pdfSnippet.page}.png`, { type: 'image/png' })
                    image = (await latest.current.onImage(file)) ?? null
                  }
                  if (!v.dom.isConnected) return
                  const insert = `${pdfSnippetMarkdown({ path: pdfSnippet.pdfPath, page: pdfSnippet.page, annotationId: pdfSnippet.annotationId, image, quote: pdfSnippet.quote, comment: pdfSnippet.comment })}\n`
                  const safeFrom = Math.min(at, v.state.doc.length)
                  const safeTo = Math.min(to, v.state.doc.length)
                  v.dispatch({
                    changes: { from: safeFrom, to: safeTo, insert },
                    selection: { anchor: safeFrom + insert.length },
                    scrollIntoView: true,
                    userEvent: 'input.paste'
                  })
                })()
                return true
              }
              if (addImages(v, imagesOf(e.clipboardData), v.state.selection.main.to)) {
                e.preventDefault()
                return true
              }
              const trimmed = pasted.trim()
              const { main } = v.state.selection
              if (main.empty || !/^https?:\/\/\S+$/.test(trimmed)) return false
              e.preventDefault()
              v.dispatch({ changes: { from: main.from, to: main.to, insert: `[${v.state.sliceDoc(main.from, main.to)}](${trimmed})` }, userEvent: 'input.paste' })
              return true
            }
          }),
          keymap.of([
            { key: 'Mod-b', run: wrap('**') },
            { key: 'Mod-i', run: wrap('*') },
            { key: 'Mod-Shift-x', run: wrap('~~') },
            { key: 'Mod-e', run: wrap('`') },
            { key: 'Mod-k', run: insertLink },
            { key: 'Mod-Alt-1', run: heading(1) },
            { key: 'Mod-Alt-2', run: heading(2) },
            { key: 'Mod-Alt-3', run: heading(3) },
            { key: 'Mod-Enter', run: toggleTask },
            { key: 'Mod-s', run: () => { latest.current.onSave(); return true } },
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
              pending.current.push(value)
              if (pending.current.length > MAX_PENDING) pending.current.shift()
              latest.current.onChange(value, update.transactions.every((tr) => !tr.docChanged || tr.annotation(Transaction.remote) === true))
            }
            if (update.focusChanged && !update.view.hasFocus) latest.current.onBlur()
          })
        ]
      })
    })
    view.current = editor
    latest.current.onEditor?.(editor)
    if (!latest.current.text) editor.focus()
    return () => {
      latest.current.onEditor?.(null)
      editor.destroy()
    }
  }, [])

  // the note was read again from disk: show what it holds now
  useEffect(() => {
    const editor = view.current
    if (!editor) return
    const sent = pending.current.indexOf(text)
    if (sent >= 0) return void pending.current.splice(0, sent + 1)
    pending.current = []
    if (editor.state.doc.toString() === text) return
    const anchor = Math.min(editor.state.selection.main.anchor, text.length)
    editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: text }, selection: { anchor }, annotations: Transaction.addToHistory.of(false) })
  }, [text])

  useEffect(() => view.current?.dispatch({ effects: notesListed.of(null) }), [noteExists])

  useEffect(() => {
    const editor = view.current
    if (!editor || !line) return
    const at = editor.state.doc.line(Math.min(Math.max(line, 1), editor.state.doc.lines)).from
    editor.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) })
    editor.focus()
  }, [line])

  return <div ref={host} className={styles.editor} />
}
