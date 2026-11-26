import { describe, expect, it } from 'vitest'
import { PASSAGE_CHARS, passagesOf, passageText } from '../passages'

const sentence = (n: number): string => `Sentence number ${n} says a little about training a network.`

describe('passages of a note', () => {
  it('puts the paragraphs below a heading together, with the heading path and their lines', () => {
    const note = ['# Neural nets', '', 'A net learns from examples.', 'It has layers.', '', '## Training', '', 'Backpropagation sends the error back.', '', 'Gradients go down.'].join('\n')
    expect(passagesOf(note)).toEqual([
      { headings: ['Neural nets'], firstLine: 3, lastLine: 4, text: 'A net learns from examples. It has layers.' },
      { headings: ['Neural nets', 'Training'], firstLine: 8, lastLine: 10, text: 'Backpropagation sends the error back.\nGradients go down.' }
    ])
  })

  it('leaves a heading when a heading of its level or above comes', () => {
    const note = ['# A', '## B', 'one', '# C', 'two', '### D', 'three', '## E', 'four'].join('\n')
    expect(passagesOf(note).map((p) => [p.headings, p.text])).toEqual([
      [['A', 'B'], 'one'],
      [['C'], 'two'],
      [['C', 'D'], 'three'],
      [['C', 'E'], 'four']
    ])
  })

  it('embeds the heading path in front of the text', () => {
    expect(passageText({ headings: ['Neural nets', 'Training'], text: 'Gradients go down.' })).toBe('Neural nets › Training: Gradients go down.')
    expect(passageText({ headings: [], text: 'Alone.' })).toBe('Alone.')
  })

  it('starts a new passage when the next paragraph does not fit, and counts the heading towards the size', () => {
    const paragraphs = Array.from({ length: 12 }, (_, n) => sentence(n))
    const note = ['# A heading of some length', '', ...paragraphs.flatMap((p) => [p, ''])].join('\n')
    const passages = passagesOf(note)
    expect(passages.length).toBeGreaterThan(1)
    for (const p of passages) expect(passageText(p).length).toBeLessThanOrEqual(PASSAGE_CHARS)
    expect(passages.map((p) => p.text).join('\n')).toBe(paragraphs.join('\n'))
    expect(passages[1].firstLine).toBe(passages[0].lastLine + 2)
  })

  it('cuts a long paragraph at the ends of its sentences, with the lines of each part', () => {
    const lines = Array.from({ length: 20 }, (_, n) => sentence(n))
    const passages = passagesOf(lines.join('\n'))
    expect(passages.length).toBeGreaterThan(1)
    for (const p of passages) {
      expect(p.text.length).toBeLessThanOrEqual(PASSAGE_CHARS)
      expect(p.text).toMatch(/^Sentence number \d+ .*network\.$/)
      expect(p.text).toBe(lines.slice(p.firstLine - 1, p.lastLine).join(' '))
    }
    expect(passages[0].firstLine).toBe(1)
    expect(passages.at(-1)!.lastLine).toBe(20)
  })

  it('cuts a sentence longer than a passage between words', () => {
    const long = Array.from({ length: 200 }, (_, n) => `word${n}`).join(' ')
    const passages = passagesOf(long)
    expect(passages.length).toBeGreaterThan(1)
    for (const p of passages) expect(p.text.length).toBeLessThanOrEqual(PASSAGE_CHARS)
    expect(passages.map((p) => p.text).join(' ')).toBe(long)
  })

  it('keeps a code block and a formula whole, with blank lines in them', () => {
    const code = ['```python', 'def train(net):', '', '    return net', '```']
    const formula = ['$$', 'E = \\frac{1}{2} (y - t)^2', '$$']
    const note = ['# Code', 'Before.', '', ...code, '', ...formula, 'After.'].join('\n')
    expect(passagesOf(note)).toEqual([{ headings: ['Code'], firstLine: 2, lastLine: 13, text: ['Before.', ...code, ...formula, 'After.'].join('\n') }])
  })

  it('does not take a "#" inside a code block for a heading', () => {
    const note = ['# Shell', '```sh', '# a comment', 'ls', '```'].join('\n')
    expect(passagesOf(note).map((p) => p.headings)).toEqual([['Shell']])
  })

  it('cuts a code block between its lines only when it is longer than a passage on its own', () => {
    const lines = Array.from({ length: 40 }, (_, n) => `const value${n} = compute(${n}) // step ${n}`)
    const passages = passagesOf(['```js', ...lines, '```'].join('\n'))
    expect(passages.length).toBeGreaterThan(1)
    for (const p of passages) expect(p.text.length).toBeLessThanOrEqual(PASSAGE_CHARS)
    expect(passages.map((p) => p.text).join('\n')).toBe(['```js', ...lines, '```'].join('\n'))
    expect(passages[1].firstLine).toBe(passages[0].lastLine + 1)
  })

  it('leaves out images and link targets, and a paragraph that is only an image', () => {
    const note = ['![diagram](attachments/image-1.png)', '', 'See ![x](a.png) the [docs](https://example.com) and [[Training|the training note]] or [[Layers#Dense]].', '<img src="b.png">'].join('\n')
    expect(passagesOf(note)).toEqual([{ headings: [], firstLine: 3, lastLine: 4, text: 'See the docs and the training note or Layers.' }])
  })

  it('skips front matter but keeps counting its lines', () => {
    expect(passagesOf(['---', 'tags: [ml]', '---', 'Body.'].join('\n'))).toEqual([{ headings: [], firstLine: 4, lastLine: 4, text: 'Body.' }])
  })

  it('makes no passage of an empty note or one with only headings', () => {
    expect(passagesOf('')).toEqual([])
    expect(passagesOf('# Title\n\n## Empty\n')).toEqual([])
  })

  it('reads Windows line ends', () => {
    expect(passagesOf('# A\r\nOne.\r\n\r\nTwo.')).toEqual([{ headings: ['A'], firstLine: 2, lastLine: 4, text: 'One.\nTwo.' }])
  })

  it('ends a formula at the line with its closing $$, also with text after it', () => {
    const note = ['# Energy', '$$', 'E = mc^2', '$$,', 'where m is the mass.', '', '# Momentum', 'p = mv'].join('\n')
    expect(passagesOf(note).map((p) => [p.headings, p.text])).toEqual([
      [['Energy'], '$$\nE = mc^2\n$$,\nwhere m is the mass.'],
      [['Momentum'], 'p = mv']
    ])
    expect(passagesOf('$$x$$ is the energy.\n# Next\nText.').map((p) => p.headings)).toEqual([[], ['Next']])
  })

  it('takes a $$ without a closing one for text', () => {
    expect(passagesOf('Costs $$ a lot.\n\n# Next\nText.').map((p) => [p.headings, p.text])).toEqual([
      [[], 'Costs $$ a lot.'],
      [['Next'], 'Text.']
    ])
  })

  it('reads a note that starts with a byte order mark', () => {
    expect(passagesOf('\uFEFF# Title\nText.')).toEqual([{ headings: ['Title'], firstLine: 2, lastLine: 2, text: 'Text.' }])
  })

  it('takes a rule at the top for a rule, not for front matter', () => {
    expect(passagesOf(['---', 'Intro text.', '---', 'More.'].join('\n')).map((p) => p.text)).toEqual(['--- Intro text. --- More.'])
  })

  it('puts only the innermost headings in front when the whole path would leave too little room', () => {
    const long = 'A heading that goes on and on for quite a while, much longer'
    const headings = [long, `${long} again`, 'Inner']
    const passage = { headings, text: 'Text.' }
    expect(passageText(passage)).toBe(`${long} again › Inner: Text.`)
    const huge = { headings: ['x'.repeat(500)], text: 'Text.' }
    expect(passageText(huge).length).toBeLessThanOrEqual(PASSAGE_CHARS)
    const note = ['# ' + 'y'.repeat(400), '', ...Array.from({ length: 10 }, (_, n) => `Sentence number ${n} about the topic.`)].join('\n')
    for (const p of passagesOf(note)) expect(passageText(p).length).toBeLessThanOrEqual(PASSAGE_CHARS)
  })
})
