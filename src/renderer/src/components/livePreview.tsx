import { syntaxTree } from '@codemirror/language'
import { StateEffect, StateField, type EditorState, type Extension, type Range } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import { tags } from '@lezer/highlight'
import type { MarkdownConfig } from '@lezer/markdown'
import { createRoot } from 'react-dom/client'
import { safeHref } from '../markdown'
import { parsePdfRef } from '../../../shared/pdfs'
import { openPdfReference } from '../pdfSession'
import { calloutOf, CalloutTitle } from './callouts'
import { Markdown } from './Markdown'

type SyntaxNode = ReturnType<typeof syntaxTree>['topNode']
import styles from '../css/MarkdownEditor.module.css'

export const wikiLinks: MarkdownConfig = {
  defineNodes: [
    { name: 'WikiLink', style: tags.link },
    { name: 'WikiLinkMark', style: tags.processingInstruction }
  ],
  parseInline: [{
    name: 'WikiLink',
    before: 'Link',
    parse(cx, next, pos) {
      if (next !== 91 || cx.char(pos + 1) !== 91) return -1
      const rest = cx.slice(pos + 2, cx.end)
      const close = rest.indexOf(']]')
      if (close <= 0 || /[[\]\n]/.test(rest.slice(0, close))) return -1
      const end = pos + close + 4
      return cx.addElement(cx.elt('WikiLink', pos, end, [cx.elt('WikiLinkMark', pos, pos + 2), cx.elt('WikiLinkMark', end - 2, end)]))
    }
  }]
}

/** `$inline$` and `$$display$$` formulas. As in answers, bare dollars stay text ("$5 and $10"). */
export const mathSyntax: MarkdownConfig = {
  defineNodes: [{ name: 'Math' }, { name: 'MathMark', style: tags.processingInstruction }],
  parseInline: [{
    name: 'Math',
    parse(cx, next, pos) {
      if (next !== 36) return -1
      const marks = cx.char(pos + 1) === 36 ? 2 : 1
      const rest = cx.slice(pos + marks, cx.end)
      let length: number
      if (marks === 2) {
        length = rest.indexOf('$$')
        if (length < 0 || !rest.slice(0, length).trim()) return -1
      } else {
        if (pos > cx.offset && /[\w$]/.test(cx.slice(pos - 1, pos))) return -1
        const formula = /^(?![\s$])[^$\n]*?(?<![\s\\])(?=\$(?![\w$]))/.exec(rest)
        if (!formula?.[0]) return -1
        length = formula[0].length
      }
      const end = pos + length + marks * 2
      return cx.addElement(cx.elt('Math', pos, end, [cx.elt('MathMark', pos, pos + marks), cx.elt('MathMark', end - marks, end)]))
    }
  }]
}

const HighlightDelimiter = { resolve: 'Highlight', mark: 'HighlightMark' }
const SPACE = /\s|^$/

/** Obsidian's `==highlight==`, which may hold other inline Markdown. */
export const highlightSyntax: MarkdownConfig = {
  defineNodes: [{ name: 'Highlight' }, { name: 'HighlightMark', style: tags.processingInstruction }],
  parseInline: [{
    name: 'Highlight',
    after: 'Emphasis',
    parse(cx, next, pos) {
      if (next !== 61 || cx.char(pos + 1) !== 61 || cx.char(pos + 2) === 61 || cx.char(pos - 1) === 61) return -1
      const spaceBefore = SPACE.test(cx.slice(pos - 1, pos))
      const spaceAfter = SPACE.test(cx.slice(pos + 2, pos + 3))
      return cx.addDelimiter(HighlightDelimiter, pos, pos + 2, !spaceAfter, !spaceBefore)
    }
  }]
}

type MathModule = typeof import('../math')
let mathModule: MathModule | null = null
let mathLoading: Promise<MathModule> | null = null
const loadMath = (): Promise<MathModule> => (mathLoading ??= import('../math').then((m) => (mathModule = m)))

