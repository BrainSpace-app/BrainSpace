import type { EditorView } from '@codemirror/view'
import type { NoteEditorHandle } from '../../../shared/pluginUi'
import { Button } from '../components/shadcn/button'
import styles from '../css/Note.module.css'
import type { Notify } from '../util'
import { useHostFor } from './host'
import { PluginNode } from './PluginBoundary'
import { useVisibleContributions } from './registry'
import { attempt } from './slots'

/** The notes editor's text as a toolbar tool sees it; every change is a transaction of the editor, so undo and saving work as for typing. */
export function noteHandle(view: EditorView, path: string): NoteEditorHandle {
  return {
    path,
    text: () => view.state.doc.toString(),
    selectedText: () => view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to),
    replaceSelection: (text) => view.dispatch(view.state.replaceSelection(text), { scrollIntoView: true, userEvent: 'input' }),
    insertText: (text) => {
      const at = view.state.selection.main.head
      view.dispatch({ changes: { from: at, insert: text }, selection: { anchor: at + text.length }, scrollIntoView: true, userEvent: 'input' })
    }
  }
}

/** The plug-ins' tools, as a row of buttons above the notes editor. */
export function PluginNoteTools({ editor, path, notify }: { editor: EditorView | null; path: string; notify: Notify }) {
  const tools = useVisibleContributions('noteTool')
  const hostFor = useHostFor()
  if (!editor || tools.length === 0) return null
  return (
    <div className={styles.tools} role="toolbar" aria-label="Plug-in tools">
      {tools.map(({ pluginId, item }) => (
        <Button
          key={`${pluginId}/${item.id}`}
          type="button"
          variant="ghost"
          size="icon-sm"
          title={item.label}
          aria-label={item.label}
          // the editor keeps its selection
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => attempt(pluginId, notify, () => item.run(noteHandle(editor, path), hostFor(pluginId)))}
        >
          <PluginNode pluginId={pluginId} node={item.icon} />
        </Button>
      ))}
    </div>
  )
}
