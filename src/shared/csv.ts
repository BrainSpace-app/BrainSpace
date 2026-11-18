import { parseVariants, type Variant } from './cardTypes'
import type { CardKind } from './api'
import type { CardState, Rating } from './scheduler'
/** Minimal CSV/TSV reader and writer for card import and export. */

export function detectDelimiter(text: string): string {
  const first = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .find((line) => line.trim() !== '' && !line.startsWith('#'))
  if (!first) return ','
  const count = (ch: string): number => first.split(ch).length - 1
  if (count('\t') > 0) return '\t'
  return count(';') > count(',') ? ';' : ','
}

export function parseCsv(text: string, delimiter = detectDelimiter(text)): string[][] {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false

  const endRow = (): void => {
    row.push(cell)
    cell = ''
    if (row.length > 1 || row[0] !== '') rows.push(row)
    row = []
  }

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          quoted = false
        }
      } else {
        cell += ch
      }
    } else if (ch === '"' && cell === '') {
      quoted = true
    } else if (ch === delimiter) {
      row.push(cell)
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      endRow()
    } else {
      cell += ch
    }
  }
  if (cell !== '' || row.length > 0) endRow()

  // Anki's text export starts with "#separator:tab"-style comment lines
  let start = 0
  while (start < rows.length && rows[start][0].startsWith('#')) start++
  return rows.slice(start)
}

export function toCsv(rows: readonly (readonly string[])[], delimiter = ','): string {
  const escape = (value: string): string =>
    /["\r\n]/.test(value) || value.includes(delimiter) ? `"${value.replaceAll('"', '""')}"` : value
  return rows.map((row) => row.map(escape).join(delimiter)).join('\n') + '\n'
}

export interface ImportRow {
  front: string
  back: string
  tags: string
  /** Deck from a `deck` column, if there is one; `::` separates subdecks, as in Anki. */
  deck: string | null
  /** Learning progress from an Anki package; without it the card is new. */
  progress?: ImportedProgress
  /** Other ways to ask the card (shared/cardTypes.ts): from the MCP server, or a CSV file's `types` column. */
  variants?: Variant[]
}

/** A card's schedule and answers, as taken over from Anki. */
export interface ImportedProgress {
  state: CardState
  /** Epoch ms; null for a new card. */
  due: number | null
  reps: number
  lastReview: number | null
  suspended: boolean
  reviews: ImportedReview[]
}

export interface ImportedReview {
  reviewedAt: number
  rating: Rating
  takenMs: number
  kindBefore: CardKind
  /** When the answer made the card due next, epoch ms. */
  due: number
}

/** A card's variants for a CSV cell: JSON, or empty for none. */
export const variantsCell = (variants: readonly Variant[]): string => (variants.length ? JSON.stringify(variants) : '')

function readVariantsCell(cell: string): Variant[] {
  if (!cell.trim()) return []
  try {
    return parseVariants(JSON.parse(cell))
  } catch {
    return []
  }
}

/** Tags are stored space-separated, like Anki. */
export function normalizeTags(tags: string): string {
  return [...new Set(tags.split(/[\s,;]+/).filter(Boolean))].join(' ')
}

/**
 * Turn parsed rows into cards. With a header row containing `front` and `back`
 * (plus optional `tags`, `deck`, `types`) columns are matched by name; otherwise they are
 * positional: front, back, tags, deck. `types` holds a card's variants as JSON (see `variantsCell`); types that
 * cannot be read are left out, and the card is imported without them.
 */
export function cardsFromRows(rows: string[][]): { cards: ImportRow[]; skipped: number } {
  if (rows.length === 0) return { cards: [], skipped: 0 }
  const header = rows[0].map((c) => c.trim().toLowerCase())
  const hasHeader = header.includes('front') && header.includes('back')
  const col = hasHeader
    ? {
        front: header.indexOf('front'),
        back: header.indexOf('back'),
        tags: header.indexOf('tags'),
        deck: header.indexOf('deck'),
        types: header.indexOf('types')
      }
    : { front: 0, back: 1, tags: 2, deck: 3, types: -1 }
  const body = hasHeader ? rows.slice(1) : rows

  const cards: ImportRow[] = []
  let skipped = 0
  for (const row of body) {
    const front = (row[col.front] ?? '').trim()
    const back = (row[col.back] ?? '').trim()
    if (!front || !back) {
      skipped++
      continue
    }
    const deck = col.deck >= 0 ? (row[col.deck] ?? '').trim() : ''
    const variants = col.types >= 0 ? readVariantsCell(row[col.types] ?? '') : []
    cards.push({
      front,
      back,
      tags: normalizeTags(col.tags >= 0 ? (row[col.tags] ?? '') : ''),
      deck: deck || null,
      ...(variants.length && { variants })
    })
  }
  return { cards, skipped }
}
