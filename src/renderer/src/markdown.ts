import remarkParse from 'remark-parse'
import { unified } from 'unified'
import type { Nodes, Root } from 'mdast'

const parser = unified().use(remarkParse)

function walk(node: Nodes, visit: (node: Nodes) => void): void {
  visit(node)
  if ('children' in node) node.children.forEach((child) => walk(child, visit))
}

// Adapt the assistant's TeX delimiters to remark-math's dollar syntax. Bare dollars
// stay literal (e.g. "$5 and $10"); Markdown itself is parsed by remark.
const MATH = /\$\$[\s\S]*?(?:\$\$|$)|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]|(?<![\w$])\$(?![\s$])([^$\n]+?)(?<![\s\\])\$(?![\d$\w])|\\[\s\S]|\$/g

const normalizeMath = (text: string): string =>
  text.replace(MATH, (match, inline: string | undefined, display: string | undefined) => {
    if (inline !== undefined) return `$${inline.trim()}$`
    if (display !== undefined) {
      const tex = display.trim()
      return tex.includes('\n') ? `$$\n${tex}\n$$` : `$$${tex}$$`
    }
    return match === '$' ? '\\$' : match
  })

/** Preserve code verbatim, including nested, indented, and unfinished fences. */
export function prepareMarkdown(text: string): string {
  const ranges: [number, number][] = []
  walk(parser.parse(text), (node) => {
    if (node.type === 'code' || node.type === 'inlineCode') {
      const start = node.position?.start.offset
      const end = node.position?.end.offset
      if (start !== undefined && end !== undefined) ranges.push([start, end])
    }
  })
  let end = 0
  let result = ''
  for (const [start, next] of ranges) {
    result += normalizeMath(text.slice(end, start)) + text.slice(start, next)
    end = next
  }
  return result + normalizeMath(text.slice(end))
}

/** The assistant also uses $$…$$ on one line for display math. */
export function remarkDisplayMath() {
  return (tree: Root, file: { value: unknown }): void => {
    const source = String(file.value)
    walk(tree, (node) => {
      if (node.type === 'inlineMath' && source.slice(node.position?.start.offset).startsWith('$$')) {
        node.data = { ...node.data, hProperties: { className: ['language-math', 'math-display'] } }
      }
    })
  }
}

/** Keep the desktop app's web/mail-only external link policy. */
export const safeHref = (href: string): string => (/^(https?:\/\/|mailto:)/i.test(href) ? href : '')
