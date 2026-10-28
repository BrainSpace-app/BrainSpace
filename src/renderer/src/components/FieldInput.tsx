import { HistoryExtension } from '@lexical/history'
import { $generateHtmlFromNodes, $generateNodesFromDOM } from '@lexical/html'
import { INSERT_ORDERED_LIST_COMMAND, INSERT_UNORDERED_LIST_COMMAND, ListExtension } from '@lexical/list'
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext'
import { ContentEditable } from '@lexical/react/LexicalContentEditable'
import { EditorRefPlugin } from '@lexical/react/LexicalEditorRefPlugin'
import { LexicalExtensionComposer } from '@lexical/react/LexicalExtensionComposer'
import { DRAG_DROP_PASTE, RichTextExtension } from '@lexical/rich-text'
import { mergeRegister } from '@lexical/utils'
import {
  $createParagraphNode,
  $getRoot,
  $getSelection,
  $insertNodes,
  $isRangeSelection,
  $isTextNode,
  CLEAR_HISTORY_COMMAND,
  COMMAND_PRIORITY_HIGH,
  COMMAND_PRIORITY_LOW,
  defineExtension,
  FORMAT_TEXT_COMMAND,
  KEY_ENTER_COMMAND,
  type LexicalEditor,
  type TextFormatType
} from 'lexical'
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react'
import { $createImageNode, ImageNode } from '../editor/ImageNode'
import { errorMessage, type Notify } from '../util'
import { CardContent, hasMath } from './CardContent'
import { canCrop, CropDialog, type PendingImage } from './CropDialog'

const IMPORT_TAG = 'field-import'

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const isHeic = (name: string): boolean => /\.(heic|heif)$/i.test(name)

/** Image files, including HEIC photos, which the browser gives no image type on some systems. */
const imagesOf = (files: Iterable<File>): File[] =>
  [...files].filter((f) => f.type.startsWith('image/') || isHeic(f.name))

let nextImageId = 0

/** Pasted images have no useful name; give them an extension from their type. */
const fileName = (f: File): string =>
  /\.\w+$/.test(f.name) ? f.name : `image.${f.type.split('/')[1]?.replace('svg+xml', 'svg') ?? 'png'}`

