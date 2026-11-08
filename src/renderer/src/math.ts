import type { LiteElement } from 'mathjax-full/js/adaptors/lite/Element.js'
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js'
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js'
import { TeX } from 'mathjax-full/js/input/tex.js'
import 'mathjax-full/js/input/tex/ams/AmsConfiguration.js'
import 'mathjax-full/js/input/tex/base/BaseConfiguration.js'
import 'mathjax-full/js/input/tex/noundefined/NoUndefinedConfiguration.js'
import { mathjax } from 'mathjax-full/js/mathjax.js'
import { SVG } from 'mathjax-full/js/output/svg.js'

// Loaded on demand by CardContent. No packages that add links, styles or macros that outlive one formula.
const adaptor = liteAdaptor()
RegisterHTMLHandler(adaptor)
const svg = new SVG({ fontCache: 'local' })
const doc = mathjax.document('', {
  InputJax: new TeX({ packages: ['base', 'ams', 'noundefined'] }),
  OutputJax: svg
})

let styled = false

// Anki's delimiters: \( inline \) and \[ display \]
const MATH = /\\\(([\s\S]*?)\\\)|\\\[([\s\S]*?)\\\]/g

/** The TeX source as typed: without the editor's line breaks and HTML escapes. */
const texOf = (html: string): string =>
  new DOMParser().parseFromString(html.replace(/<br\s*\/?>/gi, ' '), 'text/html').body.textContent ?? ''

function addStyles(): void {
  if (styled) return
  const style = document.createElement('style')
  style.textContent = adaptor.textContent(svg.styleSheet(doc) as never)
  document.head.append(style)
  styled = true
}

/** One TeX formula as MathJax SVG markup; throws when MathJax cannot read it. */
export function texToSvg(tex: string, display: boolean): string {
  addStyles()
  return adaptor.outerHTML(doc.convert(tex, { display }) as LiteElement)
}

/** Replaces the formulas in sanitized field HTML with MathJax SVG. */
export function renderMath(html: string): string {
  addStyles()
  return html.replace(MATH, (match, inline?: string, display?: string) => {
    try {
      const node = doc.convert(texOf(inline ?? display ?? ''), { display: display !== undefined }) as LiteElement
      return adaptor.outerHTML(node)
    } catch {
      return match
    }
  })
}