class Formula extends WidgetType {
  constructor(readonly tex: string, readonly display: boolean) { super() }
  eq(other: Formula): boolean { return other.tex === this.tex && other.display === this.display }
  toDOM(view: EditorView): HTMLElement {
    const box = document.createElement('span')
    box.className = `md-math ${this.display ? `display ${styles.mathDisplay}` : ''}`
    box.title = this.tex
    box.dataset.math = ''
    const draw = (): void => {
      try {
        // MathJax's own SVG from the formula's text: no markup from the note reaches the page
        box.innerHTML = mathModule!.texToSvg(this.tex, this.display)
      } catch {
        box.textContent = this.tex
      }
    }
    if (mathModule) draw()
    else {
      box.textContent = this.tex
      void loadMath().then(() => {
        draw()
        view.requestMeasure()
      }, () => {})
    }
    return box
  }
}

const setFocus = StateEffect.define<boolean>()
export const notesListed = StateEffect.define<null>()
const focused = StateField.define<boolean>({
  create: () => false,
  update: (value, tr) => tr.effects.find((e) => e.is(setFocus))?.value ?? value
})

class Bullet extends WidgetType {
  eq(): boolean { return true }
  toDOM(): HTMLElement {
    const dot = document.createElement('span')
    dot.className = styles.bullet
    dot.textContent = '•'
    return dot
  }
}

class Checkbox extends WidgetType {
  constructor(readonly checked: boolean) { super() }
  eq(other: Checkbox): boolean { return other.checked === this.checked }
  toDOM(): HTMLElement {
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.checked = this.checked
    box.className = styles.checkbox
    box.dataset.task = ''
    return box
  }
  ignoreEvent(): boolean { return false }
}

class Rule extends WidgetType {
  eq(): boolean { return true }
  toDOM(): HTMLElement {
    const rule = document.createElement('span')
    rule.className = styles.rule
    return rule
  }
}

/** An image; with `pdfRef`, a crop of a PDF page that opens the page on a click. */
class Image extends WidgetType {
  constructor(readonly src: string, readonly alt: string, readonly pdfRef: string | null = null) { super() }
  eq(other: Image): boolean { return other.src === this.src && other.alt === this.alt && other.pdfRef === this.pdfRef }
  toDOM(view: EditorView): HTMLElement {
    const image = document.createElement('img')
    image.className = this.pdfRef ? `${styles.image} ${styles.pdfImage}` : styles.image
    image.src = this.src
    image.alt = this.alt
    if (this.pdfRef) {
      image.dataset.pdfRef = this.pdfRef
      image.title = `Open ${this.alt}`
    }
    image.addEventListener('load', () => view.requestMeasure())
    return image
  }
  // a crop's click goes to the editor's handler, which opens its page
  ignoreEvent(): boolean { return !this.pdfRef }
}

class Table extends WidgetType {
  constructor(readonly source: string) { super() }
  eq(other: Table): boolean { return other.source === this.source }
  toDOM(view: EditorView): HTMLElement {
    const box = document.createElement('div')
    box.className = `md ${styles.table}`
    const root = createRoot(box)
    root.render(<Markdown text={this.source} document />)
    ;(box as HTMLElement & { unmount?: () => void }).unmount = () => setTimeout(() => root.unmount())
    box.addEventListener('mousedown', (e) => {
      if ((e.target as Element).closest('a')) return
      e.preventDefault()
      view.dispatch({ selection: { anchor: view.posAtDOM(box) } })
      view.focus()
    })
    return box
  }
  destroy(dom: HTMLElement): void { (dom as HTMLElement & { unmount?: () => void }).unmount?.() }
  ignoreEvent(): boolean { return true }
}

const bullet = Decoration.replace({ widget: new Bullet() })
const rule = Decoration.replace({ widget: new Rule() })
const hidden = Decoration.replace({})
const headingLines = [1, 2, 3, 4, 5, 6].map((level) => Decoration.line({ class: styles[`h${level}`] }))

