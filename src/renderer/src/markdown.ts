// A small Markdown reader for the study assistant's answers. It produces plain data (blocks and inline spans)
// that components/Markdown.tsx turns into React elements, never HTML: nothing in an answer can run a script.
// It covers what chat answers use: nested and loose lists, code, tables, quotes and TeX math ($…$, \(…\), $$…$$, \[…\]).

export type Inline =
  | { type: 'text'; text: string }
  | { type: 'code'; text: string }
  | { type: 'math'; tex: string; display: boolean }
  | { type: 'strong' | 'em' | 'del'; children: Inline[] }
  | { type: 'link'; href: string; children: Inline[] }

export type Align = 'left' | 'center' | 'right' | null

export type MdBlock =
  | { type: 'heading'; level: number; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'code'; language: string; code: string }
  | { type: 'math'; tex: string }
  | { type: 'list'; ordered: boolean; start: number; items: MdBlock[][] }
  | { type: 'quote'; blocks: MdBlock[] }
  | { type: 'table'; head: string[]; align: Align[]; rows: string[][] }
  | { type: 'rule' }

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w+#.-]*)[^`]*$/
const ITEM = /^( *)([-*+]|\d{1,9}[.)])( +|$)(.*)$/
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/
const RULE = /^ {0,3}([-*_])(\s*\1){2,}\s*$/
const QUOTE = /^ {0,3}>/
const DELIMITER = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/
const MATH_OPEN = /^ {0,3}(\$\$|\\\[)/

const indent = (line: string): number => line.length - line.trimStart().length
const blank = (line: string): boolean => !line.trim()
const cells = (line: string): string[] =>
  line
    .trim()
    .replace(/^\||(?<!\\)\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, '|'))
const isTable = (lines: string[], i: number): boolean => lines[i].includes('|') && i + 1 < lines.length && DELIMITER.test(lines[i + 1])

/** Whether a line starts a block of its own, so it ends the paragraph before it. */
const startsBlock = (lines: string[], i: number): boolean => {
  const line = lines[i]
  return FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || ITEM.test(line) || MATH_OPEN.test(line) || isTable(lines, i)
}

