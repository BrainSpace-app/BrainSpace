import {
  DecoratorNode,
  type DOMConversionMap,
  type DOMExportOutput,
  type LexicalNode,
  type NodeKey,
  type SerializedLexicalNode,
  type Spread
} from 'lexical'
import { mediaUrl } from '../../../shared/api'

type SerializedImageNode = Spread<{ name: string }, SerializedLexicalNode>

/** An image from the media folder, stored in the field as `<img src="file name">` like in Anki. */
export class ImageNode extends DecoratorNode<React.JSX.Element> {
  __name: string

  static getType(): string {
    return 'image'
  }

  static clone(node: ImageNode): ImageNode {
    return new ImageNode(node.__name, node.__key)
  }

  constructor(name: string, key?: NodeKey) {
    super(key)
    this.__name = name
  }

  static importJSON(json: SerializedImageNode): ImageNode {
    return $createImageNode(json.name)
  }

  exportJSON(): SerializedImageNode {
    return { ...super.exportJSON(), name: this.__name }
  }

  static importDOM(): DOMConversionMap {
    return {
      img: () => ({
        conversion: (dom) => {
          // images pasted from web pages have URLs; only files in the media folder are kept
          const name = (dom as HTMLImageElement).getAttribute('src')
          return { node: name && !/[:/\\]/.test(name) ? $createImageNode(name) : null }
        },
        priority: 0
      })
    }
  }

  exportDOM(): DOMExportOutput {
    const img = document.createElement('img')
    img.setAttribute('src', this.__name)
    return { element: img }
  }

  createDOM(): HTMLElement {
    const span = document.createElement('span')
    span.className = 'editor-image'
    return span
  }

  updateDOM(): false {
    return false
  }

  isInline(): boolean {
    return true
  }

  decorate(): React.JSX.Element {
    return <img src={mediaUrl(this.__name)} alt="" draggable={false} />
  }
}

export const $createImageNode = (name: string): ImageNode => new ImageNode(name)

export const $isImageNode = (node: LexicalNode | null | undefined): node is ImageNode => node instanceof ImageNode
