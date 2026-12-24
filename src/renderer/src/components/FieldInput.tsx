import { HistoryExtension } from '@lexical/history'
import { $generateHtmlFromNodes, $generateNodesFromDOM } from '@lexical/html'
import { INSERT_ORDERED_LIST_COMMAND, INSERT_UNORDERED_LIST_COMMAND, ListExtension } from '@lexical/list'
import { AutoFocusPlugin } from '@lexical/react/LexicalAutoFocusPlugin'
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext'
import { ContentEditable } from '@lexical/react/LexicalContentEditable'
import { EditorRefPlugin } from '@lexical/react/LexicalEditorRefPlugin'
import { LexicalExtensionComposer } from '@lexical/react/LexicalExtensionComposer'
import { $createHeadingNode, $createQuoteNode, $isHeadingNode, $isQuoteNode, DRAG_DROP_PASTE, RichTextExtension } from '@lexical/rich-text'
import { $patchStyleText, $setBlocksType } from '@lexical/selection'
import {
  $deleteTableColumnAtSelection,
  $deleteTableRowAtSelection,
  $insertTableColumnAtSelection,
  $insertTableRowAtSelection,
  $isTableCellNode,
  $isTableNode,
  INSERT_TABLE_COMMAND,
  TableExtension
} from '@lexical/table'
import { $findMatchingParent, mergeRegister } from '@lexical/utils'
import {
  $createParagraphNode,
  $createTextNode,
  $getNearestNodeFromDOMNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $insertNodes,
  $isDecoratorNode,
  $isElementNode,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
  type BaseSelection,
  type DOMConversionMap,
  CLEAR_HISTORY_COMMAND,
  COMMAND_PRIORITY_HIGH,
  COMMAND_PRIORITY_LOW,
  defineExtension,
  FORMAT_ELEMENT_COMMAND,
  FORMAT_TEXT_COMMAND,
  type ElementFormatType,
  KEY_ARROW_LEFT_COMMAND,
  KEY_ARROW_RIGHT_COMMAND,
  KEY_ENTER_COMMAND,
  type LexicalNode,
  type LexicalEditor,
  type NodeKey,
  PASTE_COMMAND,
  SKIP_DOM_SELECTION_TAG,
  type TextFormatType
} from 'lexical'
import { ChevronDownIcon, TextAlignCenterIcon, TextAlignEndIcon, TextAlignJustifyIcon, TextAlignStartIcon } from 'lucide-react'
import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from 'react'
import styles from '../css/FieldInput.module.css'
import { $createImageNodes, ImageNode } from '../editor/ImageNode'
import { $createPdfRefNode, PdfRefNode } from '../editor/PdfRefNode'
import { matchPdfClipboard } from '../pdfClipboard'
import { errorMessage, type Notify } from '../util'
import { $createMathNode, $isMathNode, MathNode, OPEN_MATH_COMMAND, registerMathTransform } from '../editor/MathNode'
import { canCrop, CropDialog, type PendingImage } from './CropDialog'
import { MathDialog } from './MathDialog'
import { CodeDialog } from './CodeDialog'
import { HelpLink } from './HelpLink'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from './shadcn/dropdown-menu'
import { $createCodeNode, $isCodeNode, CodeNode, OPEN_CODE_COMMAND } from '../editor/CodeNode'
import { normalizeCode } from '../code'
import { imagesOf, readImage } from '../images'
import { BACKGROUND_COLORS, cleanStyle, TEXT_COLORS } from '../../../shared/cardHtml'
import { keys } from '../platform'
import { Toolbar as ToolbarPrimitive } from 'radix-ui'
import { PluginEditorTools } from '../plugins/EditorTools'

const IMPORT_TAG = 'field-import'

/** Paragraph alignments; text without one is centered, as on the cards. */
const ALIGNMENTS: [align: ElementFormatType, title: string, icon: ReactNode][] = [
  ['left', 'Align left', <TextAlignStartIcon key="l" size={15} />],
  ['center', 'Center', <TextAlignCenterIcon key="c" size={15} />],
  ['right', 'Align right', <TextAlignEndIcon key="r" size={15} />],
  ['justify', 'Justify', <TextAlignJustifyIcon key="j" size={15} />]
]

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

let nextImageId = 0

