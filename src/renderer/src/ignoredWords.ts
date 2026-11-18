// The card graph's list of ignored words (e.g. course names), as the user edits it: lower case, each once, in
// alphabetical order. The main process leaves these words out of topic names and of comparing cards by words.

const sorted = (words: Iterable<string>): string[] => [...new Set(words)].sort((a, b) => a.localeCompare(b, 'de'))

/** The words in what the user typed: separated by spaces, commas or semicolons, lower case. */
export function parseWords(input: string): string[] {
  return input
    .split(/[\s,;]+/)
    .map((w) => w.trim().toLowerCase())
    .filter(Boolean)
}

/** The list with the words typed added (each once). */
export function addWords(list: readonly string[], input: string): string[] {
  return sorted([...list, ...parseWords(input)])
}

/** The list with `word` changed to what was typed: removed when that is empty, merged when it is in the list already. */
export function renameWord(list: readonly string[], word: string, input: string): string[] {
  return sorted([...list.filter((w) => w !== word), ...parseWords(input)])
}

export function removeWord(list: readonly string[], word: string): string[] {
  return list.filter((w) => w !== word)
}

/** The words that contain the search, ignoring case; all of them for an empty search. */
export function searchWords(list: readonly string[], query: string): string[] {
  const q = query.trim().toLowerCase()
  return q ? list.filter((w) => w.includes(q)) : [...list]
}

/** A stored list, from a setting that may be missing or from an older version. */
export function readWords(stored: unknown): string[] {
  return Array.isArray(stored) ? sorted(stored.filter((w): w is string => typeof w === 'string').flatMap(parseWords)) : []
}
