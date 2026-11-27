import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, extname, join } from 'node:path'
import { runProgram, type Run } from './runProgram'

// macOS moves an item to the Trash and says where it is there (NSFileManager trashItemAtURL), so that undo can put
// it back: the Trash folder cannot be listed without Full Disk Access, but an item in it can be moved by its path.
const MAC_TRASH = `ObjC.import('Foundation')
function run(argv) {
  const moved = $()
  const ok = $.NSFileManager.defaultManager.trashItemAtURLResultingItemURLError($.NSURL.fileURLWithPath(argv[0]), moved, $())
  return ok ? moved.path.js : ''
}`

/** The home Trash of the freedesktop.org specification, where the file manager and `gio trash` keep deleted items. */
const linuxTrash = (): string => join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'Trash')

const trashInfo = (file: string, now: Date): string => {
  const encoded = file.split('/').map(encodeURIComponent).join('/')
  const pad = (n: number): string => String(n).padStart(2, '0')
  const at = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
  return `[Trash Info]\nPath=${encoded}\nDeletionDate=${at}\n`
}

/**
 * Moves an item into the home Trash the way the file managers do, with the `.trashinfo` that says where it came from
 * (so "Put Back" works there too), and returns where it is. Null when the item is on another disk than the Trash, where
 * a rename cannot move it.
 */
function trashOnLinux(file: string, trash: string, now: Date): string | null {
  const files = join(trash, 'files')
  const info = join(trash, 'info')
  mkdirSync(files, { recursive: true })
  mkdirSync(info, { recursive: true })
  const ext = extname(file)
  const stem = basename(file, ext)
  let name = basename(file)
  for (let n = 2; existsSync(join(files, name)) || existsSync(join(info, `${name}.trashinfo`)); n++) name = `${stem} ${n}${ext}`
  writeFileSync(join(info, `${name}.trashinfo`), trashInfo(file, now), { flag: 'wx' })
  try {
    renameSync(file, join(files, name))
  } catch (e) {
    rmSync(join(info, `${name}.trashinfo`), { force: true })
    if ((e as NodeJS.ErrnoException).code === 'EXDEV') return null
    throw e
  }
  return join(files, name)
}

/**
 * Moves a file or folder to the Trash; returns where it is there on macOS and Linux, so that undo can put it back, and
 * null on Windows, and where Linux's Trash is on another disk (`fallback`, the system's Trash without telling where).
 * Throws when it could not be moved.
 */
export async function moveToTrash(
  file: string,
  fallback: (file: string) => boolean,
  platform: NodeJS.Platform = process.platform,
  runner: Run = runProgram,
  trash: string = linuxTrash(),
  now: Date = new Date()
): Promise<string | null> {
  if (platform === 'linux') {
    const at = trashOnLinux(file, trash, now)
    if (at !== null) return at
  }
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
  // Linux: the note of where it came from goes too, as when it is put back in the file manager
  if (basename(dirname(from)) === 'files') rmSync(join(dirname(dirname(from)), 'info', `${basename(from)}.trashinfo`), { force: true })
}
