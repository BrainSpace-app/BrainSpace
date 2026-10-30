import { expect, it } from 'vitest'
import { toEditorHtml } from '../../shared/cardHtml'

it('keeps what the editor can make and removes the rest', () => {
  expect(toEditorHtml('<h3 style="text-align: left; font-size: 40px">Title</h3>')).toBe('<h3 style="text-align: left">Title</h3>')
  expect(toEditorHtml('<span style="color: #e5484d; position: fixed">red</span> <mark>key</mark>')).toBe(
    '<span style="color: #e5484d">red</span> <mark>key</mark>'
  )
  expect(toEditorHtml('<table><tr><th colspan="2">A</th></tr></table>')).toBe('<table><tr><th colspan="2">A</th></tr></table>')
  expect(toEditorHtml('<img src="a.png" width="200" onerror="alert(1)">')).toBe('<img src="a.png" width="200">')
  // tags beyond the editor go, their text stays; scripts go with their content
  expect(toEditorHtml('<details><summary>Hint</summary>text</details><script>alert(1)</script>')).toBe('Hinttext')
  expect(toEditorHtml('<a href="javascript:x" onclick="y">link</a> <small>note</small>')).toBe('link note')
})

it('leaves formulas and text that only looks like a tag alone', () => {
  expect(toEditorHtml('\\(x<y\\) and \\(a > b\\)')).toBe('\\(x<y\\) and \\(a > b\\)')
  expect(toEditorHtml('3 <x and y> 2')).toBe('3 <x and y> 2')
})
