// The formatting a card field can have: what the editor's toolbar makes (and its HTML view shows), and so
// what an AI assistant may write through the MCP server. Showing a card (CardContent) accepts a few more tags,
// e.g. from Anki imports, but nothing that runs or loads anything.

/** The tags the editor can make. */
export const EDITOR_TAGS = [
  // text
  'b', 'strong', 'i', 'em', 'u', 's', 'sub', 'sup', 'mark', 'span', 'br',
  // blocks
  'p', 'div', 'h3', 'h4', 'blockquote', 'ul', 'ol', 'li',
  // tables
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
  // code blocks, formulas are plain text in \( \) and \[ \]
  'pre', 'code',
  'img'
] as const

/** Inline styles the editor keeps: a block's alignment, and text and background colors. */
export const ALIGNABLE = /^(P|LI|H3|H4|DIV|TD|TH|BLOCKQUOTE)$/

/** A plain color: #hex, rgb()/rgba()/hsl()/hsla(), or a name. */
export const COLOR_VALUE = /^(#[0-9a-f]{3,8}|(rgb|hsl)a?\([\d\s.,%/]+\)|[a-z]+)$/i

/** The colors offered in the editor; readable on light and dark backgrounds. */
export const TEXT_COLORS: [name: string, value: string][] = [
  ['Red', '#e5484d'],
  ['Orange', '#f76b15'],
  ['Amber', '#f5a524'],
  ['Green', '#30a46c'],
  ['Teal', '#12a594'],
  ['Blue', '#0090ff'],
  ['Purple', '#8e4ec6'],
  ['Pink', '#d6409f'],
  ['Grey', '#8b8d98']
]

/** Background colors: the same hues, light enough to read text on. */
export const BACKGROUND_COLORS: [name: string, value: string][] = TEXT_COLORS.map(([name, value]) => [name, `${value}33`])

/** A color's red, green and blue (0-255), for #hex, rgb()/rgba() and black or white; null for others. */
function rgbOf(value: string): [number, number, number] | null {
  const color = value.toLowerCase()
  if (color === 'black') return [0, 0, 0]
  if (color === 'white') return [255, 255, 255]
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(color)?.[1]
  if (hex) {
    const digits = hex.length <= 4 ? [...hex].map((d) => d + d) : hex.match(/../g)!
    return [0, 1, 2].map((i) => parseInt(digits[i], 16)) as [number, number, number]
  }
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(color)
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : null
}

/**
 * Whether a color is the plain text or page color of wherever the text was copied from: (near) black text or
 * (near) white background, as Anki cards pasted from a web page or PDF often have. Kept, it makes the text
 * unreadable in the dark theme; without it the text takes the theme's own colors.
 */
function isPlainColor(name: string, value: string): boolean {
  const rgb = rgbOf(value)
  if (!rgb) return false
  // a grey, not a dark or light hue such as navy or pale yellow
  if (Math.max(...rgb) - Math.min(...rgb) > 24) return false
  const lightness = (rgb[0] + rgb[1] + rgb[2]) / 3
  return name === 'color' ? lightness < 80 : lightness > 230
}

/** Keeps the allowed declarations of a style attribute, or returns '' for none. */
export function cleanStyle(style: string, tag: string): string {
  const kept: string[] = []
  for (const declaration of style.split(';')) {
    const [property, ...rest] = declaration.split(':')
    const name = property.trim().toLowerCase()
    const value = rest.join(':').trim()
    if (name === 'text-align' && /^(left|center|right|justify)$/i.test(value) && ALIGNABLE.test(tag.toUpperCase()))
      kept.push(`text-align: ${value.toLowerCase()}`)
    else if ((name === 'color' || name === 'background-color') && COLOR_VALUE.test(value) && !isPlainColor(name, value))
      kept.push(`${name}: ${value}`)
  }
  return kept.join('; ')
}

const ATTRIBUTES: Record<string, string[]> = {
  img: ['src', 'width', 'alt'],
  pre: ['data-language'],
  span: ['data-pdf-ref'],
  td: ['colspan', 'rowspan'],
  th: ['colspan', 'rowspan']
}
const ALLOWED_TAGS = new Set<string>(EDITOR_TAGS)
const DROPPED_WITH_CONTENT = 'script|style|iframe|object|embed|template|svg|math|head|title|noscript'
const TAG = String.raw`<(?<close>\/?)(?<name>[a-z][a-z0-9]*)(?<rest>[\s\/](?:"[^"]*"|'[^']*'|[^"'<>])*)?>`
const TAG_OR_BRACKET = new RegExp(`${TAG}|<`, 'gi')
const MARKUP = new RegExp(
  [
    String.raw`(?<formula>\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\])`,
    String.raw`(?<dropped><!--[\s\S]*?-->|<(?<block>${DROPPED_WITH_CONTENT})\b[\s\S]*?<\/\k<block>\s*>)`,
    TAG,
    '<'
  ].join('|'),
  'gi'
)
const ATTRIBUTE = /([^\s"'<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g
const ENCODED_CHARACTER = /&#(?:x([0-9a-f]+)|([0-9]+));?|&(colon|sol|bsol);/gi
const NAMED_CHARACTERS: Record<string, string> = { colon: ':', sol: '/', bsol: '\\' }

function isMediaFileName(src: string): boolean {
  const name = src.replace(ENCODED_CHARACTER, (_m, hex?: string, decimal?: string, named?: string) => {
    if (named) return NAMED_CHARACTERS[named.toLowerCase()]
    const code = hex ? parseInt(hex, 16) : Number(decimal)
    return code <= 0x10ffff ? String.fromCodePoint(code) : ''
  })
  return !/[:/\\]/.test(name)
}

const escapeBrackets = (text: string): string => text.replace(/</g, '&lt;')
const quoteAttribute = (value: string): string => escapeBrackets(value).replace(/"/g, '&quot;').replace(/>/g, '&gt;')

function editorTag(tag: string, close: string, rest: string): string {
  if (close) return `</${tag}>`
  const attributes: string[] = []
  for (const [, name, dq, sq, bare] of rest.matchAll(ATTRIBUTE)) {
    const attr = name.toLowerCase()
    const value = dq ?? sq ?? bare ?? ''
    if (attr === 'style') {
      const style = cleanStyle(value, tag)
      if (style) attributes.push(`style="${style}"`)
    } else if (ATTRIBUTES[tag]?.includes(attr) && (attr !== 'src' || isMediaFileName(value))) attributes.push(`${attr}="${quoteAttribute(value)}"`)
  }
  return `<${tag}${attributes.length ? ' ' + attributes.join(' ') : ''}>`
}

interface MarkupGroups {
  formula?: string
  dropped?: string
  close?: string
  name?: string
  rest?: string
}

const groupsOf = (args: unknown[]): MarkupGroups => args[args.length - 1] as MarkupGroups

function cleanFormula(formula: string): string {
  return formula.replace(TAG_OR_BRACKET, (match: string, ...args: unknown[]) => {
    const { name, close = '', rest = '' } = groupsOf(args)
    const tag = name?.toLowerCase() ?? ''
    const isMarkup = ALLOWED_TAGS.has(tag) && /^[\s/]*$|=\s*["']/.test(rest)
    return isMarkup ? editorTag(tag, close, rest) : escapeBrackets(match)
  })
}

/**
 * Reduces HTML to what the editor can make, for what the MCP server writes: other tags are removed (their text
 * stays), and so are other attributes and styles. Runs in the main process, without a DOM.
 */
export function toEditorHtml(html: string): string {
  return html.replace(MARKUP, (match: string, ...args: unknown[]) => {
    const { formula, dropped, name, close = '', rest = '' } = groupsOf(args)
    if (formula) return cleanFormula(formula)
    if (dropped) return ''
    const tag = name?.toLowerCase() ?? ''
    if (ALLOWED_TAGS.has(tag)) return editorTag(tag, close, rest)
    return HTML_TAGS.has(tag) ? '' : escapeBrackets(match)
  })
}

/** Other HTML tags, removed by `toEditorHtml`; any other "<word" is text. */
const HTML_TAGS = new Set(
  ('a abbr address article aside audio base bdi bdo big blink body button canvas caption center cite col colgroup data ' +
    'datalist dd del details dfn dialog dir dl dt embed fieldset figcaption figure font footer form frame frameset h1 h2 ' +
    'h5 h6 head header hgroup hr html iframe input ins kbd label legend link main map marquee math menu meta meter nav ' +
    'noscript object optgroup option output param picture portal progress q rp rt ruby samp script search section ' +
    'select slot small source strike style summary svg template textarea tfoot time title track tt var video wbr').split(' ')
)

// Card fields refer to images like Anki does: <img src="file name.png">. Imported fields also write
// <img src='file.png'> or <img src=file.png>.
export const IMG_SRC = /(<img\b[^>]*?\bsrc\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi

export const decodeEntities = (s: string): string =>
  s.replace(/&(amp|quot|#39|apos|lt|gt);/g, (_m, e: string) => ({ amp: '&', quot: '"', '#39': "'", apos: "'", lt: '<', gt: '>' })[e]!)

/** The file names of the images a field refers to. */
export function imageRefs(html: string): string[] {
  return [...html.matchAll(IMG_SRC)].map((m) => decodeEntities(m[2] ?? m[3] ?? m[4]))
}

export const escapeAttr = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Point image references at new file names. */
export function renameMediaRefs(html: string, renamed: ReadonlyMap<string, string>): string {
  return html.replace(IMG_SRC, (match, prefix: string, dq?: string, sq?: string, bare?: string) => {
    const to = renamed.get(decodeEntities(dq ?? sq ?? bare ?? ''))
    return to === undefined ? match : `${prefix}"${escapeAttr(to)}"`
  })
}