/**
 * Obsidian's live preview: the note reads formatted, and the Markdown around the caret shows as source.
 * Block marks (`#`, `>`) show on the caret's line; inline marks (`**`, links) when the caret is inside them.
 */
function decorate(state: EditorState, imageSrc: (address: string) => string, noteExists: (link: string) => boolean): DecorationSet {
  const decorations: Range<Decoration>[] = []
  const caret = state.field(focused) ? state.selection.ranges : []
  const touches = (from: number, to: number): boolean => caret.some((r) => r.from <= to && r.to >= from)
  const onCaretLine = (pos: number): boolean => {
    const line = state.doc.lineAt(pos)
    return touches(line.from, line.to)
  }
  const hide = (from: number, to: number): void => { if (from < to) decorations.push(hidden.range(from, to)) }
  const mark = (from: number, to: number, spec: Parameters<typeof Decoration.mark>[0]): void => {
    if (from < to) decorations.push(Decoration.mark(spec).range(from, to))
  }
  const lines = (from: number, to: number, decoration: Decoration): void => {
    for (let pos = from; pos <= to;) {
      const line = state.doc.lineAt(pos)
      decorations.push(decoration.range(line.from))
      pos = line.to + 1
    }
  }
  const imageOf = (node: SyntaxNode): { src: string; alt: string } | null => {
    const url = node.getChild('URL')
    const src = url ? imageSrc(state.sliceDoc(url.from, url.to)) : ''
    const marks = node.getChildren('LinkMark')
    return src ? { src, alt: marks.length >= 2 ? state.sliceDoc(marks[0].to, marks[1].from) : '' } : null
  }
  // a picture stays in view below its source while the caret is in it, so the note does not jump
  const preview = (from: number, to: number, widget: WidgetType, keepWhileEditing: boolean): void => {
    if (!touches(from, to)) decorations.push(Decoration.replace({ widget }).range(from, to))
    else if (keepWhileEditing) decorations.push(Decoration.widget({ widget, side: 1 }).range(to))
  }
  const spaceAfter = (pos: number): number => (state.sliceDoc(pos, pos + 1) === ' ' ? pos + 1 : pos)

  syntaxTree(state).iterate({
    enter(ref) {
      const node = ref.node
      const heading = /^ATXHeading(\d)$/.exec(node.name) ?? /^SetextHeading(\d)$/.exec(node.name)
      if (heading) {
        decorations.push(headingLines[Number(heading[1]) - 1].range(state.doc.lineAt(node.from).from))
        if (node.name.startsWith('ATX') && !onCaretLine(node.from)) {
          for (const headerMark of node.getChildren('HeaderMark')) {
            if (headerMark.from === node.from) hide(headerMark.from, spaceAfter(headerMark.to))
            else hide(headerMark.from, headerMark.to)
          }
        }
        return
      }
      switch (node.name) {
        case 'Emphasis':
        case 'StrongEmphasis':
        case 'Strikethrough':
        case 'InlineCode': {
          if (node.name === 'InlineCode') mark(node.from, node.to, { class: styles.inlineCode })
          if (touches(node.from, node.to)) return
          for (const child of node.getChildren(node.name === 'InlineCode' ? 'CodeMark' : node.name === 'Strikethrough' ? 'StrikethroughMark' : 'EmphasisMark')) {
            hide(child.from, child.to)
          }
          return
        }
        case 'Highlight': {
          mark(node.from, node.to, { class: styles.highlight })
          if (!touches(node.from, node.to)) for (const child of node.getChildren('HighlightMark')) hide(child.from, child.to)
          return
        }
        case 'Escape':
          if (!touches(node.from, node.to)) hide(node.from, node.from + 1)
          return false
        case 'Link': {
          const marks = node.getChildren('LinkMark')
          const url = node.getChild('URL')
          const image = node.getChild('Image')
          const pdfRef = url ? state.sliceDoc(url.from, url.to).replace(/^<(.*)>$/, '$1') : ''
          if (image && parsePdfRef(pdfRef)) {
            const shown = imageOf(image)
            if (!shown) return
            preview(node.from, node.to, new Image(shown.src, shown.alt, pdfRef), true)
            return false
          }
          if (marks.length < 2) return
          const textFrom = marks[0].to
          const textTo = marks[1].from
          const href = url ? safeHref(state.sliceDoc(url.from, url.to)) : ''
          mark(textFrom, textTo, { class: styles.link, attributes: href ? { 'data-href': href } : {} })
          if (!url || touches(node.from, node.to)) return false
          hide(node.from, textFrom)
          hide(textTo, node.to)
          return false
        }
        case 'Image': {
          const shown = imageOf(node)
          if (shown) preview(node.from, node.to, new Image(shown.src, shown.alt), true)
          return false
        }
        case 'URL': {
          const href = safeHref(state.sliceDoc(node.from, node.to))
          mark(node.from, node.to, { class: styles.link, attributes: href ? { 'data-href': href } : {} })
          return false
        }
        case 'Autolink':
          if (!touches(node.from, node.to)) for (const m of node.getChildren('LinkMark')) hide(m.from, m.to)
          return
        case 'WikiLink': {
          const inner = state.sliceDoc(node.from + 2, node.to - 2)
          const bar = inner.indexOf('|')
          const rawTarget = (bar < 0 ? inner : inner.slice(0, bar)).trim()
          const shownFrom = bar < 0 ? node.from + 2 : node.from + 3 + bar
          const active = touches(node.from, node.to)
          if (parsePdfRef(rawTarget)) {
            mark(active ? node.from + 2 : shownFrom, node.to - 2, {
              class: styles.pdfLink,
              attributes: { 'data-pdf-ref': rawTarget }
            })
          } else {
            const target = rawTarget.split('#')[0].trim()
            const missing = target !== '' && !noteExists(target)
            mark(active ? node.from + 2 : shownFrom, node.to - 2, {
              class: missing ? `${styles.wikiLink} ${styles.missingNote}` : styles.wikiLink,
              attributes: { 'data-note': target, ...(missing && { title: `There is no note “${target}” yet` }) }
            })
          }
          if (!active) {
            hide(node.from, shownFrom)
            hide(node.to - 2, node.to)
          }
          return false
        }
        case 'Math': {
          const display = state.sliceDoc(node.from, node.from + 2) === '$$'
          const marks = display ? 2 : 1
          if (touches(node.from, node.to)) mark(node.from, node.to, { class: styles.mathSource })
          preview(node.from, node.to, new Formula(state.sliceDoc(node.from + marks, node.to - marks).trim(), display), display)
          return false
        }
        case 'Blockquote': {
          const first = state.doc.lineAt(node.from)
          const callout = calloutOf(state.sliceDoc(node.from, first.to))
          if (!callout) {
            lines(node.from, node.to, Decoration.line({ class: styles.quote }))
            return
          }
          const last = state.doc.lineAt(node.to)
          const tone = { 'data-tone': callout.tone }
          decorations.push(Decoration.line({ class: `${styles.callout} ${styles.calloutTitle}`, attributes: tone }).range(first.from))
          if (last.number > first.number) lines(state.doc.line(first.number + 1).from, last.to, Decoration.line({ class: styles.callout, attributes: tone }))
          decorations.push(Decoration.line({ class: styles.calloutEnd }).range(last.from))
          if (!onCaretLine(first.from)) {
            decorations.push(Decoration.replace({ widget: new CalloutTitle(callout) }).range(node.from + callout.markFrom, node.from + callout.markTo))
          }
          return
        }
        case 'QuoteMark':
          if (!onCaretLine(node.from)) hide(node.from, spaceAfter(node.to))
          return
        case 'ListMark': {
          const item = node.parent
          const task = item?.getChild('Task')?.getChild('TaskMarker')
          if (task) {
            const done = /x/i.test(state.sliceDoc(task.from, task.to))
            const end = spaceAfter(task.to)
            if (done) mark(end, state.doc.lineAt(node.from).to, { class: styles.done })
            if (!touches(node.from, end)) decorations.push(Decoration.replace({ widget: new Checkbox(done) }).range(node.from, end))
          } else if (item?.parent?.name === 'BulletList') {
            if (!touches(node.from, node.to)) decorations.push(bullet.range(node.from, node.to))
          } else mark(node.from, node.to, { class: styles.number })
          return
        }
        case 'HorizontalRule':
          if (!onCaretLine(node.from)) decorations.push(rule.range(node.from, node.to))
          return false
        case 'FencedCode': {
          const first = state.doc.lineAt(node.from)
          const last = state.doc.lineAt(node.to)
          lines(first.from, last.to, Decoration.line({ class: styles.code }))
          decorations.push(Decoration.line({ class: styles.codeStart }).range(first.from))
          decorations.push(Decoration.line({ class: styles.codeEnd }).range(last.from))
          const info = node.getChild('CodeInfo')
          if (info) mark(info.from, info.to, { class: styles.codeInfo })
          if (!touches(node.from, node.to)) for (const fence of node.getChildren('CodeMark')) hide(fence.from, fence.to)
          return
        }
        case 'Table': {
          const from = state.doc.lineAt(node.from).from
          const to = state.doc.lineAt(node.to).to
          if (!touches(from, to)) {
            decorations.push(Decoration.replace({ widget: new Table(state.sliceDoc(from, to)), block: true }).range(from, to))
          }
          return false
        }
      }
    }
  })
  return Decoration.set(decorations, true)
}

