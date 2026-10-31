import {
  $applyNodeReplacement,
  createCommand,
  DecoratorNode,
  type DOMConversionMap,
  type DOMExportOutput,
  type EditorConfig,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
  type SerializedLexicalNode,
  type Spread
} from 'lexical'
import { languageOf } from '../code'
import { CodeView } from '../components/CodeView'

type SerializedCodeNode = Spread<{ code: string; language: string }, SerializedLexicalNode>

export interface CodeTarget {
  key: NodeKey
  code: string
  language: string
}

/** Asks the field to open the code dialog for a code block in the editor. */
export const OPEN_CODE_COMMAND = createCommand<CodeTarget>('OPEN_CODE_COMMAND')

/**
 * A code block, shown highlighted; click it to edit. In the field it is stored as
 * <pre data-language="…"><code>…</code></pre> (the language may be empty: it is then detected).
 */
export class CodeNode extends DecoratorNode<React.JSX.Element> {
  __code: string
  __language: string

  static getType(): string {
    return 'code-block'
  }

  static clone(node: CodeNode): CodeNode {
    return new CodeNode(node.__code, node.__language, node.__key)
  }

  constructor(code: string, language: string, key?: NodeKey) {
    super(key)
    this.__code = code
    this.__language = language
  }

  static importJSON(json: SerializedCodeNode): CodeNode {
    return $createCodeNode(json.code, json.language)
  }

  exportJSON(): SerializedCodeNode {
    return { ...super.exportJSON(), code: this.__code, language: this.__language }
  }

  static importDOM(): DOMConversionMap {
    return {
      pre: () => ({
        conversion: (pre) => ({ node: $createCodeNode((pre.textContent ?? '').replace(/\n$/, ''), languageOf(pre)) }),
        priority: 3
      })
    }
  }

  exportDOM(): DOMExportOutput {
    const pre = document.createElement('pre')
    if (this.__language) pre.setAttribute('data-language', this.__language)
    const code = document.createElement('code')
    code.textContent = this.__code
    pre.append(code)
    return { element: pre }
  }

  getTextContent(): string {
    return this.__code
  }

  setCode(code: string, language: string): void {
    const writable = this.getWritable()
    writable.__code = code
    writable.__language = language
  }

  createDOM(_config: EditorConfig): HTMLElement {
    const div = document.createElement('div')
    div.className = 'editor-code'
    return div
  }

  updateDOM(): boolean {
    return false
  }

  isInline(): boolean {
    return false
  }

  decorate(editor: LexicalEditor): React.JSX.Element {
    const target = { key: this.__key, code: this.__code, language: this.__language }
    return (
      <div role="button" title="Edit code" onClick={() => editor.dispatchCommand(OPEN_CODE_COMMAND, target)}>
        <CodeView code={this.__code} language={this.__language} />
      </div>
    )
  }
}

export const $createCodeNode = (code: string, language: string): CodeNode =>
  $applyNodeReplacement(new CodeNode(code, language))

export const $isCodeNode = (node: LexicalNode | null | undefined): node is CodeNode => node instanceof CodeNode
