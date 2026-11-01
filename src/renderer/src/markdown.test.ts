import { expect, it } from 'vitest'
import { parseBlocks, parseInline } from './markdown'

const p = (text: string) => ({ type: 'paragraph', text })

it('reads the blocks of an answer', () => {
  const text = [
    '## Photosynthesis',
    'Plants make **sugar** from light.',
    '',
    '1. Light reactions',
    '2. Calvin cycle',
    '',
    '```python',
    'print("<b>")',
    '',
    'x = 1',
    '```',
    '',
    '| Stage | Where |',
    '| --- | :---: |',
    '| Light | Thylakoid |',
    '',
    '> A quote',
    '---'
  ].join('\n')
  expect(parseBlocks(text)).toEqual([
    { type: 'heading', level: 2, text: 'Photosynthesis' },
    p('Plants make **sugar** from light.'),
    { type: 'list', ordered: true, start: 1, items: [[p('Light reactions')], [p('Calvin cycle')]] },
    { type: 'code', language: 'python', code: 'print("<b>")\n\nx = 1' },
    { type: 'table', head: ['Stage', 'Where'], align: [null, 'center'], rows: [['Light', 'Thylakoid']] },
    { type: 'quote', blocks: [p('A quote')] },
    { type: 'rule' }
  ])
})

it('nests lists and keeps loose items in one list', () => {
  const text = [
    'Steps:',
    '1. **Light reactions**',
    '   - happen in the thylakoids',
    '   - make ATP',
    '',
    '2. Calvin cycle',
    '',
    '   It fixes carbon.',
    '',
    'Done.'
  ].join('\n')
  expect(parseBlocks(text)).toEqual([
    p('Steps:'),
    {
      type: 'list',
      ordered: true,
      start: 1,
      items: [
        [p('**Light reactions**'), { type: 'list', ordered: false, start: 1, items: [[p('happen in the thylakoids')], [p('make ATP')]] }],
        [p('Calvin cycle'), p('It fixes carbon.')]
      ]
    },
    p('Done.')
  ])
})

it('nests a sub-list indented by two spaces under a numbered item', () => {
  expect(parseBlocks('1. One\n  - a\n  - b\n2. Two')).toEqual([
    {
      type: 'list',
      ordered: true,
      start: 1,
      items: [[p('One'), { type: 'list', ordered: false, start: 1, items: [[p('a')], [p('b')]] }], [p('Two')]]
    }
  ])
})

it('keeps a code block inside a list item', () => {
  expect(parseBlocks('- Run:\n  ```sh\n  ls -la\n  ```\n- Next')).toEqual([
    { type: 'list', ordered: false, start: 1, items: [[p('Run:'), { type: 'code', language: 'sh', code: 'ls -la' }], [p('Next')]] }
  ])
})

it('reads display math in both notations', () => {
  expect(parseBlocks('$$\nE = mc^2\n$$\n\n\\[ a^2 + b^2 \\]')).toEqual([
    { type: 'math', tex: 'E = mc^2' },
    { type: 'math', tex: 'a^2 + b^2' }
  ])
})

it('ends a paragraph where a list, quote or heading starts', () => {
  expect(parseBlocks('Intro\n- a\n> q\n# H')).toEqual([
    p('Intro'),
    { type: 'list', ordered: false, start: 1, items: [[p('a')]] },
    { type: 'quote', blocks: [p('q')] },
    { type: 'heading', level: 1, text: 'H' }
  ])
})

it('reads inline math but leaves prices alone', () => {
  expect(parseInline('Area $\\pi r^2$ and \\(x_1\\), costs $5 and $10')).toEqual([
    { type: 'text', text: 'Area ' },
    { type: 'math', tex: '\\pi r^2', display: false },
    { type: 'text', text: ' and ' },
    { type: 'math', tex: 'x_1', display: false },
    { type: 'text', text: ', costs $5 and $10' }
  ])
})

it('does not read emphasis inside formulas or across spaced stars', () => {
  expect(parseInline('$a_1 * b_2$ and 2 * 3 * 4')).toEqual([
    { type: 'math', tex: 'a_1 * b_2', display: false },
    { type: 'text', text: ' and 2 * 3 * 4' }
  ])
  expect(parseInline('\\*not em\\*')).toEqual([{ type: 'text', text: '*not em*' }])
})

it('makes only web and mail links into links', () => {
  expect(parseInline('see [docs](https://example.com) or [x](javascript:alert) and `a*b*c`')).toEqual([
    { type: 'text', text: 'see ' },
    { type: 'link', href: 'https://example.com', children: [{ type: 'text', text: 'docs' }] },
    { type: 'text', text: ' or x and ' },
    { type: 'code', text: 'a*b*c' }
  ])
  expect(parseInline('**bold _and italic_** <script>')).toEqual([
    { type: 'strong', children: [{ type: 'text', text: 'bold ' }, { type: 'em', children: [{ type: 'text', text: 'and italic' }] }] },
    { type: 'text', text: ' <script>' }
  ])
})
