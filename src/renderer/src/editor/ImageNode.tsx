import {
  $getNodeByKey,
  DecoratorNode,
  type DOMConversionMap,
  type DOMExportOutput,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
  type SerializedLexicalNode,
  type Spread
} from 'lexical'
import { mediaUrl } from '../../../shared/api'

type SerializedImageNode = Spread<{ name: string; width?: number | null }, SerializedLexicalNode>

const MIN_WIDTH = 40

/**
 * An image from the media folder, stored in the field as `<img src="file name">` like in Anki, with
 * `width="…"` once it was resized. Only the width is stored, so the image always keeps its proportions.
 */
export class ImageNode extends DecoratorNode<React.JSX.Element> {
  __name: string
  /** In CSS pixels; null for the image's own size (within the field's width). */
  __width: number | null

  static getType(): string {
    return 'image'
  }

  static clone(node: ImageNode): ImageNode {
    return new ImageNode(node.__name, node.__width, node.__key)
  }

  constructor(name: string, width: number | null = null, key?: NodeKey) {
    super(key)
    this.__name = name
    this.__width = width
  }

  static importJSON(json: SerializedImageNode): ImageNode {
    return $createImageNode(json.name, json.width ?? null)
  }

  exportJSON(): SerializedImageNode {
    return { ...super.exportJSON(), name: this.__name, width: this.__width }
  }

  setWidth(width: number | null): void {
    this.getWritable().__width = width
  }

  static importDOM(): DOMConversionMap {
    return {
      img: () => ({
        conversion: (dom) => {
          // images pasted from web pages have URLs; only files in the media folder are kept
          const name = (dom as HTMLImageElement).getAttribute('src')
          const width = Number.parseInt((dom as HTMLImageElement).getAttribute('width') ?? '', 10)
          return { node: name && !/[:/\\]/.test(name) ? $createImageNode(name, width > 0 ? width : null) : null }
        },
        priority: 0
      })
    }
  }

  exportDOM(): DOMExportOutput {
    const img = document.createElement('img')
    img.setAttribute('src', this.__name)
    if (this.__width) img.setAttribute('width', String(this.__width))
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

  decorate(editor: LexicalEditor): React.JSX.Element {
    const key = this.__key
    // The browser cannot put the caret next to an image by clicking it, e.g. between an image and a
    // formula. A click on the right half puts it after the image, on the left half before it.
    const onMouseDown = (e: React.MouseEvent<HTMLImageElement>): void => {
      e.preventDefault()
      const box = e.currentTarget.getBoundingClientRect()
      const after = e.clientX > box.left + box.width / 2
      editor.update(() => {
        const node = $getNodeByKey(key)
        if (after) node?.selectNext(0, 0)
        else node?.selectPrevious()
      })
      editor.focus()
    }
    const setWidth = (width: number | null): void =>
      editor.update(() => {
        const node = $getNodeByKey(key)
        if (node instanceof ImageNode) node.setWidth(width)
      })
    return (
      <span className="image-frame">
        <img
          src={mediaUrl(this.__name)}
          alt=""
          draggable={false}
          onMouseDown={onMouseDown}
          style={this.__width ? { width: this.__width, maxHeight: 'none' } : undefined}
        />
        <ResizeHandle onResize={setWidth} />
      </span>
    )
  }
}

/**
 * The corner of an image: dragging it changes the width, and the height follows. Double-click
 * goes back to the image's own size.
 */
function ResizeHandle({ onResize }: { onResize: (width: number | null) => void }) {
  return (
    <span
      className="image-resize"
      title="Drag to resize, double-click for the original size"
      onMouseDown={(e) => e.preventDefault()}
      onDoubleClick={() => onResize(null)}
      onPointerDown={(e) => {
        e.preventDefault()
        e.stopPropagation()
        const handle = e.currentTarget
        const img = handle.previousElementSibling as HTMLImageElement
        // at most the width of the field
        const max = img.closest('.editor-input')?.clientWidth ?? 2000
        const startX = e.clientX
        const startWidth = img.getBoundingClientRect().width
        let width = startWidth
        handle.setPointerCapture(e.pointerId)
        const move = (ev: PointerEvent): void => {
          width = Math.round(Math.min(Math.max(startWidth + ev.clientX - startX, MIN_WIDTH), max - 30))
          // only the width changes while dragging, so the image stays proportional
          img.style.width = `${width}px`
          img.style.maxHeight = 'none'
        }
        const up = (): void => {
          handle.removeEventListener('pointermove', move)
          handle.removeEventListener('pointerup', up)
          if (Math.abs(width - startWidth) >= 1) onResize(width)
        }
        handle.addEventListener('pointermove', move)
        handle.addEventListener('pointerup', up)
      }}
    />
  )
}

export const $createImageNode = (name: string, width: number | null = null): ImageNode => new ImageNode(name, width)

/** Image nodes at their own size. (Not `names.map($createImageNode)`: map would pass the list position as the width.) */
export const $createImageNodes = (names: readonly string[]): ImageNode[] => names.map((name) => $createImageNode(name))

export const $isImageNode = (node: LexicalNode | null | undefined): node is ImageNode => node instanceof ImageNode
