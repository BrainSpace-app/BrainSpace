import { existsSync, mkdirSync, renameSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { runProgram, type Run } from './runProgram'

// macOS moves an item to the Trash and says where it is there (NSFileManager trashItemAtURL), so that undo can put
// it back: the Trash folder cannot be listed without Full Disk Access, but an item in it can be moved by its path.
const MAC_TRASH = `ObjC.import('Foundation')
function run(argv) {
  const moved = $()
  const ok = $.NSFileManager.defaultManager.trashItemAtURLResultingItemURLError($.NSURL.fileURLWithPath(argv[0]), moved, $())
  return ok ? moved.path.js : ''
}`

/**
 * Moves a file or folder to the Trash; returns where it is there on macOS, null elsewhere (`fallback`, the system's
 * Trash without telling where). Throws when it could not be moved.
 */
export async function moveToTrash(
  file: string,
  fallback: (file: string) => boolean,
  platform: NodeJS.Platform = process.platform,
  runner: Run = runProgram
): Promise<string | null> {
  if (platform !== 'darwin') {
    if (!fallback(file)) throw new Error('Could not move it to the Trash')
    return null
  }
  const at = (await runner('osascript', ['-l', 'JavaScript', '-e', MAC_TRASH, file])).trim()
  if (!at) throw new Error('Could not move it to the Trash')
  return at
}

/** Puts an item back from the Trash where it was; refuses when the Trash was emptied or something is there again. */
export function putBack(from: string, to: string): void {
  if (!existsSync(from)) throw new Error(`“${basename(to)}” is not in the Trash any more`)
  if (existsSync(to)) throw new Error(`There is a “${basename(to)}” again, so the deleted one stays in the Trash`)
  mkdirSync(dirname(to), { recursive: true })
  renameSync(from, to)
}
