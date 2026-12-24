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

interface TextPiece {
  node: Text | null
  start: number
}

interface TextRun {
  text: string
  pieces: TextPiece[]
}

function textRuns(root: Node): TextRun[] {
  const runs: TextRun[] = [{ text: '', pieces: [] }]
  const append = (text: string, node: Text | null): void => {
    const run = runs[runs.length - 1]
    run.pieces.push({ node, start: run.text.length })
    run.text += text
  }
  const visit = (parent: Node): void => {
    for (const child of parent.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) append((child as Text).data, child as Text)
      else if (child.nodeName === 'BR') append(' ', null)
      else if (child.nodeName === 'PRE' || child.nodeName === 'CODE') runs.push({ text: '', pieces: [] })
      else visit(child)
    }
  }
  visit(root)
  return runs
}

function positionOf(run: TextRun, index: number): { node: Text; offset: number } | null {
  const piece = run.pieces.findLast(({ start }) => start <= index)
  return piece?.node ? { node: piece.node, offset: index - piece.start } : null
}

function removeEmptied(node: Node, root: Node): void {
  let current: Node | null = node
  while (current && current !== root && !current.textContent && !(current as Partial<Element>).childElementCount) {
    const parent: Node | null = current.parentNode
    parent?.removeChild(current)
    current = parent
  }
}

function replaceWithMarkup(run: TextRun, from: number, to: number, markup: string, root: Node): void {
  const start = positionOf(run, from)
  const last = positionOf(run, to - 1)
  if (!start || !last) return
  const formula = document.createElement('template')
  formula.innerHTML = markup
  const range = start.node.ownerDocument.createRange()
  range.setStart(start.node, start.offset)
  range.setEnd(last.node, last.offset + 1)
  range.deleteContents()
  const after = start.node.splitText(start.offset)
  after.parentNode!.insertBefore(formula.content, after)
  if (last.node !== start.node) removeEmptied(last.node, root)
}

function typeset(tex: string, display: boolean): string | null {
  try {
    return texToSvg(tex, display)
  } catch {
    return null
  }
}

export function renderMath(html: string): string {
  const template = document.createElement('template')
  template.innerHTML = html
  let changed = false
  for (const run of textRuns(template.content)) {
    const formulas = [...run.text.matchAll(MATH)].map((match) => ({
      from: match.index,
      to: match.index + match[0].length,
      markup: typeset(match[1] ?? match[2] ?? '', match[2] !== undefined)
    }))
    for (const { from, to, markup } of formulas.reverse()) {
      if (markup === null) continue
      replaceWithMarkup(run, from, to, markup, template.content)
      changed = true
    }
  }
  return changed ? template.innerHTML : html
}
