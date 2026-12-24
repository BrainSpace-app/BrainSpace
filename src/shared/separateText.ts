import { diffLines, splitLines, type Hunk } from './mergeText'

export interface Separated {
  text: string
  keepsMine: boolean
}

const touches = (a: Hunk, b: Hunk): boolean => a.from <= b.to && b.from <= a.to
const inserts = (hunk: Hunk): boolean => hunk.from === hunk.to
const lengthOf = (hunk: Hunk): number => hunk.to - hunk.from
const same = (a: Hunk, b: Hunk): boolean => a.from === b.from && a.to === b.to && a.lines.join('') === b.lines.join('')

function withoutOnce(text: string, part: string): string | null {
  const at = text.indexOf(part)
  return at < 0 ? null : text.slice(0, at) + text.slice(at + part.length)
}

function settle(mine: Hunk, both: Hunk): { lines: string; keepsMine: boolean } {
  const [own, all] = [mine.lines.join(''), both.lines.join('')]
  const rest = own === '' ? all : withoutOnce(all, own)
  if (rest === null) return { lines: all, keepsMine: false }
  if (lengthOf(both) > lengthOf(mine)) return { lines: all, keepsMine: true }
  if (rest === own) return { lines: own, keepsMine: true }
  if (own === '' || rest === '' || (inserts(mine) && inserts(both)) || own < rest) return { lines: all, keepsMine: true }
  return { lines: rest, keepsMine: false }
}

export function separate(base: string, mine: string, merged: string): Separated {
  const keepsFirstLine = diffLines(splitLines(`\n${base}`), splitLines(`\n${mine}`)).every((hunk) => hunk.from > 0 || inserts(hunk))
  if (!keepsFirstLine) return separateLines(base, mine, merged)
  const { text, keepsMine } = separateLines(`\n${base}`, `\n${mine}`, `\n${merged}`)
  return { text: text.slice(1), keepsMine }
}

function separateLines(base: string, mine: string, merged: string): Separated {
  const lines = splitLines(base)
  const own = diffLines(lines, splitLines(mine))
  const all = diffLines(lines, splitLines(merged))
  let keepsMine = true
  let at = 0
  let text = ''
  for (const hunk of all) {
    const touching = own.filter((o) => touches(o, hunk))
    const settled = touching.length === 1 && !same(touching[0], hunk) ? settle(touching[0], hunk) : { lines: hunk.lines.join(''), keepsMine: touching.every((o) => withoutOnce(hunk.lines.join(''), o.lines.join('')) !== null) }
    keepsMine &&= settled.keepsMine
    text += lines.slice(at, hunk.from).join('') + settled.lines
    at = hunk.to
  }
  keepsMine &&= own.every((o) => o.lines.length === 0 || all.some((hunk) => touches(o, hunk)))
  return { text: text + lines.slice(at).join(''), keepsMine }
}
