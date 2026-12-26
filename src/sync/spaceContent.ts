import * as Y from 'yjs'
import { Tree } from './libraryTree'

export interface SpaceContent {
  files: string[]
  images: string[]
}

export function contentOf(state: Uint8Array): SpaceContent {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, state)
  const files = [...new Tree(doc).nodes.values()].flatMap((node) => (node.kind === 'file' ? [node.hash] : []))
  const images = [...doc.getMap<string>('media').keys()]
  doc.destroy()
  return { files: [...new Set(files)], images }
}
