import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { Markdown } from './components/Markdown'
import { prepareMarkdown } from './markdown'

const render = (text: string) => renderToStaticMarkup(createElement(Markdown, { text })).replace(/>\n</g, '><')

it('renders headings, paragraphs, ordered lists, code, tables, quotes and rules', () => {
  const html = render([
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
    '',
    '---'
  ].join('\n'))
  expect(html).toContain('<h3>Photosynthesis</h3>')
  expect(html).toContain('<p>Plants make <strong>sugar</strong> from light.</p>')
  expect(html).toContain('<ol><li>Light reactions</li><li>Calvin cycle</li></ol>')
  expect(html).toContain('<div class="md-code">')
  expect(html).toContain('<span>python</span>')
  expect(html).toContain('>Copy</button>')
  expect(html).toContain('print(&quot;&lt;b&gt;&quot;)\n\nx = 1</code>')
  expect(html).toContain('<div class="md-table"><table>')
  expect(html).toContain('<th style="text-align:center">Where</th>')
  expect(html).toContain('<td style="text-align:center">Thylakoid</td>')
  expect(html).toContain('<blockquote><p>A quote</p></blockquote><hr/>')
})

it('nests lists and keeps loose items in one list', () => {
  const html = render('Steps:\n1. **Light reactions**\n   - happen in the thylakoids\n   - make ATP\n\n2. Calvin cycle\n\n   It fixes carbon.\n\nDone.')
  expect(html).toContain('<ol><li><p><strong>Light reactions</strong></p><ul><li>happen in the thylakoids</li><li>make ATP</li></ul></li>')
  expect(html).toContain('<li><p>Calvin cycle</p><p>It fixes carbon.</p></li></ol><p>Done.</p>')
})

it('uses CommonMark list indentation and preserves ordered start numbers', () => {
  expect(render('3. One\n   - a\n   - b\n4. Two')).toBe('<ol start="3"><li>One\n<ul><li>a</li><li>b</li></ul></li><li>Two</li></ol>')
})

it('keeps code blocks inside list items', () => {
  const html = render('- Run:\n  ```sh\n  ls -la\n  ```\n- Next')
  expect(html).toContain('<ul><li>Run:\n<div class="md-code">')
  expect(html).toContain('<code>ls -la</code>')
  expect(html).toContain('</div></li><li>Next</li></ul>')
})

it('reads inline and display math in both notations', () => {
  const html = render('Area $\\pi r^2$ and \\(x_1\\).\n\n$$\nE = mc^2\n$$\n\n\\[ a^2 + b^2 \\]')
  expect(html).toContain('<span class="md-math  source"><code>\\pi r^2</code></span>')
  expect(html).toContain('<span class="md-math  source"><code>x_1</code></span>')
  expect(html).toContain('<span class="md-math display source"><code>E = mc^2</code></span>')
  expect(html).toContain('<span class="md-math display source"><code>a^2 + b^2</code></span>')
  expect(render('\\[a^2 +\nb^2\\]')).toContain('<span class="md-math display source"><code>a^2 +\nb^2</code></span>')
  expect(render('$$a_b$$')).toContain('<span class="md-math display source"><code>a_b</code></span>')
})

it('ends paragraphs where a list, quote or heading starts', () => {
  expect(render('Intro\n- a\n> q\n# H')).toBe('<p>Intro</p><ul><li>a</li></ul><blockquote><p>q</p></blockquote><h3>H</h3>')
})

it('leaves currency literal alongside math', () => {
  expect(render('Area $x$ costs $5 and $10')).toBe('<p>Area <span class="md-math  source"><code>x</code></span> costs $5 and $10</p>')
  expect(render('Pay $5.00 or $10.00, then use $y$.')).toContain('Pay $5.00 or $10.00, then use <span class="md-math  source"><code>y</code></span>.')
})

it('does not read emphasis inside formulas or across spaced stars', () => {
  expect(render('$a_1 * b_2$ and 2 * 3 * 4')).toBe('<p><span class="md-math  source"><code>a_1 * b_2</code></span> and 2 * 3 * 4</p>')
  expect(render('\\*not em\\*')).toBe('<p>*not em*</p>')
  expect(render('**bold _and italic_**')).toBe('<p><strong>bold <em>and italic</em></strong></p>')
})

it('allows only web and mail links and leaves answer HTML inert', () => {
  const html = render('see [docs](https://example.com) or [x](javascript:alert) and `a*b*c`\n\n<script>alert(1)</script>')
  expect(html).toContain('<a href="https://example.com" title="https://example.com" rel="noreferrer">docs</a> or x and <code>a*b*c</code>')
  expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  expect(html).not.toContain('<script>')
  expect(html).not.toContain('javascript:')
  expect(render('[mail](mailto:me@example.com)')).toContain('href="mailto:me@example.com"')
  for (const href of ['file:///etc/passwd', '/local', 'data:text/html,hello', 'javascript&#58;alert(1)']) {
    expect(render(`[unsafe](${href})`)).toBe('<p>unsafe</p>')
  }
  expect(render('https://example.com')).toContain('<a href="https://example.com"')
})

it('does not load remote images in assistant answers', () => {
  expect(render('![a diagram](https://example.com/image.png)')).toBe('<p>a diagram</p>')
})

it('preserves line breaks and supports GFM strikethrough, tasks, and escaped table pipes', () => {
  expect(render('one\ntwo')).toBe('<p>one<br/>\ntwo</p>')
  expect(render('~~removed~~')).toBe('<p><del>removed</del></p>')
  expect(render('- [x] Done')).toContain('<input type="checkbox" disabled="" checked=""/> Done')
  expect(render('| Key | Value |\n| --- | --- |\n| a\\|b | `x` |')).toContain('<td>a|b</td><td><code>x</code></td>')
})

it('normalizes math without touching code, including unfinished streamed fences', () => {
  const samples = [
    '`$5 and \\(x\\)`',
    '```tex\n\\[x\\] and $5\n```',
    '- Example:\n  ~~~tex\n  \\(x\\)\n  ~~~',
    '    \\(x\\) and $5',
    '```tex\n\\(x\\) and $5'
  ]
  for (const code of samples) expect(prepareMarkdown(code)).toBe(code)
  expect(prepareMarkdown('`\\(code\\)` and \\(x\\)')).toBe('`\\(code\\)` and $x$')
  expect(prepareMarkdown('\\\\(literal) and \\$5')).toBe('\\\\(literal) and \\$5')
})

it('handles unclosed math and formatting while an answer streams', () => {
  for (const text of ['$x', '$$\nx_1', '\\(x', '**bold', '[link](', '```ts\nconst x = 1']) {
    expect(() => render(text)).not.toThrow()
  }
})