/** Loads a stored field. Plain text (from CSV or older cards) keeps its line breaks. */
function $importField(editor: LexicalEditor, value: string): void {
  const html = /<[a-z!/]/i.test(value) ? normalizeCode(value) : escapeHtml(value).replace(/\r?\n/g, '<br>')
  const dom = new DOMParser().parseFromString(html, 'text/html')
  // Anki writes aligned lines as <div style="text-align: …">; the editor keeps alignment on paragraphs
  for (const div of [...dom.querySelectorAll('div')]) {
    const align = div.style.textAlign
    if (!ALIGNMENTS.some(([a]) => a === align) || div.querySelector('div, p, ul, ol, pre, table')) continue
    const p = dom.createElement('p')
    p.setAttribute('style', `text-align: ${align}`)
    p.append(...div.childNodes)
    div.replaceWith(p)
  }
  // the editor keeps colors on text: move them from other elements (e.g. <b style="color: …">) onto a span inside
  for (const el of [...dom.body.querySelectorAll<HTMLElement>('[style]')]) {
    if (el.tagName === 'SPAN') continue
    const colors = cleanStyle(el.getAttribute('style') ?? '', 'span')
    if (!colors) continue
    const span = dom.createElement('span')
    span.setAttribute('style', colors)
    span.append(...el.childNodes)
    el.append(span)
  }
  const root = $getRoot()
  root.clear()
  const paragraph = $createParagraphNode()
  root.append(paragraph)
  paragraph.select()
  $insertNodes($generateNodesFromDOM(editor, dom))
}

/** The editor's content as field HTML: only the tags, without Lexical's classes and styles. */
function $exportField(editor: LexicalEditor): string {
  const doc = new DOMParser().parseFromString($generateHtmlFromNodes(editor), 'text/html')
  const body = doc.body
  // Lexical's table layout (column widths) is not part of the card
  for (const el of body.querySelectorAll('colgroup')) el.remove()
  for (const el of body.querySelectorAll('*')) {
    // of Lexical's styles, a block's alignment and text and background colors are kept (see cardHtml.ts)
    const style = cleanStyle(el.getAttribute('style') ?? '', el.tagName)
    for (const { name } of [...el.attributes]) {
      const keep =
        (el.tagName === 'IMG' && (name === 'src' || name === 'width')) ||
        (el.tagName === 'PRE' && name === 'data-language') ||
        (el.tagName === 'SPAN' && name === 'data-pdf-ref') ||
        (/^T[DH]$/.test(el.tagName) && (name === 'colspan' || name === 'rowspan') && el.getAttribute(name) !== '1')
      if (!keep) el.removeAttribute(name)
    }
    if (style) el.setAttribute('style', style)
  }
  // Lexical writes bold text as <b><strong>…</strong></b>, and plain text in spans
  for (const el of body.querySelectorAll('span:not([style]):not([data-pdf-ref]), b strong, i em')) {
    const style = el.getAttribute('style')
    if (!style || el.tagName === 'SPAN') el.replaceWith(...el.childNodes)
    else {
      // the colors of bold or italic text stay on a span inside
      const span = doc.createElement('span')
      span.setAttribute('style', style)
      span.append(...el.childNodes)
      el.replaceWith(span)
    }
  }
  if (!body.textContent?.trim() && !body.querySelector('img')) return ''
  const only = body.children.length === 1 && body.firstElementChild
  // a single paragraph is stored as its content, unless it is aligned
  return (only && only.tagName === 'P' && !only.hasAttribute('style') ? only.innerHTML : body.innerHTML).trim()
}

/** Keeps the editor and the field value in sync, in both directions. */
function ValuePlugin({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [editor] = useLexicalComposerContext()
  const last = useRef<string | null>(null)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  useEffect(() => {
    if (value === last.current) return
    last.current = value
    editor.update(() => $importField(editor, value), { tag: [IMPORT_TAG, SKIP_DOM_SELECTION_TAG], discrete: true })
    editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined)
  }, [editor, value])

  useEffect(
    () =>
      editor.registerUpdateListener(({ dirtyElements, dirtyLeaves, tags }) => {
        if (tags.has(IMPORT_TAG) || (dirtyElements.size === 0 && dirtyLeaves.size === 0)) return
        const html = editor.read(() => $exportField(editor))
        if (html === last.current) return
        last.current = html
        onChangeRef.current(html)
      }),
    [editor]
  )
  return null
}

