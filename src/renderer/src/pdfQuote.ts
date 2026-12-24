const LIST_ITEM = /^(?:[•◦▪■●‣*–-]|\d{1,3}[.)]|[a-z]\))\s/
const HYPHENATED = /\p{L}[-\u00ad]$/u
const CONJUNCTION = /^(?:und|oder|bzw|and|or)\b/
const LOWERCASE = /^\p{Ll}/u
const UNSPACED_END = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}ー、。，．）」』]$/u
const UNSPACED_START = /^[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}ー、。，．（「『]/u

function joinLines(text: string, line: string): string {
  if (LIST_ITEM.test(line)) return `${text}\n${line}`
  if (HYPHENATED.test(text) && !CONJUNCTION.test(line)) return (LOWERCASE.test(line) ? text.slice(0, -1) : text) + line
  if (UNSPACED_END.test(text) && UNSPACED_START.test(line)) return text + line
  return `${text} ${line}`
}

export function flowingText(raw: string): string {
  const lines = raw.split('\n').map((line) => line.trim()).filter(Boolean)
  return lines.length > 0 ? lines.reduce(joinLines) : ''
}
