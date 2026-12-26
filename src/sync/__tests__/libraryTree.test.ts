import { expect, it } from 'vitest'
import * as Y from 'yjs'
import { Tree } from '../libraryTree'

it('numbers thousands of notes of one name in one pass, the same on every device', () => {
  const settle = (): string[] => {
    const tree = new Tree(new Y.Doc())
    for (let n = 0; n < 4000; n++) tree.add(`uid-${String(n).padStart(4, '0')}`, 'note', '', 'Note.md', { text: `text ${n}` })
    tree.add('uid-9', 'note', '', 'Note 3.md', { text: 'three' })
    tree.repair()
    return [...tree.nodes.values()].map((node) => node.name)
  }
  const started = performance.now()
  const names = settle()
  expect(performance.now() - started).toBeLessThan(2000)
  expect(new Set(names).size).toBe(4001)
  expect(names.slice(0, 4)).toEqual(['Note.md', 'Note 2.md', 'Note 4.md', 'Note 5.md'])
  expect(settle()).toEqual(names)
})

it('gives paths to folders that contain each other', () => {
  const doc = new Y.Doc()
  const tree = new Tree(doc)
  tree.add('uid-a', 'folder', '', 'A')
  tree.add('uid-b', 'folder', 'uid-a', 'B')
  tree.set('uid-a', { parent: 'uid-b' })
  const paths = new Tree(doc).paths()
  expect([...paths.keys()].sort()).toEqual(['uid-a', 'uid-b'])
})