export function parseBlocks(text: string): MdBlock[] {
  return blocks(text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n'))
}

function blocks(lines: string[]): MdBlock[] {
  const out: MdBlock[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (blank(line)) {
      i++
      continue
    }

    const fence = FENCE.exec(line)
    if (fence) {
      const pad = indent(line)
      const code: string[] = []
      i++
      while (i < lines.length && !(lines[i].trim().startsWith(fence[1]) && /^\s*[`~]+\s*$/.test(lines[i]))) {
        code.push(lines[i].slice(Math.min(pad, indent(lines[i]))))
        i++
      }
      i++
      out.push({ type: 'code', language: fence[2], code: code.join('\n') })
      continue
    }

    const math = MATH_OPEN.exec(line)
    if (math) {
      const close = math[1] === '$$' ? '$$' : '\\]'
      const first = line.trim().slice(2)
      const tex: string[] = []
      if (first.endsWith(close)) {
        tex.push(first.slice(0, -2))
        i++
      } else {
        if (first) tex.push(first)
        i++
        while (i < lines.length && !lines[i].trim().endsWith(close)) tex.push(lines[i++])
        if (i < lines.length) tex.push(lines[i++].trim().slice(0, -2))
      }
      out.push({ type: 'math', tex: tex.join('\n').trim() })
      continue
    }

    const heading = HEADING.exec(line)
    if (heading) {
      out.push({ type: 'heading', level: heading[1].length, text: heading[2] })
      i++
      continue
    }

    if (RULE.test(line)) {
      out.push({ type: 'rule' })
      i++
      continue
    }

    if (QUOTE.test(line)) {
      const quote: string[] = []
      // a line without ">" right after a quoted line still belongs to it (a "lazy" line)
      while (i < lines.length && (QUOTE.test(lines[i]) || (!blank(lines[i]) && !startsBlock(lines, i) && quote.length && !blank(quote.at(-1)!))))
        quote.push(lines[i++].replace(/^ {0,3}> ?/, ''))
      out.push({ type: 'quote', blocks: blocks(quote) })
      continue
    }

    if (isTable(lines, i)) {
      const head = cells(line)
      const align = cells(lines[i + 1]).map((c): Align => (c.startsWith(':') ? (c.endsWith(':') ? 'center' : 'left') : c.endsWith(':') ? 'right' : null))
      const rows: string[][] = []
      i += 2
      while (i < lines.length && lines[i].includes('|') && !blank(lines[i])) rows.push(cells(lines[i++]))
      out.push({ type: 'table', head, align, rows })
      continue
    }

    const item = ITEM.exec(line)
    if (item) {
      const [list, next] = readList(lines, i)
      out.push(list)
      i = next
      continue
    }

    const paragraph: string[] = [line.trim()]
    i++
    while (i < lines.length && !blank(lines[i]) && !startsBlock(lines, i)) paragraph.push(lines[i++].trim())
    out.push({ type: 'paragraph', text: paragraph.join('\n') })
  }
  return out
}

/** A list from line `i`: each item's lines, without the marker and the item's indentation, read as blocks of their own. */
function readList(lines: string[], i: number): [MdBlock, number] {
  const first = ITEM.exec(lines[i])!
  const ordered = /\d/.test(first[2])
  const base = first[1].length
  const items: string[][] = []
  let content = 0 // where the current item's text starts
  let lastBlank = false
  while (i < lines.length) {
    const line = lines[i]
    const m = ITEM.exec(line)
    if (m && m[1].length <= base + 1) {
      // a marker at the list's own level: the next item, or the end of the list when it is the other kind
      if (/\d/.test(m[2]) !== ordered) break
      const gap = m[3].length > 4 ? 1 : Math.max(1, m[3].length)
      content = m[1].length + m[2].length + gap
      items.push([m[4]])
      lastBlank = false
    } else if (blank(line)) {
      items.at(-1)!.push('')
      lastBlank = true
    } else if (indent(line) >= content || (m && indent(line) > base)) {
      items.at(-1)!.push(line.slice(Math.min(content, indent(line))))
      lastBlank = false
    } else if (!lastBlank && !startsBlock(lines, i)) {
      items.at(-1)!.push(line.trim()) // a "lazy" line continues the item's paragraph
    } else break
    i++
  }
  // blank lines at the end belong to whatever follows the list
  const last = items.at(-1)!
  while (last.length > 1 && last.at(-1) === '') {
    last.pop()
    i--
  }
  const start = ordered ? Number(first[2].slice(0, -1)) : 1
  return [{ type: 'list', ordered, start, items: items.map(blocks) }, i]
}

const INLINE = new RegExp(
  [
    /(`+)([\s\S]+?)\1(?!`)/.source, // 1, 2: code
    /\$\$([\s\S]+?)\$\$/.source, // 3: display math
    /\\\(([\s\S]+?)\\\)/.source, // 4: inline math
    /\\\[([\s\S]+?)\\\]/.source, // 5: display math
    /(?<![\\$\w])\$(?![\s$])([^$\n]+?)(?<![\s\\])\$(?![\d$\w])/.source, // 6: inline math; "$5 and $10" stays text
    /\\([\\`*_{}[\]()#+\-.!|~$<>])/.source, // 7: an escaped character
    /\*\*(?!\s)([\s\S]+?)(?<!\s)\*\*/.source, // 8: strong
    /(?<![\w])__(?!\s)([\s\S]+?)(?<!\s)__(?![\w])/.source, // 9: strong
    /~~(?!\s)([\s\S]+?)(?<!\s)~~/.source, // 10: struck through
    /\*(?![\s*])((?:[^*]|\*\*[^*]+\*\*)*?)(?<![\s*])\*/.source, // 11: emphasis
    /(?<![\w])_(?![\s_])([^_]+?)(?<!\s)_(?![\w])/.source, // 12: emphasis
    /\[([^\]]+)\]\(<?([^)\s>]+)>?(?:\s+"[^"]*")?\)/.source, // 13, 14: link
    /<?(https?:\/\/[^\s<>()]+(?:\([^\s<>()]*\)[^\s<>()]*)*[^\s<>().,;:!?'"*_])>?/.source // 15: bare address
  ].join('|')
)

/** Only web and mail links become links; anything else (javascript:, file:, …) stays text. */
export const safeHref = (href: string): string | null => (/^(https?:\/\/|mailto:)/i.test(href) ? href : null)

export function parseInline(text: string): Inline[] {
  const out: Inline[] = []
  const push = (span: Inline): void => {
    const prev = out.at(-1)
    if (span.type === 'text' && prev?.type === 'text') prev.text += span.text
    else out.push(span)
  }
  let rest = text
  while (rest) {
    const m = INLINE.exec(rest)
    if (!m) {
      push({ type: 'text', text: rest })
      break
    }
    if (m.index > 0) push({ type: 'text', text: rest.slice(0, m.index) })
    const [whole, , code, display, inlineTex, displayTex, dollar, escaped, strong, strong2, del, em, em2, label, href, bare] = m
    if (code !== undefined) push({ type: 'code', text: /^ .* $/.test(code) ? code.slice(1, -1) : code })
    else if (display !== undefined || displayTex !== undefined) push({ type: 'math', tex: (display ?? displayTex).trim(), display: true })
    else if (inlineTex !== undefined || dollar !== undefined) push({ type: 'math', tex: (inlineTex ?? dollar).trim(), display: false })
    else if (escaped !== undefined) push({ type: 'text', text: escaped })
    else if (strong !== undefined || strong2 !== undefined) push({ type: 'strong', children: parseInline(strong ?? strong2) })
    else if (del !== undefined) push({ type: 'del', children: parseInline(del) })
    else if (em !== undefined || em2 !== undefined) push({ type: 'em', children: parseInline(em ?? em2) })
    else if (label !== undefined) {
      const safe = safeHref(href)
      push(safe ? { type: 'link', href: safe, children: parseInline(label) } : { type: 'text', text: label })
    } else if (bare !== undefined) push({ type: 'link', href: bare, children: [{ type: 'text', text: bare }] })
    rest = rest.slice(m.index + whole.length)
  }
  return out
}
