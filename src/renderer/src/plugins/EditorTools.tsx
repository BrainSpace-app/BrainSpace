import { $generateNodesFromDOM } from '@lexical/html'
import { $getRoot, $getSelection, $insertNodes, $isRangeSelection, type LexicalEditor } from 'lexical'
import DOMPurify from 'dompurify'
import { Toolbar } from 'radix-ui'
import type { EditorHandle } from '../../../shared/pluginUi'
import { cleanStyle } from '../../../shared/cardHtml'
import { CARD_HTML } from '../components/CardContent'
import type { Notify } from '../util'
import { useHostFor } from './host'
import { PluginNode } from './PluginBoundary'
import { useVisibleContributions } from './registry'
import { attempt } from './slots'

const purifier = DOMPurify(window)
purifier.addHook('afterSanitizeAttributes', (node) => {
  if (node.nodeName !== 'IMG') return
  const src = node.getAttribute('src')
  if (!src || /[:/\\]/.test(src)) node.removeAttribute('src')
})
purifier.addHook('uponSanitizeAttribute', (node, data) => {
  if (data.attrName !== 'style') return
  const style = cleanStyle(data.attrValue, node.nodeName)
  if (style) data.attrValue = style
  else data.keepAttr = false
})

/** The card editor's text as a toolbar tool sees it. */
export function editorHandle(editor: LexicalEditor): EditorHandle {
  const atSelection = (change: () => void): void =>
    editor.update(() => {
      if (!$getSelection()) $getRoot().selectEnd()
      change()
    })
  return {
    selectedText: () => editor.getEditorState().read(() => $getSelection()?.getTextContent() ?? ''),
    replaceSelection: (text) =>
      atSelection(() => {
        const selection = $getSelection()
        if ($isRangeSelection(selection)) selection.insertRawText(text)
      }),
    insertHtml: (html) => {
      const clean = purifier.sanitize(html, CARD_HTML)
      atSelection(() => $insertNodes($generateNodesFromDOM(editor, new DOMParser().parseFromString(clean, 'text/html'))))
    }
  }
}

/** The plug-ins' tools, as buttons of the card editor's toolbar. */
export function PluginEditorTools({ editor, notify }: { editor: LexicalEditor; notify: Notify }) {
  const tools = useVisibleContributions('editorTool')
  const hostFor = useHostFor()
  if (tools.length === 0) return null
  return (
    <>
      <span className="sep" />
      {tools.map(({ pluginId, item }) => (
        <Toolbar.Button
          key={`${pluginId}/${item.id}`}
          title={item.label}
          aria-label={item.label}
          // like the toolbar's own buttons: the editor keeps its selection
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => attempt(pluginId, notify, () => item.run(editorHandle(editor), hostFor(pluginId)))}
        >
          <PluginNode pluginId={pluginId} node={item.icon} />
        </Toolbar.Button>
      ))}
    </>
  )
}