/** Images from the clipboard or drag and drop; ⌘/Ctrl + Enter is left to the form. */
function InputPlugin({ onImages }: { onImages: (files: File[]) => void }) {
  const [editor] = useLexicalComposerContext()
  const onImagesRef = useRef(onImages)
  onImagesRef.current = onImages

  useEffect(
    () =>
      mergeRegister(
        editor.registerCommand(
          PASTE_COMMAND,
          (event) => {
            if (!(event instanceof ClipboardEvent)) return false
            const pasted = event.clipboardData?.getData('text/plain') ?? ''
            const snippet = matchPdfClipboard(pasted)
            if (!snippet) return false
            event.preventDefault()
            void (async () => {
              let imageName: string | null = null
              if (snippet.image) {
                try {
                  imageName = await window.api.saveImage(`pdf-p${snippet.page}.png`, snippet.image.bytes)
                } catch {
                  // insert text and reference even if saving the image fails
                }
              }
              editor.update(() => {
                if (!$getSelection()) $getRoot().selectEnd()
                const nodes: LexicalNode[] = []
                if (imageName) nodes.push(...$createImageNodes([imageName]))
                const text = [snippet.quote.trim(), snippet.comment.trim()].filter(Boolean).join('\n')
                if (text) {
                  const p = $createParagraphNode()
                  p.append($createTextNode(text))
                  nodes.push(p)
                }
                const refP = $createParagraphNode()
                refP.append($createPdfRefNode(snippet.ref, snippet.label))
                nodes.push(refP)
                $insertNodes(nodes)
              })
            })()
            return true
          },
          COMMAND_PRIORITY_HIGH
        ),
        editor.registerCommand(
          DRAG_DROP_PASTE,
          (files) => {
            const images = imagesOf(files)
            if (images.length === 0) return false
            onImagesRef.current(images)
            return true
          },
          COMMAND_PRIORITY_LOW
        ),
        editor.registerCommand(
          KEY_ENTER_COMMAND,
          (e) => {
            if (!e || !(e.metaKey || e.ctrlKey)) return false
            e.preventDefault()
            return true
          },
          COMMAND_PRIORITY_HIGH
        )
      ),
    [editor]
  )
  return null
}

/** Formulas: \( \) text becomes formula nodes; clicking one opens the formula dialog. */
function MathPlugin({ onOpen }: { onOpen: (key: NodeKey, tex: string, display: boolean) => void }) {
  const [editor] = useLexicalComposerContext()
  const onOpenRef = useRef(onOpen)
  onOpenRef.current = onOpen

  useEffect(
    () =>
      mergeRegister(
        registerMathTransform(editor),
        editor.registerCommand(
          OPEN_MATH_COMMAND,
          ({ key, tex, display }) => {
            onOpenRef.current(key, tex, display)
            return true
          },
          COMMAND_PRIORITY_LOW
        )
      ),
    [editor]
  )
  return null
}

/** Clicking a code block opens the code dialog. */
function CodePlugin({ onOpen }: { onOpen: (key: NodeKey, code: string, language: string) => void }) {
  const [editor] = useLexicalComposerContext()
  const onOpenRef = useRef(onOpen)
  onOpenRef.current = onOpen
  useEffect(
    () =>
      editor.registerCommand(
        OPEN_CODE_COMMAND,
        ({ key, code, language }) => {
          onOpenRef.current(key, code, language)
          return true
        },
        COMMAND_PRIORITY_LOW
      ),
    [editor]
  )
  return null
}

/** The node directly before or after a collapsed caret, if any. */
function $nodeBesideCaret(backward: boolean): LexicalNode | null {
  const sel = $getSelection()
  if (!$isRangeSelection(sel) || !sel.isCollapsed()) return null
  const { offset } = sel.anchor
  const node = sel.anchor.getNode()
  if ($isElementNode(node)) return node.getChildAtIndex(backward ? offset - 1 : offset)
  if ($isTextNode(node)) {
    if (backward) return offset === 0 ? node.getPreviousSibling() : null
    return offset === node.getTextContentSize() ? node.getNextSibling() : null
  }
  return null
}

/**
 * The browser cannot put the caret before an image or formula at the start of a line, or after one at
 * the end, because there is no text there. A click in the empty space beside it does that, and the
 * arrow keys step over them instead of selecting them (a selected one cannot be typed next to).
 */
