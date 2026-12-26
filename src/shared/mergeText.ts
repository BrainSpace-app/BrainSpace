export interface Hunk {
  from: number
  to: number
  lines: string[]
}

const MAX_EDITS = 1000

export const splitLines = (text: string): string[] => (text === '' ? [] : text.split(/(?=\n)/))

function editPath(a: readonly string[], b: readonly string[]): [number, number][] | null {
  const max = Math.min(a.length + b.length, MAX_EDITS)
  const trace: Map<number, number>[] = []
  let furthest = new Map<number, number>([[1, 0]])
  for (let d = 0; d <= max; d++) {
    const next = new Map<number, number>()
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && (furthest.get(k - 1) ?? -1) < (furthest.get(k + 1) ?? -1))
      let x = down ? (furthest.get(k + 1) ?? 0) : (furthest.get(k - 1) ?? 0) + 1
      while (x < a.length && x - k < b.length && a[x] === b[x - k]) x++
      next.set(k, x)
      if (x >= a.length && x - k >= b.length) {
        trace.push(next)
        return walkBack(trace, a.length, b.length)
      }
    }
    trace.push(next)
    furthest = next
  }
  return null
}

function walkBack(trace: readonly Map<number, number>[], endA: number, endB: number): [number, number][] {
  const kept: [number, number][] = []
  let x = endA
  let y = endB
  for (let d = trace.length - 1; d > 0; d--) {
    const before = trace[d - 1]
    const k = x - y
    const down = k === -d || (k !== d && (before.get(k - 1) ?? -1) < (before.get(k + 1) ?? -1))
    const fromK = down ? k + 1 : k - 1
    const fromX = before.get(fromK) ?? 0
    const startX = down ? fromX : fromX + 1
    while (x > startX) kept.push([--x, --y])
    x = fromX
    y = fromX - fromK
  }
  while (x > 0 && y > 0) kept.push([--x, --y])
  return kept.reverse()
}

export function diffLines(a: readonly string[], b: readonly string[]): Hunk[] {
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  const midA = a.slice(start, a.length - end)
  const midB = b.slice(start, b.length - end)
  if (!midA.length && !midB.length) return []
  const kept = editPath(midA, midB) ?? []
  const hunks: Hunk[] = []
  let atA = 0
  let atB = 0
  for (const [x, y] of [...kept, [midA.length, midB.length]]) {
    if (x > atA || y > atB) hunks.push({ from: start + atA, to: start + x, lines: midB.slice(atB, y) })
    atA = x + 1
    atB = y + 1
  }
  return hunks
}

const sameHunk = (a: Hunk, b: Hunk): boolean => a.from === b.from && a.to === b.to && a.lines.join('') === b.lines.join('')
const inserts = (h: Hunk): boolean => h.from === h.to
const overlap = (a: Hunk, b: Hunk): boolean => (a.from < b.to && b.from < a.to) || (a.from === b.from && inserts(a) !== inserts(b))

const unixLines = (text: string): string => text.replaceAll('\r\n', '\n')

export function mergeText(base: string, mine: string, theirs: string): string | null {
  const [before, own, other] = [base, mine, theirs].map((text) => `\n${unixLines(text)}`)
  const merged = mergeUnixText(before, own, other)?.slice(1)
  if (merged === undefined) return null
  if (merged === unixLines(mine)) return mine
  if (merged === unixLines(theirs)) return theirs
  return mine.includes('\r\n') ? merged.replaceAll('\n', '\r\n') : merged
}

function mergeUnixText(base: string, mine: string, theirs: string): string | null {
  if (mine === theirs || theirs === base) return mine
  if (mine === base) return theirs
  const lines = splitLines(base)
  const own = diffLines(lines, splitLines(mine))
  const others = diffLines(lines, splitLines(theirs))
  if (own.some((a) => others.some((b) => !sameHunk(a, b) && overlap(a, b)))) return null
  const all = [...others, ...own.filter((a) => !others.some((b) => sameHunk(a, b)))]
    .map((hunk, order) => ({ hunk, order }))
    .sort((a, b) => a.hunk.from - b.hunk.from || a.hunk.to - b.hunk.to || a.order - b.order)
  const out: string[] = []
  let at = 0
  for (const { hunk } of all) {
    out.push(...lines.slice(at, hunk.from), ...hunk.lines)
    at = hunk.to
  }
  return [...out, ...lines.slice(at)].join('')
}

const NAME_BYTES = 255
const bytesOf = (text: string): number => (text.length * 3 <= NAME_BYTES ? 0 : new TextEncoder().encode(text).length)
export const isTooLong = (name: string): boolean => bytesOf(name) > NAME_BYTES

export function fittingName(stem: string, end: string): string {
  const letters = [...stem]
  while (letters.length > 1 && isTooLong(letters.join('') + end)) letters.pop()
  return letters.join('') + end
}

export const conflictName = (name: string, at: number, taken: (name: string) => boolean): string => {
  const dot = name.lastIndexOf('.')
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
  const day = new Date(at).toISOString().slice(0, 10)
  for (let n = 1; ; n++) {
    const next = fittingName(stem, ` (conflict ${day}${n > 1 ? ` ${n}` : ''})${ext}`)
    if (!taken(next)) return next
  }
}
