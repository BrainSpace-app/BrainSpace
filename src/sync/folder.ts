import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { link, lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { FileExists, safePath, type Files } from './files'

const code = (e: unknown): string | undefined => (e as NodeJS.ErrnoException).code
const missing = (e: unknown): boolean => code(e) === 'ENOENT' || code(e) === 'ENOTDIR'
const NO_HARD_LINKS = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'ENOSYS'])

const exists = async (file: string): Promise<boolean> => {
  try {
    await lstat(file)
    return true
  } catch (e) {
    if (missing(e)) return false
    throw e
  }
}

/** iCloud Drive keeps a file that it moved off this Mac ("Optimise Mac Storage") as a hidden `.<name>.icloud`. */
const EVICTED = /^\.(.+)\.icloud$/

/** The names in a folder listing, with each file iCloud Drive moved off this Mac under its own name. */
function listedNames(names: readonly string[]): string[] {
  const listed = names.flatMap((name) => {
    const evicted = EVICTED.exec(name)
    if (evicted) return [evicted[1]]
    return name.startsWith('.') ? [] : [name]
  })
  return [...new Set(listed)]
}

const evictedPath = (file: string): string => join(dirname(file), `.${basename(file)}.icloud`)

/** Asks iCloud Drive to bring the file back; it is read with a later sync. */
function download(file: string): void {
  if (process.platform === 'darwin') execFile('brctl', ['download', file], () => {})
}

const TEMPORARY = '.tmp-'
/** Older than this, a temporary file is one a crash left behind. */
const LEFT_BEHIND_MS = 60 * 60 * 1000

async function removeLeftBehind(dir: string): Promise<void> {
  const before = Date.now() - LEFT_BEHIND_MS
  for (const name of await readdir(dir)) {
    if (!name.startsWith(TEMPORARY)) continue
    const file = join(dir, name)
    try {
      if ((await lstat(file)).mtimeMs < before) await rm(file, { force: true })
    } catch (e) {
      if (!missing(e)) throw e
    }
  }
}

/** Puts the finished temporary file under the name `file`, unless a file has that name already. */
async function createFrom(temporary: string, file: string, path: string): Promise<void> {
  try {
    await link(temporary, file)
    return
  } catch (e) {
    if (code(e) === 'EEXIST') throw new FileExists(path)
    if (!NO_HARD_LINKS.has(code(e) ?? '')) throw e
  }
  // Some FUSE and cloud folders have no hard links. Looking first leaves a short race with a writer on this
  // computer, but unlike an exclusive create a reader still never finds half a file.
  if (await exists(file)) throw new FileExists(path)
  await rename(temporary, file)
}

/** The files of a sync target in a folder on this computer, e.g. one that iCloud Drive or Dropbox keeps in sync. */
export function folderFiles(root: string): Files {
  const at = (path: string): string => join(root, ...safePath(path))
  const tidied = new Set<string>()
  return {
    async list(dir) {
      try {
        return listedNames(await readdir(at(dir)))
      } catch (e) {
        if (missing(e)) return []
        throw e
      }
    },
    async read(path) {
      const file = at(path)
      try {
        return new Uint8Array(await readFile(file))
      } catch (e) {
        if (!missing(e)) throw e
        if (await exists(evictedPath(file))) download(file)
        return null
      }
    },
    async write(path, data, options = {}) {
      const file = at(path)
      const dir = dirname(file)
      await mkdir(dir, { recursive: true })
      if (!tidied.has(dir)) {
        tidied.add(dir)
        await removeLeftBehind(dir)
      }
      // under another name first: neither a reader here nor the cloud client finds half a file under the real one
      const temporary = join(dir, `${TEMPORARY}${randomBytes(6).toString('hex')}`)
      await writeFile(temporary, data)
      try {
        if (options.replace) await rename(temporary, file)
        else await createFrom(temporary, file, path)
      } finally {
        await rm(temporary, { force: true })
      }
    },
    async remove(path) {
      await rm(at(path), { force: true })
    }
    // no watching: a recursive watcher fails hard when the folder is moved or deleted, and is not available
    // everywhere. Listing the folder is cheap, so the app looks into it often instead (main/sync.ts).
  }
}