function CaretPlugin() {
  const [editor] = useLexicalComposerContext()

  useEffect(() => {
    const stepOver = (backward: boolean) => (e: KeyboardEvent | null) => {
      if (e?.shiftKey) return false
      const node = $nodeBesideCaret(backward)
      if (!$isDecoratorNode(node) || !node.isInline()) return false
      e?.preventDefault()
      if (backward) node.selectPrevious()
      else node.selectNext(0, 0)
      return true
    }
    return mergeRegister(
      editor.registerCommand(KEY_ARROW_LEFT_COMMAND, stepOver(true), COMMAND_PRIORITY_LOW),
      editor.registerCommand(KEY_ARROW_RIGHT_COMMAND, stepOver(false), COMMAND_PRIORITY_LOW)
    )
  }, [editor])

  useEffect(() => {
    const onMouseDown = (e: MouseEvent): void => {
      const root = editor.getRootElement()
      if (!root || (e.target as Element).closest('[data-lexical-decorator]')) return
      let best: { el: Element; before: boolean; distance: number } | null = null
      for (const el of root.querySelectorAll('[data-lexical-decorator]')) {
        // the inline wrapper is only as tall as the text line; measure its content
        const box = (el.firstElementChild ?? el).getBoundingClientRect()
        if (e.clientY < box.top || e.clientY > box.bottom) continue
        const before = e.clientX < box.left
        if (!before && e.clientX <= box.right) continue
        const distance = before ? box.left - e.clientX : e.clientX - box.right
        if (!best || distance < best.distance) best = { el, before, distance }
      }
      if (!best) return
      const { el, before } = best
      const handled = editor.read(() => {
        const node = $getNearestNodeFromDOMNode(el)
        return !!node && (before ? !node.getPreviousSibling() : !node.getNextSibling())
      })
      if (!handled) return
      e.preventDefault()
      editor.update(() => {
        const node = $getNearestNodeFromDOMNode(el)
        if (before) node?.selectPrevious()
        else node?.selectNext(0, 0)
      })
      editor.focus()
    }
    const unregister = editor.registerRootListener((root, prev) => {
      prev?.removeEventListener('mousedown', onMouseDown)
      root?.addEventListener('mousedown', onMouseDown)
    })
    return () => {
      unregister()
      editor.getRootElement()?.removeEventListener('mousedown', onMouseDown)
    }
  }, [editor])
  return null
}

const FORMATS: { format: TextFormatType; label: ReactNode; title: string }[] = [
  { format: 'bold', label: <b>B</b>, title: `Bold (${keys('⌘B')})` },
  { format: 'italic', label: <i>I</i>, title: `Italic (${keys('⌘I')})` },
  { format: 'underline', label: <u>U</u>, title: `Underline (${keys('⌘U')})` },
  { format: 'strikethrough', label: <s>S</s>, title: 'Strikethrough' },
  { format: 'highlight', label: <mark className="tool-mark">H</mark>, title: 'Highlight' },
  { format: 'subscript', label: <span>x<sub>2</sub></span>, title: 'Subscript' },
  { format: 'superscript', label: <span>x<sup>2</sup></span>, title: 'Superscript' }
]

type Block = 'paragraph' | 'h3' | 'h4' | 'quote'
const BLOCKS: [Block, string][] = [
  ['paragraph', 'Text'],
  ['h3', 'Heading'],
  ['h4', 'Subheading'],
  ['quote', 'Quote']
]

type RunAfterClose = (action: () => void) => void

