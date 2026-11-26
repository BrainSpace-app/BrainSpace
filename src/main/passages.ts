// A note's text cut into passages for search by meaning (specs/semantic-search.md): along its Markdown headings and
// paragraphs, each small enough for a sentence model, which reads only its first 128 tokens and ignores the rest.
// Pure: no file system, no Electrobun.

/**
 * About this many characters fit in the 128 tokens the model reads, the heading path in front included: with the
 * Sentence-BERT plug-in's tokenizer, 99 % of German passages of this size had 112 tokens or fewer, English ones 101.
 */
export const PASSAGE_CHARS = 320
/** What is left for the text at least, however deep the headings above it are. */
const LEAST_TEXT = 200

export interface Passage {
  /** The headings above it, outermost first. */
  headings: string[]
  /** Its first and last line in the note, counted from 1. */
  firstLine: number
  lastLine: number
  text: string
}

/**
 * The heading path put in front of a passage's text: its innermost headings that leave `LEAST_TEXT` of `size` for the
 * text, a heading too long for that cut short.
 */
function headingPrefix(headings: readonly string[], size: number): string {
  const room = size - LEAST_TEXT
  for (let from = 0; from < headings.length; from++) {
    const path = `${headings.slice(from).join(' › ')}: `
    if (path.length <= room) return path
  }
  return headings.length ? `${headings.at(-1)!.slice(0, room - 3)}…: ` : ''
}

/** What is embedded of a passage: its heading path in front of its text, "Neural nets › Training: …". */
export const passageText = (p: Pick<Passage, 'headings' | 'text'>, size = PASSAGE_CHARS): string => `${headingPrefix(p.headings, size)}${p.text}`

interface Block {
  firstLine: number
  lastLine: number
  /** The block's lines as written. */
  lines: string[]
  /** A code block or a formula: cut only when it is longer than a passage on its own, and then between lines. */
  whole: boolean
}

