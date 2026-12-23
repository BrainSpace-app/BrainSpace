// A folder target's path in the mobile app: what the folder picker gave (an Android tree URI, an iOS bookmark), then
// `#` and the path of a folder inside it, e.g. the BrainSpace folder the sync makes in a folder that holds other things.

const INSIDE = '#'

export function splitFolder(path: string): { root: string; inside: string } {
  const at = path.indexOf(INSIDE)
  return at < 0 ? { root: path, inside: '' } : { root: path.slice(0, at), inside: path.slice(at + 1) }
}

export const childFolder = (path: string, name: string): string => (path.includes(INSIDE) ? `${path}/${name}` : `${path}${INSIDE}${name}`)

/** The path of `file` inside the folder's root. */
export function insideRoot(path: string, file: string): { root: string; path: string } {
  const { root, inside } = splitFolder(path)
  return { root, path: [inside, file].filter(Boolean).join('/') }
}