function ToolMenu({
  label,
  title,
  wide,
  returnToEditor,
  children
}: {
  label: ReactNode
  title: string
  wide?: boolean
  returnToEditor: RefObject<boolean>
  children: ReactNode | ((runAfterClose: RunAfterClose) => ReactNode)
}) {
  const [editor] = useLexicalComposerContext()
  const [open, setOpen] = useState(false)
  const afterClose = useRef<(() => void) | null>(null)

  const onOpenChange = (next: boolean): void => {
    const comesFromAnotherMenu = !!document.activeElement?.closest('[role="menu"]')
    if (next && !comesFromAnotherMenu) returnToEditor.current = !!editor.getRootElement()?.contains(document.activeElement)
    setOpen(next)
  }

  const onCloseAutoFocus = (e: Event): void => {
    const action = afterClose.current
    afterClose.current = null
    const focusIsElsewhere = !!document.activeElement && document.activeElement !== document.body
    if (focusIsElsewhere) e.preventDefault()
    else if (returnToEditor.current) {
      e.preventDefault()
      focusEditor(editor)
    }
    action?.()
  }

  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange} modal={false}>
      <ToolbarPrimitive.Button asChild>
        <DropdownMenuTrigger
          data-slot={undefined}
          title={title}
          className={`tool-menu-button ${wide ? 'wide' : ''} ${open ? 'active' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
        >
          {label}
          <ChevronDownIcon className="tool-chevron" size={9} strokeWidth={2.6} />
        </DropdownMenuTrigger>
      </ToolbarPrimitive.Button>
      <DropdownMenuContent
        className={styles.panel}
        align="start"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => (returnToEditor.current = true)}
        onKeyDown={moveSideways}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        {typeof children === 'function' ? children((action) => (afterClose.current = action)) : children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function focusEditor(editor: LexicalEditor): void {
  editor.focus(() => {
    const root = editor.getRootElement()
    if (root && !root.contains(document.activeElement)) root.focus({ preventScroll: true })
  })
}

function moveSideways(e: ReactKeyboardEvent<HTMLElement>): void {
  const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
  if (!step) return
  e.preventDefault()
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role^="menuitem"]')]
  items[items.indexOf(document.activeElement as HTMLElement) + step]?.focus()
}

function Swatches({
  label,
  none,
  colors,
  onPick
}: {
  label: string
  none: string
  colors: typeof TEXT_COLORS
  onPick: (value: string | null) => void
}) {
  return (
    <>
      <DropdownMenuLabel className={styles.label}>{label}</DropdownMenuLabel>
      <div role="group" aria-label={label} className={styles.swatches}>
        <DropdownMenuItem className={`${styles.swatch} ${styles.none}`} title={none} aria-label={none} onSelect={() => onPick(null)} />
        {colors.map(([name, value]) => (
          <DropdownMenuItem key={name} className={styles.swatch} title={name} aria-label={name} style={{ background: value }} onSelect={() => onPick(value)} />
        ))}
      </div>
    </>
  )
}

function Toolbar({
  notify,
  onAddImage,
  onAddMath,
  onAddCode,
  onShowHtml
}: {
  notify: Notify
  onAddImage: () => void
  onAddMath: () => void
  onAddCode: () => void
  onShowHtml: () => void
}) {
  const [editor] = useLexicalComposerContext()
  const [active, setActive] = useState<ReadonlySet<TextFormatType>>(new Set())
  const [align, setAlign] = useState<ElementFormatType>('')
  const [block, setBlock] = useState<Block>('paragraph')
  const [inTable, setInTable] = useState(false)
  const returnToEditor = useRef(false)

  useEffect(
    () =>
      editor.registerUpdateListener(({ editorState }) =>
        editorState.read(() => {
          const sel = $getSelection()
          setActive(new Set($isRangeSelection(sel) ? FORMATS.map((f) => f.format).filter((f) => sel.hasFormat(f)) : []))
          // the block the caret is in: its top-level element, or the list item it is in
          const node = $isRangeSelection(sel) ? sel.anchor.getNode() : null
          const block = node && ($isElementNode(node) && !node.isInline() ? node : node.getParents().find((p) => !p.isInline()))
          setAlign(block && $isElementNode(block) ? block.getFormatType() : '')
          const top = node?.getTopLevelElement()
          setBlock($isHeadingNode(top) ? (top.getTag() === 'h4' ? 'h4' : 'h3') : $isQuoteNode(top) ? 'quote' : 'paragraph')
          setInTable(!!node && !!$findMatchingParent(node, $isTableCellNode))
        })
      ),
    [editor]
  )

  // buttons keep the editor's selection by not taking focus
  const keepFocus = (e: React.MouseEvent): void => e.preventDefault()
  const setBlockType = (type: Block): void =>
    editor.update(() => {
      const selection = $getSelection()
      if (!$isRangeSelection(selection)) return
      $setBlocksType(selection, () =>
        type === 'paragraph' ? $createParagraphNode() : type === 'quote' ? $createQuoteNode() : $createHeadingNode(type)
      )
    })
  /** Colors the selected text; null removes the color. */
  const color = (property: 'color' | 'background-color', value: string | null): void =>
    editor.update(() => {
      const selection = $getSelection()
      if ($isRangeSelection(selection)) $patchStyleText(selection, { [property]: value })
    })
  const table = (change: () => void): void => editor.update(change)

  const formatButton = ({ format, label, title }: (typeof FORMATS)[number]): ReactNode => (
    <ToolbarPrimitive.Button
      key={format}
      title={title}
      className={active.has(format) ? 'active' : ''}
      onMouseDown={keepFocus}
      onClick={() => editor.dispatchCommand(FORMAT_TEXT_COMMAND, format)}
    >
      {label}
    </ToolbarPrimitive.Button>
  )
  const currentAlign = ALIGNMENTS.find(([a]) => a === (align || 'center')) ?? ALIGNMENTS[0]

  return (
    <ToolbarPrimitive.Root className="editor-toolbar" aria-label="Formatting">
      <ToolMenu returnToEditor={returnToEditor} label={BLOCKS.find(([b]) => b === block)![1]} title="Paragraph style" wide>
        {BLOCKS.map(([b, label]) => (
          <DropdownMenuItem
            key={b}
            role="menuitemradio"
            aria-checked={block === b}
            className={`${styles.item} ${styles[b]}`}
            onSelect={() => setBlockType(b)}
          >
            {label}
          </DropdownMenuItem>
        ))}
      </ToolMenu>
      <span className="sep" />
      {FORMATS.slice(0, 3).map(formatButton)}
      <ToolMenu returnToEditor={returnToEditor} label="More" title="Strikethrough, highlight, subscript and superscript">
        <div className={styles.row}>
          {FORMATS.slice(3).map(({ format, label, title }) => (
            <DropdownMenuItem
              key={format}
              role="menuitemcheckbox"
              aria-checked={active.has(format)}
              aria-label={title}
              title={title}
              className={styles.tool}
              onSelect={(e) => {
                e.preventDefault()
                editor.update(() => void editor.dispatchCommand(FORMAT_TEXT_COMMAND, format), { tag: SKIP_DOM_SELECTION_TAG })
              }}
            >
              {label}
            </DropdownMenuItem>
          ))}
        </div>
      </ToolMenu>
      <ToolMenu returnToEditor={returnToEditor} label={<span className="tool-color">A</span>} title="Text and background color">
        <Swatches label="Text" none="Default" colors={TEXT_COLORS} onPick={(value) => color('color', value)} />
        <Swatches label="Background" none="None" colors={BACKGROUND_COLORS} onPick={(value) => color('background-color', value)} />
      </ToolMenu>
      <span className="sep" />
      <ToolMenu returnToEditor={returnToEditor} label="• List" title="Lists">
        <DropdownMenuItem className={styles.item} onSelect={() => editor.dispatchCommand(INSERT_UNORDERED_LIST_COMMAND, undefined)}>
          • Bulleted list
        </DropdownMenuItem>
        <DropdownMenuItem className={styles.item} onSelect={() => editor.dispatchCommand(INSERT_ORDERED_LIST_COMMAND, undefined)}>
          1. Numbered list
        </DropdownMenuItem>
      </ToolMenu>
      <ToolMenu returnToEditor={returnToEditor} label={currentAlign[2]} title="Alignment">
        <div className={styles.row}>
          {ALIGNMENTS.map(([a, title, icon]) => (
            <DropdownMenuItem
              key={a}
              role="menuitemradio"
              aria-checked={(align || 'center') === a}
              aria-label={title}
              title={title}
              className={styles.tool}
              onSelect={() => editor.dispatchCommand(FORMAT_ELEMENT_COMMAND, a)}
            >
              {icon}
            </DropdownMenuItem>
          ))}
        </div>
      </ToolMenu>
      <span className="sep" />
      <ToolMenu returnToEditor={returnToEditor} label="+ Insert" title="Insert a table, formula, code block or image">
        {(runAfterClose) => (
          <>
            {[
              [2, 2],
              [3, 3],
              [4, 3]
            ].map(([rows, columns]) => (
              <DropdownMenuItem
                key={`${rows}x${columns}`}
                className={styles.item}
                onSelect={() =>
                  editor.dispatchCommand(INSERT_TABLE_COMMAND, { rows: String(rows), columns: String(columns), includeHeaders: { rows: true, columns: false } })
                }
              >
                ▦ Table, {rows} × {columns}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator className={styles.separator} />
            <DropdownMenuItem className={styles.item} title="Or type \( … \)" onSelect={() => runAfterClose(onAddMath)}>
              ∑ Formula
            </DropdownMenuItem>
            <DropdownMenuItem className={styles.item} onSelect={() => runAfterClose(onAddCode)}>
              {'</>'} Code block
            </DropdownMenuItem>
            <DropdownMenuItem className={styles.item} title="Or paste or drop one" onSelect={onAddImage}>
              ▣ Image
            </DropdownMenuItem>
          </>
        )}
      </ToolMenu>
      {inTable && (
        <ToolMenu returnToEditor={returnToEditor} label="Table" title="Rows and columns of this table">
          <DropdownMenuItem className={styles.item} onSelect={() => table(() => $insertTableRowAtSelection(true))}>
            Add row below
          </DropdownMenuItem>
          <DropdownMenuItem className={styles.item} onSelect={() => table(() => $insertTableColumnAtSelection(true))}>
            Add column right
          </DropdownMenuItem>
          <DropdownMenuItem className={styles.item} onSelect={() => table(() => $deleteTableRowAtSelection())}>
            Delete row
          </DropdownMenuItem>
          <DropdownMenuItem className={styles.item} onSelect={() => table(() => $deleteTableColumnAtSelection())}>
            Delete column
          </DropdownMenuItem>
          <DropdownMenuSeparator className={styles.separator} />
          <DropdownMenuItem
            variant="destructive"
            className={styles.item}
            onSelect={() =>
              table(() => {
                const node = $getSelection()?.getNodes()[0]
                if (node) $findMatchingParent(node, $isTableNode)?.remove()
              })
            }
          >
            Delete table
          </DropdownMenuItem>
        </ToolMenu>
      )}
      <PluginEditorTools editor={editor} notify={notify} />
      <span className="spacer" />
      <ToolbarPrimitive.Button className="tool-html" title="Show and edit the field's HTML" onMouseDown={keepFocus} onClick={onShowHtml}>
        HTML
      </ToolbarPrimitive.Button>
    </ToolbarPrimitive.Root>
  )
}

/**
 * Text in a <span style="…">: its colors, and the formats Lexical reads from such spans (bold, italic, …),
 * which this replaces for spans.
 */
const SPAN_IMPORT: DOMConversionMap = {
  span: () => ({
    priority: 1,
    conversion: (dom) => {
      const style = dom.style
      const colors = cleanStyle(dom.getAttribute('style') ?? '', 'span')
      const decoration = style.textDecoration
      const formats: TextFormatType[] = [
        ...(style.fontWeight === '700' || style.fontWeight === 'bold' ? (['bold'] as const) : []),
        ...(style.fontStyle === 'italic' ? (['italic'] as const) : []),
        ...(decoration.includes('underline') ? (['underline'] as const) : []),
        ...(decoration.includes('line-through') ? (['strikethrough'] as const) : []),
        ...(style.verticalAlign === 'sub' ? (['subscript'] as const) : []),
        ...(style.verticalAlign === 'super' ? (['superscript'] as const) : [])
      ]
      return {
        node: null,
        forChild: (node) => {
          if (!$isTextNode(node)) return node
          for (const f of formats) if (!node.hasFormat(f)) node.toggleFormat(f)
          if (colors) node.setStyle([node.getStyle(), colors].filter(Boolean).join('; '))
          return node
        }
      }
    }
  })
}

const FIELD_EXTENSION = defineExtension({
  name: '@brainspace/field',
  namespace: 'BrainSpaceField',
  dependencies: [RichTextExtension, HistoryExtension, ListExtension, TableExtension],
  nodes: [ImageNode, MathNode, CodeNode, PdfRefNode],
  html: { import: SPAN_IMPORT },
  theme: {
    paragraph: 'editor-p',
    heading: { h3: 'editor-h3', h4: 'editor-h4' },
    quote: 'editor-quote',
    table: 'editor-table',
    tableCell: 'editor-cell',
    tableCellHeader: 'editor-cell-head',
    text: { underline: 'editor-u', strikethrough: 'editor-s', highlight: 'editor-mark' }
  },
  onError: (e) => console.error(e)
})

/** A card field: a rich text editor with images and MathJax formulas. The value is HTML, as in Anki. */
export function FieldInput({
  label,
  value,
  onChange,
  notify,
  editorRef,
  autoFocus
}: {
  label: string
  value: string
  onChange: (value: string) => void
  notify: Notify
  editorRef?: RefObject<LexicalEditor | null>
  autoFocus?: boolean
}) {
  const id = useId()
  const ownRef = useRef<LexicalEditor | null>(null)
  const ref = editorRef ?? ownRef
  const fileRef = useRef<HTMLInputElement>(null)
  // images waiting for the crop dialog, one at a time
  const [cropQueue, setCropQueue] = useState<PendingImage[]>([])
  /** The field's HTML in a text box instead of the editor. */
  const [source, setSource] = useState(false)

  const insertImages = async (images: PendingImage[]): Promise<void> => {
    try {
      const names = await Promise.all(images.map((i) => window.api.saveImage(i.name, i.data)))
      const editor = ref.current
      editor?.update(() => {
        if (!$getSelection()) $getRoot().selectEnd()
        const nodes = $createImageNodes(names)
        $insertNodes(nodes)
        // an image at the end of a line: continue on a new line below it
        const last = nodes.at(-1)!
        const sel = $getSelection()
        if (!last.getNextSibling() && $isRangeSelection(sel)) sel.insertParagraph()
      })
      editor?.focus()
    } catch (e) {
      notify(errorMessage(e), 'error')
    }
  }

  /** HEIC photos become JPEG first; then each image can be cropped before it is inserted. */
  const addImages = async (files: File[]): Promise<void> => {
    try {
      const images = await Promise.all(
        files.map(async (f): Promise<PendingImage> => ({ id: nextImageId++, ...(await readImage(f)) }))
      )
      const direct = images.filter((i) => !canCrop(i.name))
      if (direct.length > 0) await insertImages(direct)
      setCropQueue((q) => [...q, ...images.filter((i) => canCrop(i.name))])
    } catch (e) {
      notify(errorMessage(e), 'error')
    }
  }

  const nextCrop = (): void => setCropQueue((q) => q.slice(1))

  // the formula being edited: an existing node, or a new one for where the selection was
  const [math, setMath] = useState<{ key?: NodeKey; tex: string; display: boolean; selection: BaseSelection | null } | null>(null)

  const addMath = (): void => {
    ref.current?.getEditorState().read(() => {
      const selection = $getSelection()
      setMath({ tex: selection?.getTextContent() ?? '', display: false, selection: selection?.clone() ?? null })
    })
  }

  const saveMath = (tex: string, display: boolean): void => {
    const editor = ref.current
    if (!editor || !math) return
    editor.update(() => {
      if (math.key) {
        const node = $getNodeByKey(math.key)
        if ($isMathNode(node)) node.setFormula(tex, display)
        return
      }
      try {
        // nodes may have changed while the dialog was open
        if (math.selection) {
          math.selection.getNodes()
          $setSelection(math.selection)
        }
      } catch {
        $setSelection(null)
      }
      if (!$getSelection()) $getRoot().selectEnd()
      const node = $createMathNode(tex, display)
      $insertNodes([node])
      node.selectNext(0, 0)
    })
    setMath(null)
    editor.focus()
  }

  // the code block being edited: an existing node, or a new one for where the selection was
  const [code, setCode] = useState<{ key?: NodeKey; code: string; language: string; selection: BaseSelection | null } | null>(null)

  const addCode = (): void => {
    ref.current?.getEditorState().read(() => {
      const selection = $getSelection()
      setCode({ code: selection?.getTextContent() ?? '', language: '', selection: selection?.clone() ?? null })
    })
  }

  const saveCode = (text: string, language: string): void => {
    const editor = ref.current
    if (!editor || !code) return
    editor.update(() => {
      if (code.key) {
        const node = $getNodeByKey(code.key)
        if ($isCodeNode(node)) node.setCode(text, language)
        return
      }
      try {
        if (code.selection) {
          code.selection.getNodes()
          $setSelection(code.selection)
        }
      } catch {
        $setSelection(null)
      }
      if (!$getSelection()) $getRoot().selectEnd()
      const node = $createCodeNode(text, language)
      $insertNodes([node])
      // keep a line to type on below the block
      if (!node.getNextSibling()) node.insertAfter($createParagraphNode())
      node.selectNext(0, 0)
    })
    setCode(null)
    editor.focus()
  }

  const removeCode = (): void => {
    const key = code?.key
    if (key) ref.current?.update(() => $getNodeByKey(key)?.remove())
    setCode(null)
  }

  const removeMath = (): void => {
    const key = math?.key
    if (key) ref.current?.update(() => $getNodeByKey(key)?.remove())
    setMath(null)
  }

  return (
    <div className="field">
      <label className="field-head" htmlFor={id}>
        {label}
      </label>
      <LexicalExtensionComposer extension={FIELD_EXTENSION} contentEditable={null}>
        <div className="editor">
          {source ? (
            <>
              <div className="editor-toolbar">
                <span className="muted small tool-note">HTML of the field. The editor shows what its toolbar can make.</span>
                <HelpLink to="editor#html-view" label="About the HTML view" />
                <span className="spacer" />
                <button type="button" onClick={() => setSource(false)}>
                  Editor
                </button>
              </div>
              <textarea
                id={id}
                className="editor-html"
                value={value}
                spellCheck={false}
                autoFocus
                onChange={(e) => onChange(e.target.value)}
              />
            </>
          ) : (
            <>
              <Toolbar notify={notify} onAddImage={() => fileRef.current?.click()} onAddMath={addMath} onAddCode={addCode} onShowHtml={() => setSource(true)} />
              <ContentEditable id={id} className="editor-input" />
            </>
          )}
        </div>
        <InputPlugin onImages={addImages} />
        <CaretPlugin />
        <MathPlugin onOpen={(key, tex, display) => setMath({ key, tex, display, selection: null })} />
        {/* after MathPlugin: its transform, registered later, would update the imported text and take the focus */}
        <ValuePlugin value={value} onChange={onChange} />
        {autoFocus && <AutoFocusPlugin />}
        <CodePlugin onOpen={(key, text, language) => setCode({ key, code: text, language, selection: null })} />
        <EditorRefPlugin editorRef={ref} />
      </LexicalExtensionComposer>
      <input
        ref={fileRef}
        type="file"
        accept="image/*,.heic,.heif"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) void addImages(imagesOf(e.target.files))
          e.target.value = ''
        }}
      />
      {cropQueue[0] && (
        <CropDialog
          key={cropQueue[0].id}
          image={cropQueue[0]}
          onCancel={nextCrop}
          onDone={(image) => {
            nextCrop()
            void insertImages([image])
          }}
        />
      )}
      {code && (
        <CodeDialog
          code={code.code}
          language={code.language}
          isNew={!code.key}
          onSave={saveCode}
          onDelete={removeCode}
          onCancel={() => setCode(null)}
        />
      )}
      {math && (
        <MathDialog
          tex={math.tex}
          display={math.display}
          isNew={!math.key}
          onSave={saveMath}
          onDelete={removeMath}
          onCancel={() => setMath(null)}
        />
      )}
    </div>
  )
}
