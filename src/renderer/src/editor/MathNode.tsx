import {
  $applyNodeReplacement,
  $getSelection,
  $isRangeSelection,
  createCommand,
  DecoratorNode,
  type DOMExportOutput,
  type EditorConfig,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
  type SerializedLexicalNode,
  type Spread,
  TextNode
} from 'lexical'
import { mathText, MathView } from '../components/MathView'

type SerializedMathNode = Spread<{ tex: string; display: boolean }, SerializedLexicalNode>

export interface MathTarget {
  key: NodeKey
  tex: string
  display: boolean
}

/** Asks the field to open the formula dialog for a formula in the editor. */
export const OPEN_MATH_COMMAND = createCommand<MathTarget>('OPEN_MATH_COMMAND')

/** A formula, shown typeset. In the field it is stored as Anki does: \( inline \) or \[ display \]. */
export class MathNode extends DecoratorNode<React.JSX.Element> {
  __tex: string
  __display: boolean

  static getType(): string {
    return 'math'
  }

  static clone(node: MathNode): MathNode {
    return new MathNode(node.__tex, node.__display, node.__key)
  }

  constructor(tex: string, display: boolean, key?: NodeKey) {
    super(key)
    this.__tex = tex
    this.__display = display
  }

  static importJSON(json: SerializedMathNode): MathNode {
    return $createMathNode(json.tex, json.display)
  }

  exportJSON(): SerializedMathNode {
    return { ...super.exportJSON(), tex: this.__tex, display: this.__display }
  }

  exportDOM(): DOMExportOutput {
    return { element: document.createTextNode(this.getTextContent()) }
  }

  getTextContent(): string {
    return mathText(this.__tex, this.__display)
  }

  setFormula(tex: string, display: boolean): void {
    const writable = this.getWritable()
    writable.__tex = tex
    writable.__display = display
  }

  createDOM(_config: EditorConfig): HTMLElement {
    const span = document.createElement('span')
    span.className = this.__display ? 'editor-math display' : 'editor-math'
    return span
  }

  updateDOM(prev: MathNode): boolean {
    return prev.__display !== this.__display
  }

  isInline(): boolean {
    return true
  }

  decorate(editor: LexicalEditor): React.JSX.Element {
    const target = { key: this.__key, tex: this.__tex, display: this.__display }
    return (
      <span
        role="button"
        title="Edit formula"
        onClick={() => editor.dispatchCommand(OPEN_MATH_COMMAND, target)}
      >
        <MathView tex={this.__tex} display={this.__display} />
      </span>
    )
  }
}

export const $createMathNode = (tex: string, display: boolean): MathNode =>
  $applyNodeReplacement(new MathNode(tex, display))

export const $isMathNode = (node: LexicalNode | null | undefined): node is MathNode => node instanceof MathNode

const MATH = /\\\(([\s\S]*?)\\\)|\\\[([\s\S]*?)\\\]/

/** Turns typed or loaded \( … \) and \[ … \] text into formula nodes. */
export function registerMathTransform(editor: LexicalEditor): () => void {
  return editor.registerNodeTransform(TextNode, (node) => {
    if (!node.isSimpleText()) return
    const text = node.getTextContent()
    const m = MATH.exec(text)
    if (!m) return
    const end = m.index + m[0].length
    const parts = node.splitText(...[m.index, end].filter((o) => o > 0 && o < text.length))
    const target = parts.find((p) => p.getTextContent() === m[0])
    if (!target) return
    const sel = $getSelection()
    const typing = $isRangeSelection(sel) && sel.anchor.key === target.getKey()
    const math = $createMathNode((m[1] ?? m[2]).trim(), m[2] !== undefined)
    // the rest of the text is transformed again, so later formulas follow
    target.replace(math)
    if (typing) math.selectNext(0, 0)
  })
}