/** Loads a stored field. Plain text (from CSV or older cards) keeps its line breaks. */
function $importField(editor: LexicalEditor, value: string): void {
  const html = /<[a-z!/]/i.test(value) ? value : escapeHtml(value).replace(/\r?\n/g, '<br>')
  const dom = new DOMParser().parseFromString(html, 'text/html')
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
  for (const el of body.querySelectorAll('*')) {
    for (const { name } of [...el.attributes]) {
      if (!(el.tagName === 'IMG' && name === 'src')) el.removeAttribute(name)
    }
  }
  // Lexical writes bold text as <b><strong>…</strong></b>
  for (const el of body.querySelectorAll('span, b strong, i em')) el.replaceWith(...el.childNodes)
  if (!body.textContent?.trim() && !body.querySelector('img')) return ''
  const only = body.children.length === 1 && body.firstElementChild
  return (only && only.tagName === 'P' ? only.innerHTML : body.innerHTML).trim()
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
    editor.update(() => $importField(editor, value), { tag: IMPORT_TAG, discrete: true })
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

const FORMATS: { format: TextFormatType; label: ReactNode; title: string }[] = [
  { format: 'bold', label: <b>B</b>, title: 'Bold (⌘/Ctrl + B)' },
  { format: 'italic', label: <i>I</i>, title: 'Italic (⌘/Ctrl + I)' },
  { format: 'underline', label: <u>U</u>, title: 'Underline (⌘/Ctrl + U)' }
]

function Toolbar({ onAddImage }: { onAddImage: () => void }) {
  const [editor] = useLexicalComposerContext()
  const [active, setActive] = useState<ReadonlySet<TextFormatType>>(new Set())

  useEffect(
    () =>
      editor.registerUpdateListener(({ editorState }) =>
        editorState.read(() => {
          const sel = $getSelection()
          setActive(new Set($isRangeSelection(sel) ? FORMATS.map((f) => f.format).filter((f) => sel.hasFormat(f)) : []))
        })
      ),
    [editor]
  )

  /** Wraps the selection in \( \), or puts the cursor between them. */
  const insertMath = (): void => {
    editor.update(() => {
      const sel = $getSelection()
      if (!$isRangeSelection(sel)) return
      const tex = sel.getTextContent()
      sel.insertText(`\\(${tex}\\)`)
      const after = $getSelection()
      if (tex || !$isRangeSelection(after)) return
      const node = after.anchor.getNode()
      const offset = after.anchor.offset - 2
      if ($isTextNode(node)) node.select(offset, offset)
    })
    editor.focus()
  }

  // buttons keep the editor's selection by not taking focus
  const keepFocus = (e: React.MouseEvent): void => e.preventDefault()
  return (
    <div className="editor-toolbar">
      {FORMATS.map(({ format, label, title }) => (
        <button
          key={format}
          type="button"
          title={title}
          className={active.has(format) ? 'active' : ''}
          onMouseDown={keepFocus}
          onClick={() => editor.dispatchCommand(FORMAT_TEXT_COMMAND, format)}
        >
          {label}
        </button>
      ))}
      <span className="sep" />
      <button type="button" title="Bulleted list" onMouseDown={keepFocus}
        onClick={() => editor.dispatchCommand(INSERT_UNORDERED_LIST_COMMAND, undefined)}>
        • List
      </button>
      <button type="button" title="Numbered list" onMouseDown={keepFocus}
        onClick={() => editor.dispatchCommand(INSERT_ORDERED_LIST_COMMAND, undefined)}>
        1. List
      </button>
      <span className="sep" />
      <button type="button" title="Formula: \( inline \) or \[ display \]" onMouseDown={keepFocus} onClick={insertMath}>
        ∑ Math
      </button>
      <button type="button" title="Add image (or paste or drop one)" onMouseDown={keepFocus} onClick={onAddImage}>
        Image
      </button>
    </div>
  )
}

const FIELD_EXTENSION = defineExtension({
  name: '@brainspace/field',
  namespace: 'BrainSpaceField',
  dependencies: [RichTextExtension, HistoryExtension, ListExtension],
  nodes: [ImageNode],
  theme: { paragraph: 'editor-p', text: { underline: 'editor-u', strikethrough: 'editor-s' } },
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

  const insertImages = async (images: PendingImage[]): Promise<void> => {
    try {
      const names = await Promise.all(images.map((i) => window.api.saveImage(i.name, i.data)))
      const editor = ref.current
      editor?.update(() => {
        if (!$getSelection()) $getRoot().selectEnd()
        $insertNodes(names.map($createImageNode))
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
        files.map(async (f): Promise<PendingImage> => {
          const image = { name: fileName(f), data: new Uint8Array(await f.arrayBuffer()) }
          const converted = isHeic(image.name) ? await window.api.convertHeic(image.name, image.data) : image
          return { id: nextImageId++, ...converted }
        })
      )
      const direct = images.filter((i) => !canCrop(i.name))
      if (direct.length > 0) await insertImages(direct)
      setCropQueue((q) => [...q, ...images.filter((i) => canCrop(i.name))])
    } catch (e) {
      notify(errorMessage(e), 'error')
    }
  }

  const nextCrop = (): void => setCropQueue((q) => q.slice(1))

  return (
    <div className="field">
      <label className="field-head" htmlFor={id}>
        {label}
      </label>
      <LexicalExtensionComposer extension={FIELD_EXTENSION} contentEditable={null}>
        <div className="editor">
          <Toolbar onAddImage={() => fileRef.current?.click()} />
          <ContentEditable id={id} className="editor-input" autoFocus={autoFocus} />
        </div>
        <ValuePlugin value={value} onChange={onChange} />
        <InputPlugin onImages={addImages} />
        <EditorRefPlugin editorRef={ref} />
      </LexicalExtensionComposer>
      <input
        ref={fileRef}
        type="file"
        accept="image/*,.heic,.heif"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) addImages(imagesOf(e.target.files))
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
            insertImages([image])
          }}
        />
      )}
      {hasMath(value) && (
        <div className="field-preview">
          <CardContent content={value} side="front" />
        </div>
      )}
    </div>
  )
}