/** `imageSrc` gives where an image's address in the note loads from ('' when it may not load). */
export function livePreview(
  onOpenNote: (name: string) => void,
  imageSrc: (address: string) => string = safeHref,
  noteExists: (link: string) => boolean = () => true
): Extension {
  const preview = StateField.define<DecorationSet>({
    create: (state) => decorate(state, imageSrc, noteExists),
    update(value, tr) {
      const changed = tr.docChanged || tr.selection || tr.effects.some((e) => e.is(setFocus) || e.is(notesListed)) ||
        syntaxTree(tr.state) !== syntaxTree(tr.startState)
      return changed ? decorate(tr.state, imageSrc, noteExists) : value
    },
    provide: (field) => EditorView.decorations.from(field)
  })
  return [
    focused,
    preview,
    EditorView.focusChangeEffect.of((_, focusing) => setFocus.of(focusing)),
    EditorView.domEventHandlers({
      mousedown(e, view) {
        const target = e.target as HTMLElement
        if (e.button !== 0 || e.shiftKey) return false
        if (target.closest('[data-task]')) {
          e.preventDefault()
          const pos = view.posAtDOM(target)
          const marker = /\[[ xX]\]/.exec(view.state.sliceDoc(pos, view.state.doc.lineAt(pos).to))
          if (marker) {
            const at = pos + marker.index + 1
            view.dispatch({ changes: { from: at, to: at + 1, insert: marker[0][1] === ' ' ? 'x' : ' ' } })
          }
          return true
        }
        const link = target.closest<HTMLElement>('[data-href], [data-note], [data-pdf-ref]')
        // a link opens on a click; with the caret in it (its Markdown showing) a click edits it instead
        if (!link || !view.contentDOM.contains(link)) return false
        const pos = view.posAtDOM(link)
        if (view.hasFocus && view.state.selection.ranges.some((r) => r.from <= pos + link.textContent.length && r.to >= pos)) return false
        e.preventDefault()
        if (link.dataset.href) void window.api.openExternal(link.dataset.href).catch(() => {})
        else if (link.dataset.pdfRef) {
          const ref = parsePdfRef(link.dataset.pdfRef)
          if (ref) openPdfReference(ref)
        } else if (link.dataset.note) onOpenNote(link.dataset.note)
        return true
      }
    })
  ]
}
