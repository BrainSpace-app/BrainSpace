import { expect, it } from 'vitest'
import { cleanStyle, imageRefs, toEditorHtml } from '../../shared/cardHtml'

it('keeps what the editor can make and removes the rest', () => {
  expect(toEditorHtml('<h3 style="text-align: left; font-size: 40px">Title</h3>')).toBe('<h3 style="text-align: left">Title</h3>')
  expect(toEditorHtml('<span style="color: #e5484d; position: fixed">red</span> <mark>key</mark>')).toBe(
    '<span style="color: #e5484d">red</span> <mark>key</mark>'
  )
  expect(toEditorHtml('<span data-pdf-ref="pdf:Lecture 1.pdf#page=4" onclick="x">Lecture 1 · p. 4</span>')).toBe(
    '<span data-pdf-ref="pdf:Lecture 1.pdf#page=4">Lecture 1 · p. 4</span>'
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

it('finds the images of a field however their src is written', () => {
  expect(imageRefs('<img src="a.png">')).toEqual(['a.png'])
  // as imported from Anki: single quotes, no quotes, other attributes around it, upper case, spaces
  expect(imageRefs("<img src='diagram.png'>")).toEqual(['diagram.png'])
  expect(imageRefs('<img src=chart.png>')).toEqual(['chart.png'])
  expect(imageRefs('<img alt="x" width="200" src="b.jpg" class=big>')).toEqual(['b.jpg'])
  expect(imageRefs('<IMG SRC = \'c.gif\' />')).toEqual(['c.gif'])
  // names are decoded like the importer does, so they are found in the media folder
  expect(imageRefs('<img src="a&amp;b.png">')).toEqual(['a&b.png'])
  expect(imageRefs('<img src="one.png"> text <img src=\'two.png\'><br>')).toEqual(['one.png', 'two.png'])
  expect(imageRefs('<p>no picture</p> <b src="x.png">')).toEqual([])
})

it('drops the black text and white background that pasted text brings along, so it shows in the dark theme', () => {
  expect(cleanStyle('color: rgb(34, 34, 34); font-weight: 600;', 'SPAN')).toBe('')
  expect(cleanStyle('color: black', 'SPAN')).toBe('')
  expect(cleanStyle('color: #000', 'SPAN')).toBe('')
  expect(cleanStyle('color: #333333ff', 'SPAN')).toBe('')
  expect(cleanStyle('background-color: rgb(255, 255, 255); color: rgb(0, 0, 0)', 'SPAN')).toBe('')
  expect(cleanStyle('background-color: #fafafa', 'SPAN')).toBe('')
  expect(toEditorHtml('<span style="color: rgb(34, 34, 34)">text</span>')).toBe('<span>text</span>')
})

it('keeps real colors, even dark or light ones', () => {
  expect(cleanStyle('color: #e5484d', 'SPAN')).toBe('color: #e5484d')
  expect(cleanStyle('color: navy', 'SPAN')).toBe('color: navy')
  expect(cleanStyle('color: rgb(0, 0, 128)', 'SPAN')).toBe('color: rgb(0, 0, 128)')
  expect(cleanStyle('color: #8b8d98', 'SPAN')).toBe('color: #8b8d98')
  expect(cleanStyle('background-color: #f5a52433', 'SPAN')).toBe('background-color: #f5a52433')
  expect(cleanStyle('background-color: rgb(255, 255, 200)', 'SPAN')).toBe('background-color: rgb(255, 255, 200)')
  // white text is kept: on a dark background it is readable, and the theme sets the card's background
  expect(cleanStyle('color: white', 'SPAN')).toBe('color: white')
})