const HEADING = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/
const FENCE = /^ {0,3}(`{3,}|~{3,})/

/** Markdown without images and link targets; a paragraph's lines as one. */
function cleaned(markdown: string, whole: boolean): string {
  const text = markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/!\[\[[^\]]*\]\]/g, ' ')
    .replace(/<img\b[^>]*>/gi, ' ')
    .replace(/\[\[([^\]|#]*)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g, (_, target: string, shown?: string) => shown ?? target)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  return whole ? text.replace(/[ \t]+$/gm, '').trim() : text.replace(/\s+/g, ' ').trim()
}

/** The note's paragraphs, code blocks and formulas, each with the headings above it. */
function blocksOf(text: string): { headings: string[]; block: Block }[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  const found: { headings: string[]; block: Block }[] = []
  const stack: { level: number; title: string }[] = []
  let paragraph: Block | null = null
  const headings = (): string[] => stack.map((h) => h.title)
  const endParagraph = (): void => {
    if (paragraph) found.push({ headings: headings(), block: paragraph })
    paragraph = null
  }
  /** The last line of a code block: its closing fence, else the note's end, as Markdown reads an open fence. */
  const fenceEnd = (from: number, marker: string): number => {
    const close = lines.findIndex((l, n) => n > from && l.trim().startsWith(marker))
    return close < 0 ? lines.length - 1 : close
  }
  /** The last line of a formula: the line with its closing `$$`; null when it has none, and so is no formula. */
  const mathEnd = (from: number): number | null => {
    if (lines[from].trim().slice(2).includes('$$')) return from
    const close = lines.findIndex((l, n) => n > from && l.includes('$$'))
    return close < 0 ? null : close
  }
  let i = 0
  // a front matter block says how the note is kept, not what it is about; a rule (---) at the top is no front matter
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((line, n) => n > 0 && line.trim() === '---')
    const first = lines.slice(1, end).find((line) => line.trim())
    if (end > 0 && (first === undefined || /^[\w-]+\s*:/.test(first))) i = end + 1
  }
  for (; i < lines.length; i++) {
    const line = lines[i]
    const fence = FENCE.exec(line)
    const end = fence ? fenceEnd(i, fence[1]) : line.trim().startsWith('$$') ? mathEnd(i) : null
    if (end !== null) {
      endParagraph()
      found.push({ headings: headings(), block: { firstLine: i + 1, lastLine: end + 1, lines: lines.slice(i, end + 1), whole: true } })
      i = end
      continue
    }
    const heading = HEADING.exec(line)
    if (heading) {
      endParagraph()
      const level = heading[1].length
      while (stack.length && stack.at(-1)!.level >= level) stack.pop()
      const title = cleaned(heading[2], false)
      if (title) stack.push({ level, title })
      continue
    }
    if (!line.trim()) {
      endParagraph()
      continue
    }
    if (paragraph) {
      paragraph.lines.push(line)
      paragraph.lastLine = i + 1
    } else paragraph = { firstLine: i + 1, lastLine: i + 1, lines: [line], whole: false }
  }
  endParagraph()
  return found
}

/** A piece of a block: its text as written and its lines. */
interface Piece {
  firstLine: number
  lastLine: number
  raw: string
}

/**
 * A block longer than `budget` in pieces that fit: a paragraph at its sentences' ends, a code block or formula
 * between its lines; a sentence or line longer than `budget` is cut between words.
 */
function piecesOf(block: Block, budget: number): Piece[] {
  const raw = block.lines.join('\n')
  const lineAt = (offset: number): number => block.firstLine + (raw.slice(0, offset).match(/\n/g)?.length ?? 0)
  const units: { start: number; end: number }[] = []
  const boundary = block.whole ? /\n/g : /(?<=[.!?…:;])\s+/g
  let start = 0
  for (const m of raw.matchAll(boundary)) {
    units.push({ start, end: m.index })
    start = m.index + m[0].length
  }
  units.push({ start, end: raw.length })
  const fitting = units.flatMap((u) => {
    if (cleaned(raw.slice(u.start, u.end), block.whole).length <= budget) return [u]
    const parts: { start: number; end: number }[] = []
    let from = u.start
    while (from < u.end) {
      let to = Math.min(u.end, from + budget)
      if (to < u.end) {
        const space = raw.lastIndexOf(' ', to)
        if (space > from) to = space
      }
      parts.push({ start: from, end: to })
      from = to
      while (from < u.end && /\s/.test(raw[from])) from++
    }
    return parts
  })
  const pieces: Piece[] = []
  let current: { start: number; end: number } | null = null
  for (const u of fitting) {
    if (current && cleaned(raw.slice(current.start, u.end), block.whole).length <= budget) current.end = u.end
    else {
      if (current) pieces.push({ firstLine: lineAt(current.start), lastLine: lineAt(current.end), raw: raw.slice(current.start, current.end) })
      current = { ...u }
    }
  }
  if (current) pieces.push({ firstLine: lineAt(current.start), lastLine: lineAt(current.end), raw: raw.slice(current.start, current.end) })
  return pieces
}

/**
 * The note's passages in order: the paragraphs, code blocks and formulas below one heading, put together while they
 * fit in `size` characters with the heading path in front; a block longer than that alone is cut (see `piecesOf`).
 * Images are left out, and a block with no text of its own makes no passage.
 */
export function passagesOf(text: string, size = PASSAGE_CHARS): Passage[] {
  const passages: Passage[] = []
  let open: (Passage & { key: string }) | null = null
  const close = (): void => {
    if (open) passages.push({ headings: open.headings, firstLine: open.firstLine, lastLine: open.lastLine, text: open.text })
    open = null
  }
  for (const { headings, block } of blocksOf(text)) {
    const key = headings.join('\n')
    const budget = size - headingPrefix(headings, size).length
    if (open && open.key !== key) close()
    const whole = cleaned(block.lines.join('\n'), block.whole)
    if (!whole) continue
    const pieces: Piece[] = whole.length <= budget ? [{ firstLine: block.firstLine, lastLine: block.lastLine, raw: block.lines.join('\n') }] : piecesOf(block, budget)
    for (const piece of pieces) {
      const pieceText = cleaned(piece.raw, block.whole)
      if (!pieceText) continue
      if (open && open.text.length + 1 + pieceText.length <= budget) {
        open.text += `\n${pieceText}`
        open.lastLine = piece.lastLine
      } else {
        close()
        open = { key, headings, firstLine: piece.firstLine, lastLine: piece.lastLine, text: pieceText }
      }
    }
  }
  close()
  return passages
}
