export interface TextChange {
  from: number
  to: number
  insert: string
}

export interface LiveSelection {
  anchor: number
  head: number
}

export interface LiveCursor extends LiveSelection {
  id: string
  name: string
}

export interface LiveStep {
  version: number
  changes: TextChange[]
  selection: LiveSelection | null
  save?: boolean
}

export interface LiveAnswer {
  version: number
  accepted: boolean
  changes: TextChange[][]
  cursors: LiveCursor[]
  canEdit: boolean
  saved: boolean
}

export interface LiveNotesApi {
  liveNoteJoin(path: string, text: string, base: string): Promise<string | null>
  liveNoteSync(session: string, step: LiveStep): Promise<LiveAnswer | null>
  liveNoteLeave(session: string): Promise<void>
  onLiveNote(handler: (session: string) => void): () => void
}

export function changedPart(before: string, after: string): TextChange | null {
  if (before === after) return null
  const most = Math.min(before.length, after.length)
  let from = 0
  while (from < most && before[from] === after[from]) from++
  if (from > 0 && isHighSurrogate(before, from - 1)) from--
  let end = 0
  while (end < most - from && before[before.length - 1 - end] === after[after.length - 1 - end]) end++
  if (end > 0 && isLowSurrogate(before, before.length - end)) end--
  return { from, to: before.length - end, insert: after.slice(from, after.length - end) }
}

const isHighSurrogate = (text: string, at: number): boolean => (text.charCodeAt(at) & 0xfc00) === 0xd800
const isLowSurrogate = (text: string, at: number): boolean => (text.charCodeAt(at) & 0xfc00) === 0xdc00
