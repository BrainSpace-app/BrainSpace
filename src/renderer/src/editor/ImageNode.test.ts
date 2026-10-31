import { createEditor } from 'lexical'
import { expect, it } from 'vitest'
import { $createImageNode, $createImageNodes, ImageNode } from './ImageNode'

/** Runs `read` in an editor with image nodes, without a window. */
function inEditor<T>(read: () => T): T {
  const editor = createEditor({ nodes: [ImageNode], onError: (e) => { throw e } })
  let result: T
  editor.update(() => { result = read() }, { discrete: true })
  return result!
}

it('inserts several images with their own size, not their position in the list', () => {
  // dropping several GIFs or SVGs: the second image was saved one pixel wide
  const widths = inEditor(() => $createImageNodes(['a.gif', 'b.svg', 'c.gif', 'd.svg']).map((n) => n.__width))
  expect(widths).toEqual([null, null, null, null])
})

it('keeps a width that is given', () => {
  expect(inEditor(() => $createImageNode('a.png', 320).__width)).toBe(320)
})
