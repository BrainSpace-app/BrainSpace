// A card's tags are stored as one space-separated string, as in Anki.

export const parseTags = (value: string): string[] => [...new Set(value.split(/\s+/).filter(Boolean))]

export const formatTags = (tags: string[]): string => parseTags(tags.join(' ')).join(' ')

const TONES = 6

/** The same tag has the same color everywhere; a leech always warns. */
export function tagTone(tag: string): string {
  if (tag === 'leech') return 'leech'
  let hash = 0
  for (const char of tag) hash = (hash * 31 + char.codePointAt(0)!) >>> 0
  return String(hash % TONES)
}

/** What the tag field holds: finished chips, the word being typed, and whether that word is new. */
export interface TagEntry {
  chips: string[]
  draft: string
  /** The draft is stored as the last tag, so a form saved mid-word keeps it. */
  added: boolean
}

export const tagEntry = (value: string, draft: string, added: boolean): TagEntry => {
  const all = parseTags(value)
  return { chips: added && all.at(-1) === draft ? all.slice(0, -1) : all, draft, added }
}

/** The result of typing or pasting `text`: spaces and commas finish a tag. */
export function typeTags(chips: string[], text: string): { value: string; draft: string; added: boolean } {
  const parts = text.split(/[\s,]+/)
  const draft = parts.pop()!
  const done = formatTags([...chips, ...parts])
  const added = !!draft && !parseTags(done).includes(draft)
  return { value: formatTags([...parseTags(done), ...(added ? [draft] : [])]), draft, added }
}
