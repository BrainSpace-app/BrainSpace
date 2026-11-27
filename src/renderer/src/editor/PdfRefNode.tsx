import {
  DecoratorNode,
  type DOMConversionMap,
  type DOMExportOutput,
  type LexicalNode,
  type NodeKey,
  type SerializedLexicalNode,
  type Spread
} from 'lexical'
import { parsePdfRef } from '../../../shared/pdfs'
import { openPdfReference } from '../pdfSession'

type SerializedPdfRefNode = Spread<{ ref: string; label: string }, SerializedLexicalNode>

export class PdfRefNode extends DecoratorNode<React.JSX.Element> {
  __ref: string
  __label: string

  static getType(): string {
    return 'pdf-ref'
  }

  static clone(node: PdfRefNode): PdfRefNode {
    return new PdfRefNode(node.__ref, node.__label, node.__key)
  }

  constructor(ref: string, label: string, key?: NodeKey) {
    super(key)
    this.__ref = ref
    this.__label = label
  }

  static importJSON(json: SerializedPdfRefNode): PdfRefNode {
    return $createPdfRefNode(json.ref, json.label)
  }

  exportJSON(): SerializedPdfRefNode {
    return { ...super.exportJSON(), ref: this.__ref, label: this.__label }
  }

  static importDOM(): DOMConversionMap {
    return {
      span: (node) => {
        if (!node.hasAttribute('data-pdf-ref')) return null
        return {
          conversion: (dom) => {
            const ref = dom.getAttribute('data-pdf-ref') ?? ''
            const label = dom.textContent?.trim() || ref
            return { node: parsePdfRef(ref) ? $createPdfRefNode(ref, label) : null }
          },
          priority: 2
        }
      }
    }
  }

  exportDOM(): DOMExportOutput {
    const span = document.createElement('span')
    span.setAttribute('data-pdf-ref', this.__ref)
    span.textContent = this.__label
    return { element: span }
  }

  createDOM(): HTMLElement {
    const span = document.createElement('span')
    span.className = 'editor-pdf-ref'
    return span
  }

  updateDOM(): false {
    return false
  }

  getTextContent(): string {
    return this.__label
  }

  isInline(): boolean {
    return true
  }

  decorate(): React.JSX.Element {
    return (
      <span
        data-pdf-ref={this.__ref}
        contentEditable={false}
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          const parsed = parsePdfRef(this.__ref)
          if (parsed) openPdfReference(parsed)
        }}
      >
        {this.__label}
      </span>
    )
  }
}

export const $createPdfRefNode = (ref: string, label: string): PdfRefNode => new PdfRefNode(ref, label)

export const $isPdfRefNode = (node: LexicalNode | null | undefined): node is PdfRefNode => node instanceof PdfRefNode
