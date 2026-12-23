// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { renderMath, texToSvg } from './math'

const parse = (html: string): HTMLElement => {
  const host = document.createElement('div')
  host.innerHTML = html
  return host
}

const shapes = (markup: string): string[] =>
  [...parse(markup).querySelectorAll('[data-c]')].map((shape) => shape.getAttribute('data-c')!)

const formulas = (html: string): Element[] => [...parse(renderMath(html)).querySelectorAll('mjx-container')]

const expectFormula = (html: string, tex: string, display = false): void => {
  const found = formulas(html)
  expect(found).toHaveLength(1)
  expect(shapes(found[0].outerHTML)).toEqual(shapes(texToSvg(tex, display)))
  expect(shapes(found[0].outerHTML).length).toBeGreaterThan(0)
  expect(found[0].getAttribute('display') === 'true').toBe(display)
}

describe('math in attributes', () => {
  it.each([
    ['one attribute', '<img alt="\\(x\\) onerror=alert(1) ">'],
    ['two attributes of one tag', '<img alt="\\(" height=" onerror=alert(1) \\)">'],
    ['attributes of two tags', '<img alt="\\["><p>text</p><img alt="\\] onerror=alert(1) ">']
  ])('leaves delimiters in %s alone', (_name, html) => {
    expect(renderMath(html)).toBe(html)
  })

  it('does not pair a delimiter in an attribute with one in the text', () => {
    const html = '<img alt="\\(">x\\)'
    expect(renderMath(html)).toBe(html)
  })

  it('keeps the attribute when the text has a formula too', () => {
    const shown = parse(renderMath('<img alt="\\(a\\) onerror=alert(1)">\\(x\\)'))
    expect(shown.querySelector('img')!.getAttribute('alt')).toBe('\\(a\\) onerror=alert(1)')
    expect(shown.querySelector('img')!.hasAttribute('onerror')).toBe(false)
    expect(shown.querySelectorAll('mjx-container')).toHaveLength(1)
  })
})

describe('math in text', () => {
  it('typesets inline and display formulas and keeps the text around them', () => {
    const shown = parse(renderMath(' one \\(x\\) two <b>three \\[y\\]</b> four'))
    const found = [...shown.querySelectorAll('mjx-container')]
    expect(found.map((formula) => formula.getAttribute('display'))).toEqual([null, 'true'])
    expect(found[1].parentElement!.tagName).toBe('B')
    for (const formula of found) formula.replaceWith('#')
    expect(shown.innerHTML).toBe(' one # two <b>three #</b> four')
  })

  it('typesets formulas next to each other in order', () => {
    const found = formulas('\\(a\\)\\(b\\)\\(c\\)')
    expect(found.flatMap((formula) => shapes(formula.outerHTML))).toEqual(['a', 'b', 'c'].flatMap((tex) => shapes(texToSvg(tex, false))))
  })

  it('reads line breaks as spaces', () => expectFormula('\\(\\alpha<br>b\\)', '\\alpha b'))
  it('reads entities', () => expectFormula('\\(a &lt; b\\)', 'a < b'))
  it('reads formulas across inline markup', () => expectFormula('\\(a<b>b</b>c\\)', 'abc'))
  it('reads formulas across blocks', () => expectFormula('\\[<div>a+</div><div>b</div>\\]', 'a+b', true))

  it('leaves no empty block behind when a formula ends in the next one', () => {
    const shown = parse(renderMath('<p>\\[a</p><p>b\\]</p><p>end</p>'))
    expect(shown.querySelectorAll('p')).toHaveLength(2)
  })

  it('leaves an unfinished formula alone', () => expect(renderMath('<b>\\(x</b>')).toBe('<b>\\(x</b>'))
})

describe('math in code', () => {
  it.each(['<pre><code>\\(x\\)</code></pre>', '<code>\\[x\\]</code>', '\\(<code>x</code>\\)', '<pre>\\(</pre>\\)'])('leaves %s alone', (html) => {
    expect(renderMath(html)).toBe(html)
  })
})
